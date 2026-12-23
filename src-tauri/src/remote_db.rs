use crate::lock::MutexExt;
use futures_util::TryStreamExt;
use serde::{Deserialize, Serialize};
use sqlx::{Column, Executor, Row, TypeInfo};
pub(crate) mod grid;
pub(crate) mod sessions;
use sessions::Pools;
#[tauri::command]
pub fn remote_disconnect(id: String, window: tauri::WebviewWindow) {
    sessions::close(window.label(), Some(&id));
}
pub(crate) mod browse;
struct Route(tokio::task::JoinHandle<()>);
impl Drop for Route {
    fn drop(&mut self) {
        self.0.abort();
    }
}
fn proxy_basic_auth(user: &str, password: &str) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let bytes = format!("{user}:{password}").into_bytes();
    let mut output = String::new();
    for chunk in bytes.chunks(3) {
        let a = chunk[0] as u32;
        let b = chunk.get(1).copied().unwrap_or(0) as u32;
        let c = chunk.get(2).copied().unwrap_or(0) as u32;
        output.push(TABLE[((a >> 2) & 63) as usize] as char);
        output.push(TABLE[(((a & 3) << 4) | (b >> 4)) as usize] as char);
        output.push(if chunk.len() > 1 {
            TABLE[(((b & 15) << 2) | (c >> 6)) as usize] as char
        } else {
            '='
        });
        output.push(if chunk.len() > 2 {
            TABLE[(c & 63) as usize] as char
        } else {
            '='
        });
    }
    output
}
async fn route(
    p: &mut Profile,
    state: &crate::Workspace,
    label: &str,
) -> Result<Option<Route>, String> {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::{TcpListener, TcpStream};
    if p.session.is_empty()
        && p.ssh_connection.is_none()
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
    let task = if !p.session.is_empty() || p.ssh_connection.is_some() {
        let remote = if !p.session.is_empty() {
            state
                .0
                .lock_recover()
                .entries
                .get(&p.session)
                .filter(|s| s.window == label && !*s.shutdown.borrow())
                .map(|s| s.remote.clone())
                .ok_or("SSH 会话已断开")?
        } else {
            let ssh_conn = p.ssh_connection.clone().ok_or("缺少 SSH 隧道配置")?;
            let connected = crate::ssh::Remote::connect(ssh_conn, |_| {}).await?;
            match connected {
                Ok((remote, _)) => std::sync::Arc::new(remote),
                Err(open_res) => return Err(crate::ssh_jump::map_jump_open_result(open_res)),
            }
        };
        let host = p.host.clone();
        let target_port = p.port;
        tokio::spawn(async move {
            while let Ok((mut client, _)) = listener.accept().await {
                let Ok(channel) = remote
                    .handle
                    .channel_open_direct_tcpip(host.clone(), u32::from(target_port), "127.0.0.1", 0)
                    .await
                else {
                    break;
                };
                let mut stream = channel.into_stream();
                tokio::spawn(async move {
                    let _ = tokio::io::copy_bidirectional(&mut client, &mut stream).await;
                });
            }
        })
    } else {
        let proxy_host = p.proxy_host.clone();
        let proxy_port = p.proxy_port;
        let target_host = p.host.clone();
        let target_port = p.port;
        let proxy_user = p.proxy_user.clone();
        let proxy_password = p.proxy_password.clone();
        tokio::spawn(async move {
            while let Ok((mut client, _)) = listener.accept().await {
                let Ok(mut stream) = TcpStream::connect((proxy_host.as_str(), proxy_port)).await
                else {
                    continue;
                };
                let addr = format!("{}:{}", target_host, target_port);
                let auth = if proxy_user.is_empty() {
                    String::new()
                } else {
                    format!(
                        "Proxy-Authorization: Basic {}\r\n",
                        proxy_basic_auth(&proxy_user, &proxy_password)
                    )
                };
                if stream
                    .write_all(
                        format!("CONNECT {addr} HTTP/1.1\r\nHost: {addr}\r\n{auth}\r\n").as_bytes(),
                    )
                    .await
                    .is_err()
                {
                    continue;
                }
                let mut buf = Vec::new();
                while !buf.ends_with(b"\r\n\r\n") && buf.len() <= 16384 {
                    let Ok(byte) = stream.read_u8().await else {
                        break;
                    };
                    buf.push(byte);
                }
                if !buf.starts_with(b"HTTP/1.1 200 ") && !buf.starts_with(b"HTTP/1.0 200 ") {
                    continue;
                }
                tokio::spawn(async move {
                    let _ = tokio::io::copy_bidirectional(&mut client, &mut stream).await;
                });
            }
        })
    };
    p.host = "127.0.0.1".into();
    p.port = port;
    Ok(Some(Route(task)))
}
fn default_disable_tls() -> bool {
    true
}

