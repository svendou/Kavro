use crate::lock::MutexExt;
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex, OnceLock,
    },
    time::{Duration, Instant},
};
use tokio::sync::Notify;

const EARLY_CANCEL_TTL: Duration = Duration::from_secs(60);

type CancelHandle = (Arc<Notify>, Arc<AtomicBool>);

#[derive(Default)]
struct CancelState {
    active: HashMap<String, CancelHandle>,
    early: HashMap<String, Instant>,
}

static STATE: OnceLock<Mutex<CancelState>> = OnceLock::new();

fn state() -> &'static Mutex<CancelState> {
    STATE.get_or_init(Default::default)
}

pub struct QueryGuard {
    id: Option<String>,
}

impl Drop for QueryGuard {
    fn drop(&mut self) {
        if let Some(id) = self.id.take() {
            state().lock_recover().active.remove(&id);
        }
    }
}

fn register_inner(
    request_id: Option<String>,
) -> Result<(QueryGuard, Option<CancelHandle>), String> {
    let Some(id) = request_id
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty())
    else {
        return Ok((QueryGuard { id: None }, None));
    };
    let mut guard = state().lock_recover();
    let now = Instant::now();
    guard
        .early
        .retain(|_, ts| now.saturating_duration_since(*ts) < EARLY_CANCEL_TTL);
    if guard.early.remove(&id).is_some() {
        return Err("查询已取消".to_owned());
    }
    let notify = Arc::new(Notify::new());
    let flag = Arc::new(AtomicBool::new(false));
    guard
        .active
        .insert(id.clone(), (notify.clone(), flag.clone()));
    Ok((QueryGuard { id: Some(id) }, Some((notify, flag))))
}

pub fn register(request_id: Option<String>) -> Result<(QueryGuard, Option<Arc<Notify>>), String> {
    let (guard, handle) = register_inner(request_id)?;
    Ok((guard, handle.map(|(notify, _)| notify)))
}

pub fn register_flag(
    request_id: Option<String>,
) -> Result<(QueryGuard, Option<Arc<AtomicBool>>), String> {
    let (guard, handle) = register_inner(request_id)?;
    Ok((guard, handle.map(|(_, flag)| flag)))
}

pub fn cancel(request_id: &str) -> bool {
    let id = request_id.trim();
    if id.is_empty() {
        return false;
    }
    let mut guard = state().lock_recover();
    if let Some((notify, flag)) = guard.active.remove(id) {
        flag.store(true, Ordering::SeqCst);
        notify.notify_one();
        return true;
    }
    guard.early.insert(id.to_owned(), Instant::now());
    true
}

#[tauri::command]
pub fn cancel_db_query(request_id: String) -> bool {
    cancel(&request_id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn register_and_cancel_returns_true() {
        let (_guard, notify) = register(Some("req-test-1".into())).unwrap();
        assert!(notify.is_some());
        assert!(cancel("req-test-1"));
    }

    #[test]
    fn cancel_before_register_rejects_late_arrival() {
        assert!(cancel("req-early-1"));
        let res = register(Some("req-early-1".into()));
        assert!(res.is_err());
    }

    #[test]
    fn guard_drop_cleans_up_registry() {
        {
            let (_guard, _notify) = register(Some("req-test-drop".into())).unwrap();
        }
        assert!(!state().lock_recover().active.contains_key("req-test-drop"));
    }
}
