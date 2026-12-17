use futures_util::TryStreamExt;
use serde::{Deserialize, Serialize};
use sqlx::{Column, ConnectOptions, Executor, Row};
mod browse;
struct Route(tokio::task::JoinHandle<()>);
impl Drop for Route {
    fn drop(&mut self) {
        self.0.abort()
    }
}
async fn route(
    p: &mut Profile,
    state: &crate::Workspace,
    label: &str,
) -> Result<Option<Route>, String> {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::{TcpListener, TcpStream};
    if p.session.is_empty()
        && (p.proxy_host.is_empty()
            || matches!(
                p.engine.as_str(),
                "ClickHouse" | "Elasticsearch" | "OpenSearch"
            ))
    {
        return Ok(None);
    }
    if !p.disable_tls {
        return Err("此转发方式不能验证原始主机证书，请使用直连 TLS 或可信 SSH 通道".into());
    }
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let task = if !p.session.is_empty() {
        let remote = state
            .0
            .lock()
            .unwrap()
            .entries
            .get(&p.session)
            .filter(|s| s.window == label && !*s.shutdown.borrow())
            .map(|s| s.remote.clone())
            .ok_or("SSH 会话已断开")?;
        let mut stream = remote
            .handle
            .channel_open_direct_tcpip(p.host.clone(), u32::from(p.port), "127.0.0.1", 0)
            .await
            .map_err(|e| e.to_string())?
            .into_stream();
        tokio::spawn(async move {
            if let Ok((mut client, _)) = listener.accept().await {
                let _ = tokio::io::copy_bidirectional(&mut client, &mut stream).await;
            }
        })
    } else {
        let mut stream = TcpStream::connect((p.proxy_host.as_str(), p.proxy_port))
            .await
            .map_err(|e| e.to_string())?;
        let addr = format!("{}:{}", p.host, p.port);
        stream
            .write_all(format!("CONNECT {addr} HTTP/1.1\r\nHost: {addr}\r\n\r\n").as_bytes())
            .await
            .map_err(|e| e.to_string())?;
        let mut buf = Vec::new();
        while !buf.ends_with(b"\r\n\r\n") {
            if buf.len() > 16384 {
                return Err("代理响应过大".into());
            }
            buf.push(stream.read_u8().await.map_err(|e| e.to_string())?);
        }
        if !buf.starts_with(b"HTTP/1.1 200 ") && !buf.starts_with(b"HTTP/1.0 200 ") {
            return Err("HTTP 代理拒绝 CONNECT".into());
        }
        tokio::spawn(async move {
            if let Ok((mut client, _)) = listener.accept().await {
                let _ = tokio::io::copy_bidirectional(&mut client, &mut stream).await;
            }
        })
    };
    p.host = "127.0.0.1".into();
    p.port = port;
    Ok(Some(Route(task)))
}

#[derive(Deserialize)]
pub struct Profile {
    engine: String,
    host: String,
    port: u16,
    user: String,
    password: String,
    database: String,
    #[serde(default, rename = "disableTls")]
    disable_tls: bool,
    #[serde(default)]
    timeout: Option<u64>,
    #[serde(default, rename = "proxyHost")]
    proxy_host: String,
    #[serde(default, rename = "proxyPort")]
    proxy_port: u16,
    #[serde(default)]
    session: String,
}
#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Page {
    columns: Vec<String>,
    rows: Vec<Vec<Option<String>>>,
    has_more: bool,
    page_size: usize,
    elapsed_ms: u128,
}

fn select(sql: &str, offset: u32, catalog: bool) -> Result<String, String> {
    let sql = sql.trim().strip_suffix(';').unwrap_or(sql.trim()).trim();
    if sql.contains([';', '\0'])
        || !sql
            .split_whitespace()
            .next()
            .is_some_and(|s| s.eq_ignore_ascii_case("select"))
    {
        return Err("远程查询仅支持单条 SELECT".into());
    }
    let order = if catalog { " ORDER BY 1" } else { "" };
    Ok(format!(
        "SELECT * FROM (\n{sql}\n) AS kavro_page{order} LIMIT 101 OFFSET {offset}"
    ))
}