#[derive(Default, Deserialize, Serialize)]
pub struct Profile {
    #[serde(default)]
    id: String,
    #[serde(default, rename = "maxConnections")]
    max_connections: Option<u32>,
    #[serde(default)]
    charset: String,
    #[serde(default)]
    schema: String,
    #[serde(default)]
    socket: String,
    #[serde(default)]
    ca: String,
    #[serde(default)]
    cert: String,
    #[serde(default)]
    key: String,
    engine: String,
    host: String,
    port: u16,
    user: String,
    password: String,
    database: String,
    #[serde(default, rename = "authSource")]
    auth_source: String,
    #[serde(default = "default_disable_tls", rename = "disableTls")]
    disable_tls: bool,
    #[serde(default)]
    timeout: Option<u64>,
    #[serde(default, rename = "proxyHost")]
    proxy_host: String,
    #[serde(default, rename = "proxyPort")]
    proxy_port: u16,
    #[serde(default, rename = "proxyUser")]
    proxy_user: String,
    #[serde(default, rename = "proxyPassword")]
    proxy_password: String,
    #[serde(default)]
    session: String,
    #[serde(default, rename = "sshConnection")]
    ssh_connection: Option<crate::ssh::Connection>,
}
#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Page {
    columns: Vec<String>,
    rows: Vec<Vec<Option<String>>>,
    has_more: bool,
    page_size: usize,
    elapsed_ms: u128,
    affected: Option<u64>,
}

pub(crate) mod batch;
mod lex;
#[cfg(test)]
fn select(sql: &str, offset: u32, catalog: bool) -> Result<String, String> {
    paginate(sql, offset, catalog, 100).map(|(sql, _)| sql)
}
#[cfg(test)]
fn paginate(sql: &str, offset: u32, catalog: bool, size: usize) -> Result<(String, u32), String> {
    page_sql(sql, offset, catalog, size, false)
}
fn page_sql(
    sql: &str,
    offset: u32,
    catalog: bool,
    size: usize,
    pg: bool,
) -> Result<(String, u32), String> {
    let limit = size + 1;
    let sql = sql.trim();
    let sql = sql.strip_suffix(';').unwrap_or(sql).trim();
    let words = lex::words(sql, pg, true)?;
    let all_words = lex::all_words(sql, pg, true)?;
    let keyword = words.first().cloned().unwrap_or_default();
    if keyword == "explain" && words.iter().any(|w| w.eq_ignore_ascii_case("analyze")) {
        return Err("EXPLAIN ANALYZE 可能执行副作用语句，请使用普通 EXPLAIN".into());
    }
    if keyword == "select" && all_words.iter().any(|w| w.eq_ignore_ascii_case("into")) {
        return Err("远程查询禁止 SELECT INTO".into());
    }
    if keyword == "with"
        && all_words
            .iter()
            .any(|w| matches!(w.as_str(), "insert" | "update" | "delete" | "merge"))
    {
        return Err("远程查询禁止包含写入操作的 CTE".into());
    }
    if !matches!(
        keyword.as_str(),
        "select" | "with" | "show" | "describe" | "desc" | "explain"
    ) {
        return Err("远程查询仅支持只读语句".into());
    }
    if matches!(keyword.as_str(), "show" | "describe" | "desc" | "explain") {
        return Ok((sql.to_string(), offset));
    }
    if !catalog
        && !words.iter().any(|w| {
            matches!(
                w.to_ascii_lowercase().as_str(),
                "limit"
                    | "offset"
                    | "fetch"
                    | "union"
                    | "intersect"
                    | "except"
                    | "for"
                    | "lock"
                    | "into"
            )
        })
    {
        return Ok((format!("{sql}\nLIMIT {limit} OFFSET {offset}"), 0));
    }
    if !catalog {
        return Ok((sql.to_owned(), offset));
    }
    Ok((
        format!("SELECT * FROM (\n{sql}\n) AS kavro_page ORDER BY 1 LIMIT {limit} OFFSET {offset}"),
        0,
    ))
}
// Raw SQL uses the text protocol. PostgreSQL's byte slice decoder expects binary bytea.
fn blob_preview(ty: &str, bytes: &[u8]) -> String {
    let length = if ty == "BYTEA" && bytes.starts_with(b"\\x") {
        (bytes.len() - 2) / 2
    } else {
        bytes.len()
    };
    format!("<BLOB {length} bytes>")
}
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

