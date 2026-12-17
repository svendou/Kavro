use futures_util::TryStreamExt;
use serde::{Deserialize, Serialize};
use sqlx::{Column, ConnectOptions, Executor, Row};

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
    Ok(row.try_get_unchecked::<Option<&str>, _>(i)?.map(str::as_bytes))
}

fn mysql_cell(row: &sqlx::mysql::MySqlRow, i: usize) -> sqlx::Result<Option<&[u8]>> {
    row.try_get_unchecked(i)
}

macro_rules! read_page {
    ($opts:expr,$sql:expr,$cell:ident) => {{
        let mut db = $opts.connect().await.map_err(|e| e.to_string())?;
        db.execute("START TRANSACTION READ ONLY")
            .await
            .map_err(|e| e.to_string())?;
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
            sql, pg_cell
        ),
        "MySQL" | "MariaDB" => read_page!(mysql_options(&p), sql, mysql_cell),
        _ => Err("未知数据库类型".into()),
    }
}
#[tauri::command]
pub async fn remote_read(profile: Profile, sql: String, offset: u32, catalog: Option<bool>) -> Result<Page, String> {
    let started = std::time::Instant::now();
    let mut page = tokio::time::timeout(
        std::time::Duration::from_secs(20),
        read(profile, select(&sql, offset, catalog.unwrap_or(false))?),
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
    fn mysql_without_default_database() {
        let mut profile = Profile {
            engine: "MySQL".into(), host: "localhost".into(), port: 4000, disable_tls: false,
            user: "reader".into(), password: String::new(), database: String::new(),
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
        assert!(matches!(mysql_options(&secure).get_ssl_mode(), MySqlSslMode::VerifyIdentity));
        data["disableTls"] = true.into();
        let plain: Profile = serde_json::from_value(data).unwrap();
        assert!(matches!(mysql_options(&plain).get_ssl_mode(), MySqlSslMode::Disabled));
    }
    #[test]
    fn single_page() {
        assert!(select("DELETE FROM t", 0, false).is_err());
        assert!(select("SELECT 1; DROP TABLE t", 0, false).is_err());
        assert!(select("select 1;", 100, false).unwrap().ends_with("kavro_page LIMIT 101 OFFSET 100"));
        assert!(select("select schema_name from information_schema.schemata", 100, true)
            .unwrap().ends_with("kavro_page ORDER BY 1 LIMIT 101 OFFSET 100"));
    }
}
