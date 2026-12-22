use super::{mysql_options, pg_options, Profile};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    sync::{Mutex, OnceLock},
    time::{Duration, Instant},
};

#[derive(Clone)]
pub(super) enum Pools {
    Mysql(sqlx::MySqlPool),
    Pg(sqlx::PgPool),
}
#[derive(Hash, PartialEq, Eq, Clone)]
struct Key {
    window: String,
    id: String,
    fingerprint: [u8; 32],
}

impl Key {
    fn new(window: &str, p: &Profile) -> Result<Self, String> {
        let bytes = serde_json::to_vec(p).map_err(|e| e.to_string())?;
        Ok(Self {
            window: window.to_owned(),
            id: p.id.clone(),
            fingerprint: Sha256::digest(bytes).into(),
        })
    }
}
pub(super) struct Cleanup {
    pool: Pools,
    timer: Option<tokio::task::AbortHandle>,
    runtime: tokio::runtime::Handle,
}
impl Drop for Cleanup {
    fn drop(&mut self) {
        if let Some(handle) = self.timer.take() {
            handle.abort()
        }
        let pool = self.pool.clone();
        self.runtime.spawn(async move {
            match pool {
                Pools::Pg(p) => p.close().await,
                Pools::Mysql(m) => m.close().await,
            }
        });
    }
}
impl Pools {
    pub(super) fn temporary(&self, profile: &Profile) -> Option<Cleanup> {
        profile.id.is_empty().then(|| Cleanup {
            pool: self.clone(),
            timer: None,
            runtime: tokio::runtime::Handle::current(),
        })
    }
}
type Registry = HashMap<
    Key,
    (
        Instant,
        Pools,
        Option<std::sync::Arc<super::Route>>,
        Cleanup,
    ),
>;
pub(super) async fn routed(
    p: &mut Profile,
    state: &crate::Workspace,
    window: &str,
) -> Result<(Pools, Option<std::sync::Arc<super::Route>>), String> {
    if p.session.is_empty() && p.proxy_host.is_empty() && p.ssh_connection.is_none() {
        return pool(p, window).map(|pool| (pool, None));
    }
    if !p.session.is_empty() {
        let sessions = state.0.lock().map_err(|_| "SSH 会话不可用")?;
        sessions
            .entries
            .get(&p.session)
            .filter(|s| s.window == window && !*s.shutdown.borrow())
            .ok_or("SSH 会话已断开")?;
    }
    let key = Key::new(window, p)?;
    if !p.id.is_empty() {
        let mut map = SESSIONS
            .get_or_init(Default::default)
            .lock()
            .map_err(|_| "会话管理器不可用")?;
        if let Some((last, pool, Some(route), _)) = map.get_mut(&key) {
            if last.elapsed() < IDLE && !route.0.is_finished() {
                *last = Instant::now();
                return Ok((pool.clone(), Some(route.clone())));
            }
        }
        map.remove(&key);
    }
    let route = super::route(p, state, window)
        .await?
        .map(std::sync::Arc::new);
    let pool = register(p, key, route.clone())?;
    Ok((pool, route))
}
static SESSIONS: OnceLock<Mutex<Registry>> = OnceLock::new();
const IDLE: Duration = Duration::from_secs(300);

pub(super) fn pool(p: &Profile, window: &str) -> Result<Pools, String> {
    register(p, Key::new(window, p)?, None)
}
fn register(
    p: &Profile,
    key: Key,
    route: Option<std::sync::Arc<super::Route>>,
) -> Result<Pools, String> {
    let create = || {
        let max = p.max_connections.unwrap_or(3).clamp(1, 10);
        let idle = Some(IDLE);
        match p.engine.as_str() {
            "PostgreSQL" => {
                let schema = p.schema.clone();
                let options = sqlx::postgres::PgPoolOptions::new()
                    .max_connections(max)
                    .idle_timeout(idle)
                    .after_connect(move |db, _| {
                        let schema = schema.clone();
                        Box::pin(async move {
                            if !schema.is_empty() {
                                sqlx::query(
                                    "SELECT set_config('search_path',quote_ident($1),false)",
                                )
                                .bind(&schema)
                                .execute(&mut *db)
                                .await?;
                                let actual: Option<String> =
                                    sqlx::query_scalar("SELECT current_schema()::text")
                                        .fetch_one(db)
                                        .await?;
                                if actual.as_ref() != Some(&schema) {
                                    return Err(sqlx::Error::Protocol("目标 schema 不可用".into()));
                                }
                            }
                            Ok(())
                        })
                    });
                Ok(Pools::Pg(options.connect_lazy_with(pg_options(p))))
            }
            "MySQL" | "TiDB" | "MariaDB" => Ok(Pools::Mysql(
                sqlx::mysql::MySqlPoolOptions::new()
                    .max_connections(max)
                    .idle_timeout(idle)
                    .connect_lazy_with(mysql_options(p)),
            )),
            _ => Err("不支持此数据库".to_string()),
        }
    };
    if p.id.is_empty() {
        return create();
    }
    let mut sessions = SESSIONS
        .get_or_init(Default::default)
        .lock()
        .map_err(|_| "会话管理器不可用")?;
    sessions.retain(|_, (last, _, _, _)| last.elapsed() < IDLE);
    if let Some((time, pool, _, _)) = sessions.get_mut(&key) {
        *time = Instant::now();
        return Ok(pool.clone());
    }
    if sessions.len() >= 64 {
        if let Some(old) = sessions
            .iter()
            .min_by_key(|(_, v)| v.0)
            .map(|(k, _)| k.clone())
        {
            sessions.remove(&old);
        }
    }
    let pool = create()?;
    let session_key = key.clone();
    let timer = tokio::spawn(async move {
        let mut remaining = IDLE;
        loop {
            tokio::time::sleep(remaining).await;
            let Ok(mut map) = SESSIONS.get().unwrap().lock() else {
                break;
            };
            let Some((last, _, _, _)) = map.get(&key) else {
                break;
            };
            remaining = IDLE.saturating_sub(last.elapsed());
            if remaining.is_zero() {
                map.remove(&key);
                break;
            }
        }
    });
    let cleanup = Cleanup {
        pool: pool.clone(),
        timer: Some(timer.abort_handle()),
        runtime: tokio::runtime::Handle::current(),
    };
    sessions.insert(session_key, (Instant::now(), pool.clone(), route, cleanup));
    Ok(pool)
}

pub(crate) fn close(window: &str, id: Option<&str>) {
    if let Some(map) = SESSIONS.get() {
        if let Ok(mut map) = map.lock() {
            map.retain(|k, _| k.window != window || id.is_some_and(|v| k.id != v));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn sessions_are_isolated_and_reused() {
        let mut p:Profile=serde_json::from_value(serde_json::json!({"id":"fixture","engine":"MySQL","host":"localhost","port":3306,"user":"a","database":"a","password":"x"})).unwrap();
        let get = |p: &Profile, w: &str| match pool(p, w).unwrap() {
            Pools::Mysql(m) => m,
            _ => unreachable!(),
        };
        let a = get(&p, "a");
        a.close().await;
        assert!(get(&p, "a").is_closed());
        assert!(!get(&p, "b").is_closed());
        p.database = "b".into();
        assert!(!get(&p, "a").is_closed());
        p.database = "a".into();
        p.password = "y".into();
        assert!(!get(&p, "a").is_closed());
        close("a", Some("fixture"));
        p.password = "x".into();
        assert!(!get(&p, "a").is_closed());
        close("a", None);
        close("b", None);
    }
}