struct Lease<D: sqlx::Database>(Option<sqlx::pool::PoolConnection<D>>);
// Pool connections must be returned to the pool when the lease is dropped.
// Closing each leased connection defeats pooling and forces a new handshake per page.
macro_rules! read_page {
    ($pool:expr,$sql:expr,$cell:ident,$begin:ident,$size:expr,$skip:expr) => {{
        let mut lease = Lease(Some($pool.acquire().await.map_err(|e| e.to_string())?));
        let db = lease.0.as_mut().unwrap();
        $begin(db).await?;
        let result: Result<Page, String> = async {
            let mut stream = db.fetch($sql.as_str());
            let mut page = Page {
                page_size: $size,
                ..Default::default()
            };
            let mut bytes = 0;
            let mut skip = $skip;
            while let Some(row) = stream.try_next().await.map_err(|e| e.to_string())? {
                if skip > 0 {
                    skip -= 1;
                    continue;
                }
                if page.rows.len() == $size {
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
                            let binary = matches!(
                                row.column(i).type_info().name(),
                                "BYTEA"
                                    | "BLOB"
                                    | "LONGBLOB"
                                    | "BINARY"
                                    | "VARBINARY"
                                    | "MEDIUMBLOB"
                                    | "TINYBLOB"
                            );
                            Some(match std::str::from_utf8(v) {
                                Ok(s)
                                    if !binary
                                        || (!matches!(
                                            row.column(i).type_info().name(),
                                            "BYTEA"
                                        ) && !s.contains('\0')) =>
                                {
                                    s.to_owned()
                                }
                                _ => blob_preview(row.column(i).type_info().name(), v),
                            })
                        }
                    });
                }
                page.rows.push(cells)
            }
            drop(stream);
            Ok(page)
        }
        .await;
        let rollback = db.execute("ROLLBACK").await.map_err(|e| e.to_string());
        drop(lease.0.take());
        match (result, rollback) {
            (Err(error), _) => Err(error),
            (Ok(_), Err(error)) => Err(format!("只读事务回滚失败 · {error}")),
            (Ok(page), Ok(_)) => Ok(page),
        }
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
    let mut options = options;
    if !p.charset.is_empty() {
        options = options.charset(&p.charset)
    }
    if !p.socket.is_empty() {
        options = options.socket(&p.socket)
    }
    if !p.disable_tls {
        if !p.ca.is_empty() {
            options = options.ssl_ca(&p.ca)
        }
        if !p.cert.is_empty() {
            options = options.ssl_client_cert(&p.cert).ssl_client_key(&p.key)
        }
    }
    if p.database.is_empty() {
        options
    } else {
        options.database(&p.database)
    }
}

fn write_sql(sql: &str) -> Result<String, String> {
    let mut sql = sql.trim();
    loop {
        if sql.starts_with("--") {
            sql = sql
                .split_once('\n')
                .map_or("", |(_, rest)| rest.trim_start());
        } else if let Some(block) = sql.strip_prefix("/*") {
            sql = block.split_once("*/").ok_or("注释未结束")?.1.trim_start();
        } else {
            break;
        }
    }
    if sql.is_empty() {
        return Err("请输入要执行的 SQL".into());
    }
    if sql.contains('\0') {
        return Err("SQL 含空字符".into());
    }
    let sql = sql.strip_suffix(';').map(str::trim).unwrap_or(sql);
    let keyword = sql
        .split_whitespace()
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    if matches!(
        keyword.as_str(),
        "select" | "show" | "describe" | "desc" | "explain"
    ) {
        return Err("查询语句请关闭写入模式".into());
    }
    if !matches!(
        keyword.as_str(),
        "with"
            | "insert"
            | "update"
            | "delete"
            | "replace"
            | "create"
            | "alter"
            | "drop"
            | "truncate"
            | "grant"
            | "revoke"
            | "rename"
            | "comment"
            | "merge"
    ) {
        return Err("不支持的远程写入语句".into());
    }
    Ok(sql.to_owned())
}