// Raw SQL uses the text protocol. PostgreSQL's byte slice decoder expects binary bytea.
fn pg_cell(row: &sqlx::postgres::PgRow, i: usize) -> sqlx::Result<Option<&[u8]>> {
    Ok(row
        .try_get_unchecked::<Option<&str>, _>(i)?
        .map(str::as_bytes))
}

fn mysql_cell(row: &sqlx::mysql::MySqlRow, i: usize) -> sqlx::Result<Option<&[u8]>> {
    row.try_get_unchecked(i)
}

fn tidb_read_only_noop(code: u16, message: &str) -> bool {
    let message = message.to_ascii_lowercase();
    code == 1235
        && message.contains("read only")
        && message.contains("noop")
        && message.contains("tidb")
}

async fn begin_mysql(db: &mut sqlx::MySqlConnection) -> Result<(), String> {
    match db.execute("START TRANSACTION READ ONLY").await {
        Ok(_) => Ok(()),
        Err(error) => {
            let tidb = error
                .as_database_error()
                .and_then(|e| e.try_downcast_ref::<sqlx::mysql::MySqlDatabaseError>())
                .is_some_and(|e| tidb_read_only_noop(e.number(), &e.to_string()));
            if tidb {
                Ok(())
            } else {
                Err(error.to_string())
            }
        }
    }
}

async fn begin_pg(db: &mut sqlx::PgConnection) -> Result<(), String> {
    db.execute("START TRANSACTION READ ONLY")
        .await
        .map(|_| ())
        .map_err(|e| e.to_string())
}

macro_rules! read_page {
    ($opts:expr,$sql:expr,$cell:ident,$begin:ident) => {{
        let mut db = $opts.connect().await.map_err(|e| e.to_string())?;
        $begin(&mut db).await?;
        let mut stream = db.fetch($sql.as_str());
        let mut page = Page {
            page_size: 100,
            ..Default::default()
        };
        let mut bytes = 0;
        while let Some(row) = stream.try_next().await.map_err(|e| e.to_string())? {
            if page.rows.len() == 100 {
                page.has_more = true;
                break;
            }
            if page.columns.is_empty() {
                page.columns = row.columns().iter().map(|c| c.name().to_owned()).collect();
            }
            let mut cells = Vec::new();
            for i in 0..row.len() {
                let value = $cell(&row, i).map_err(|e| e.to_string())?;
                cells.push(match value {
                    None => None,
                    Some(v) => {
                        bytes += v.len() + 16;
                        if bytes > 8388608 {
                            return Err("结果超过 8 MB，请减少列或行数".into());
                        }
                        Some(String::from_utf8_lossy(v).into_owned())
                    }
                });
            }
            page.rows.push(cells)
        }
        Ok(page)
    }};
}

fn mysql_options(p: &Profile) -> sqlx::mysql::MySqlConnectOptions {
    let options = sqlx::mysql::MySqlConnectOptions::new()
        .host(&p.host)
        .port(p.port)
        .username(&p.user)
        .password(&p.password)
        .ssl_mode(if p.disable_tls {
            sqlx::mysql::MySqlSslMode::Disabled
        } else {
            sqlx::mysql::MySqlSslMode::VerifyIdentity
        });
    if p.database.is_empty() {
        options
    } else {
        options.database(&p.database)
    }
}