fn pg_options(p: &Profile) -> sqlx::postgres::PgConnectOptions {
    use sqlx::postgres::{PgConnectOptions, PgSslMode};
    let mut opts = PgConnectOptions::new_without_pgpass()
        .host(&p.host)
        .port(p.port)
        .username(&p.user)
        .password(&p.password)
        .database(&p.database)
        .ssl_mode(if p.disable_tls {
            PgSslMode::Disable
        } else {
            PgSslMode::VerifyFull
        });
    if !p.socket.is_empty() {
        opts = opts.socket(&p.socket)
    }
    if !p.disable_tls {
        if !p.ca.is_empty() {
            opts = opts.ssl_root_cert(&p.ca)
        }
        if !p.cert.is_empty() {
            opts = opts.ssl_client_cert(&p.cert).ssl_client_key(&p.key)
        }
    }
    opts
}
async fn validate_pg(db: &mut sqlx::PgConnection, sql: &str) -> Result<(), String> {
    db.prepare(sql).await.map_err(|e| e.to_string())?;
    Ok(())
}
async fn validate_mysql(db: &mut sqlx::MySqlConnection, sql: &str) -> Result<(), String> {
    if sql.contains('\\') || sql.contains('"') {
        let mode: String = sqlx::query_scalar("SELECT @@SESSION.sql_mode")
            .fetch_one(db)
            .await
            .map_err(|e| e.to_string())?;
        if mode.contains("NO_BACKSLASH_ESCAPES") || mode.contains("ANSI_QUOTES") {
            lex::words(sql, false, false)?;
        }
    }
    Ok(())
}
async fn write(pool: Pools, sql: String) -> Result<Page, String> {
    let sql = write_sql(&sql)?;
    let pg = matches!(pool, Pools::Pg(_));
    macro_rules! write_page {
        ($pool:expr,$cell:ident,$validate:ident) => {{
            let mut lease = Lease(Some($pool.acquire().await.map_err(|e| e.to_string())?));
            let db = lease.0.as_mut().unwrap();
            lex::words(&sql, pg, true)?;
            $validate(db, &sql).await?;
            let mut stream = db.fetch_many(sql.as_str());
            let mut page = Page {
                page_size: 100,
                ..Default::default()
            };
            let mut bytes = 0;
            while let Some(item) = stream.try_next().await.map_err(|e| e.to_string())? {
                match item {
                    sqlx::Either::Left(result) => page.affected = Some(result.rows_affected()),
                    sqlx::Either::Right(row) => {
                        if page.rows.len() >= 100 || page.has_more {
                            page.has_more = true;
                            continue;
                        }
                        if page.columns.is_empty() {
                            page.columns =
                                row.columns().iter().map(|c| c.name().to_owned()).collect()
                        }
                        let mut cells = Vec::new();
                        for i in 0..row.len() {
                            let value = $cell(&row, i).map_err(|e| e.to_string())?;
                            bytes += value.map_or(0, |s| s.len()) + 16;
                            if bytes > 8388608 {
                                page.has_more = true;
                                break;
                            }
                            cells.push(value.map(|v| match std::str::from_utf8(v) {
                                Ok(text)
                                    if !matches!(
                                        row.column(i).type_info().name(),
                                        "BYTEA"
                                            | "BLOB"
                                            | "LONGBLOB"
                                            | "BINARY"
                                            | "VARBINARY"
                                            | "MEDIUMBLOB"
                                            | "TINYBLOB"
                                    ) || (!matches!(
                                        row.column(i).type_info().name(),
                                        "BYTEA"
                                    ) && !text.contains('\0')) =>
                                {
                                    text.to_owned()
                                }
                                _ => blob_preview(row.column(i).type_info().name(), v),
                            }));
                        }
                        if !page.has_more {
                            page.rows.push(cells)
                        } else {
                            break;
                        }
                    }
                }
            }
            drop(stream);
            drop(lease.0.take());
            Ok(page)
        }};
    }
    match pool {
        Pools::Pg(pool) => write_page!(pool, pg_cell, validate_pg),
        Pools::Mysql(pool) => write_page!(pool, mysql_cell, validate_mysql),
    }
}
#[cfg(test)]
async fn read(pool: Pools, sql: String, size: usize) -> Result<Page, String> {
    read_offset(pool, sql, size, 0).await
}
async fn read_offset(pool: Pools, sql: String, size: usize, skip: u32) -> Result<Page, String> {
    match pool {
        Pools::Pg(pool) => read_page!(pool, sql, pg_cell, begin_pg, size, skip),
        Pools::Mysql(pool) => read_page!(pool, sql, mysql_cell, begin_mysql, size, skip),
    }
}
fn valid_host(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 255
        && value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || ".:-[]%".contains(c))
        && !value.contains("..")
}

#[tauri::command]
pub async fn remote_read(
    profile: Profile,
    sql: String,
    offset: u32,
    catalog: Option<bool>,
    page_size: Option<usize>,
    object: Option<String>,
    request_id: Option<String>,
    window: tauri::WebviewWindow,
    state: tauri::State<'_, crate::Workspace>,
) -> Result<Page, String> {
    let started = std::time::Instant::now();
    let (_cancel_guard, cancel_notify) = crate::db_cancel::register(request_id)?;
    let work = tokio::time::timeout(
        std::time::Duration::from_secs(profile.timeout.unwrap_or(20).clamp(1, 120)),
        async move {
            let mut profile = profile;
            if !valid_host(&profile.host)
                || (!profile.proxy_host.is_empty() && !valid_host(&profile.proxy_host))
            {
                return Err("主机地址无效".into());
            }
            match profile.engine.as_str() {
                "MySQL" | "TiDB" | "PostgreSQL" | "MariaDB" => {
                    let size = page_size.unwrap_or(100).clamp(1, 1000);
                    let (statement, skip) = page_sql(
                        &sql,
                        offset,
                        catalog.unwrap_or(false),
                        size,
                        profile.engine == "PostgreSQL",
                    )?;
                    let (pool, _route) =
                        sessions::routed(&mut profile, &state, window.label()).await?;
                    let _temporary = pool.temporary(&profile);
                    read_offset(pool, statement, size, skip).await
                }
                _ => {
                    let _route = route(&mut profile, &state, window.label()).await?;
                    browse::load(profile, object)
                        .await
                        .map_err(|e| e.to_string())
                }
            }
        },
    );
    let mut page = if let Some(notify) = cancel_notify {
        tokio::select! {
            _ = notify.notified() => return Err("查询已取消".to_owned()),
            res = work => res.map_err(|_| "连接或查询超时")??,
        }
    } else {
        work.await.map_err(|_| "连接或查询超时")??
    };
    page.elapsed_ms = started.elapsed().as_millis();
    Ok(page)
}
#[tauri::command]
pub async fn remote_execute(
    profile: Profile,
    sql: String,
    window: tauri::WebviewWindow,
    state: tauri::State<'_, crate::Workspace>,
) -> Result<Page, String> {
    let started = std::time::Instant::now();
    let mut page = tokio::time::timeout(
        std::time::Duration::from_secs(profile.timeout.unwrap_or(20).clamp(1, 120)),
        async move {
            let mut profile = profile;
            if !valid_host(&profile.host)
                || (!profile.proxy_host.is_empty() && !valid_host(&profile.proxy_host))
            {
                return Err("主机地址无效".into());
            }
            let (pool, _route) = sessions::routed(&mut profile, &state, window.label()).await?;
            let _temporary = pool.temporary(&profile);
            write(pool, sql).await
        },
    )
    .await
    .map_err(|_| "连接或写入超时")??;
    page.elapsed_ms = started.elapsed().as_millis();
    Ok(page)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn select_accepts_comments_cte_and_string_semicolons() {
        assert!(select("-- note\nSELECT ';'", 0, false).is_ok());
        assert!(select("WITH items AS (SELECT 1) SELECT * FROM items", 0, false).is_ok());
        assert!(select("SHOW TABLES", 0, false).is_ok());
        assert!(select("SELECT 1; DROP TABLE t", 0, false).is_err());
        let repeated = "SELECT 1 AS x,2 AS x LIMIT 1";
        assert_eq!(select(repeated, 0, false).unwrap(), repeated);
        assert_eq!(
            write_sql("-- note\n/* ok */ UPDATE tab SET x=1").unwrap(),
            "UPDATE tab SET x=1"
        );
        assert!(select("DELETE FROM t", 0, false).is_err());
        assert!(select("EXPLAIN ANALYZE SELECT 1", 0, false).is_err());
        assert!(select(
            "WITH gone AS (DELETE FROM t RETURNING id) SELECT * FROM gone",
            0,
            false
        )
        .is_err());
    }
    #[test]
    fn host_validation_accepts_ipv6_and_rejects_spaces() {
        assert!(valid_host("[2001:db8::1]"));
        assert!(valid_host("proxy.example.com"));
        assert!(!valid_host("proxy host"));
    }
    #[tokio::test]
    async fn proxy_route_accepts_reconnect_and_stops() {
        use tokio::{
            io::{AsyncReadExt, AsyncWriteExt},
            net::{TcpListener, TcpStream},
        };
        let proxy = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mut profile = Profile {
            engine: "MySQL".into(),
            host: "localhost".into(),
            port: 3306,
            disable_tls: true,
            proxy_host: "127.0.0.1".into(),
            proxy_port: proxy.local_addr().unwrap().port(),
            ..Default::default()
        };
        let server = tokio::spawn(async move {
            for _ in 0..2 {
                let (mut stream, _) = proxy.accept().await.unwrap();
                let mut headers = Vec::new();
                while !headers.ends_with(b"\r\n\r\n") {
                    headers.push(stream.read_u8().await.unwrap());
                }
                assert!(headers.starts_with(b"CONNECT localhost:3306 "));
                stream.write_all(b"HTTP/1.1 200 OK\r\n\r\nY").await.unwrap();
            }
        });
        let guard = route(&mut profile, &crate::Workspace::default(), "fixture")
            .await
            .unwrap()
            .unwrap();
        for _ in 0..2 {
            let mut client = TcpStream::connect(("127.0.0.1", profile.port))
                .await
                .unwrap();
            assert_eq!(
                tokio::time::timeout(std::time::Duration::from_secs(3), client.read_u8())
                    .await
                    .unwrap()
                    .unwrap(),
                b'Y'
            );
        }
        server.await.unwrap();
        drop(guard);
        tokio::task::yield_now().await;
        assert!(TcpStream::connect(("127.0.0.1", profile.port))
            .await
            .is_err());
    }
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
            proxy_user: String::new(),
            proxy_password: String::new(),
            session: String::new(),
            user: "reader".into(),
            password: String::new(),
            database: String::new(),
            auth_source: String::new(),
            ..Default::default()
        };
        assert_eq!(mysql_options(&profile).get_database(), None);
        profile.database = "reports".into();
        assert_eq!(mysql_options(&profile).get_database(), Some("reports"));
    }
    #[test]
    fn tls_requires_explicit_opt_in() {
        use sqlx::mysql::MySqlSslMode;
        let mut data = serde_json::json!({"engine":"MariaDB","host":"localhost","port":4000,
            "user":"reader","database":"","password":""});
        let plain: Profile = serde_json::from_value(data.clone()).unwrap();
        assert!(matches!(
            mysql_options(&plain).get_ssl_mode(),
            MySqlSslMode::Disabled
        ));
        data["disableTls"] = false.into();
        let secure: Profile = serde_json::from_value(data).unwrap();
        assert!(matches!(
            mysql_options(&secure).get_ssl_mode(),
            MySqlSslMode::VerifyIdentity
        ));
    }
    #[test]
    fn pg_binary_length() {
        assert_eq!(blob_preview("BYTEA", br"\x0a"), "<BLOB 1 bytes>");
        assert_eq!(blob_preview("BLOB", br"\x0a"), "<BLOB 4 bytes>");
    }
    #[test]
    fn single_page() {
        assert!(select("DELETE FROM t", 0, false).is_err());
        assert!(select("SELECT 1; DROP TABLE t", 0, false).is_err());
        assert!(select("select 1;", 100, false)
            .unwrap()
            .ends_with("LIMIT 101 OFFSET 100"));
        assert!(select(
            "select schema_name from information_schema.schemata",
            100,
            true
        )
        .unwrap()
        .ends_with("kavro_page ORDER BY 1 LIMIT 101 OFFSET 100"));
    }
}