async fn read(p: Profile, sql: String) -> Result<Page, String> {
    match p.engine.as_str() {
        "PostgreSQL" => read_page!(
            sqlx::postgres::PgConnectOptions::new_without_pgpass()
                .host(&p.host)
                .port(p.port)
                .username(&p.user)
                .password(&p.password)
                .database(&p.database)
                .ssl_mode(if p.disable_tls {
                    sqlx::postgres::PgSslMode::Disable
                } else {
                    sqlx::postgres::PgSslMode::VerifyFull
                }),
            sql,
            pg_cell,
            begin_pg
        ),
        "MySQL" | "MariaDB" | "TiDB" => read_page!(mysql_options(&p), sql, mysql_cell, begin_mysql),
        _ => Err("未知数据库类型".into()),
    }
}
#[tauri::command]
pub async fn remote_read(
    profile: Profile,
    sql: String,
    offset: u32,
    catalog: Option<bool>,
    object: Option<String>,
    window: tauri::WebviewWindow,
    state: tauri::State<'_, crate::Workspace>,
) -> Result<Page, String> {
    let started = std::time::Instant::now();
    let mut page = tokio::time::timeout(
        std::time::Duration::from_secs(profile.timeout.unwrap_or(20).clamp(1, 120)),
        async move {
            let mut profile = profile;
            if profile.host.is_empty()
                || !profile
                    .host
                    .chars()
                    .all(|c| c.is_alphanumeric() || ".-_:".contains(c))
                || !profile
                    .proxy_host
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || ".-".contains(c))
            {
                return Err("主机地址无效".into());
            }
            let _route = route(&mut profile, &state, window.label()).await?;
            match profile.engine.as_str() {
                "MySQL" | "TiDB" | "PostgreSQL" | "MariaDB" => {
                    read(profile, select(&sql, offset, catalog.unwrap_or(false))?).await
                }
                _ => browse::load(profile, object)
                    .await
                    .map_err(|e| e.to_string()),
            }
        },
    )
    .await
    .map_err(|_| "连接或查询超时")??;
    page.elapsed_ms = started.elapsed().as_millis();
    Ok(page)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_accept_tidb_read_only_noop() {
        let message = "function READ ONLY has only noop implementation in tidb now, use tidb_enable_noop_functions to enable these functions";
        assert!(tidb_read_only_noop(1235, message));
        assert!(!tidb_read_only_noop(1045, message));
        assert!(!tidb_read_only_noop(1235, "READ ONLY not supported"));
        assert!(!tidb_read_only_noop(
            1235,
            "TiDB noop for unrelated feature"
        ));
    }
    #[test]
    fn mysql_without_default_database() {
        let mut profile = Profile {
            engine: "MySQL".into(),
            host: "localhost".into(),
            port: 4000,
            disable_tls: false,
            timeout: None,
            proxy_host: String::new(),
            proxy_port: 8080,
            session: String::new(),
            user: "reader".into(),
            password: String::new(),
            database: String::new(),
        };
        assert_eq!(mysql_options(&profile).get_database(), None);
        profile.database = "reports".into();
        assert_eq!(mysql_options(&profile).get_database(), Some("reports"));
    }
    #[test]
    fn tls_requires_explicit_opt_out() {
        use sqlx::mysql::MySqlSslMode;
        let mut data = serde_json::json!({"engine":"MariaDB","host":"localhost","port":4000,
            "user":"reader","database":"","password":""});
        let secure: Profile = serde_json::from_value(data.clone()).unwrap();
        assert!(matches!(
            mysql_options(&secure).get_ssl_mode(),
            MySqlSslMode::VerifyIdentity
        ));
        data["disableTls"] = true.into();
        let plain: Profile = serde_json::from_value(data).unwrap();
        assert!(matches!(
            mysql_options(&plain).get_ssl_mode(),
            MySqlSslMode::Disabled
        ));
    }
    #[test]
    fn single_page() {
        assert!(select("DELETE FROM t", 0, false).is_err());
        assert!(select("SELECT 1; DROP TABLE t", 0, false).is_err());
        assert!(select("select 1;", 100, false)
            .unwrap()
            .ends_with("kavro_page LIMIT 101 OFFSET 100"));
        assert!(select(
            "select schema_name from information_schema.schemata",
            100,
            true
        )
        .unwrap()
        .ends_with("kavro_page ORDER BY 1 LIMIT 101 OFFSET 100"));
    }
}
