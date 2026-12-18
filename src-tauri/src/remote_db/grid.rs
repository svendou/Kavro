use super::*;
use std::collections::BTreeMap;

type Fields = BTreeMap<String, Option<String>>;
#[derive(Deserialize)]
pub struct Change {
    kind: String,
    values: Fields,
    keys: Fields,
}

struct Statement {
    sql: String,
    params: Vec<Option<String>>,
}

fn build(engine: &str, table: &str, c: Change) -> Result<Statement, String> {
    let pg = engine == "PostgreSQL";
    let quote = if pg || engine == "SQLite" { '"' } else { '`' };
    let ident = |name: &str| {
        format!(
            "{quote}{}{quote}",
            name.replace(quote, &format!("{quote}{quote}"))
        )
    };
    let table = ident(table);
    let mut params = Vec::new();
    let mut bind = |value: Option<String>, column: &str| {
        params.push(value);
        // Let PostgreSQL's row type convert each text value, including custom types.
        if pg {
            format!("(jsonb_populate_record(NULL::{table},jsonb_build_object({}::text,${}::text))).{column}",format!("'{}'",column[1..column.len()-1].replace("\"\"","\"").replace('\'',"''")),params.len())
        } else {
            "?".to_string()
        }
    };
    let mut names = vec![];
    let mut vals = vec![];
    let mut sets = vec![];
    for (field, value) in c.values {
        let column = ident(&field);
        let marker = bind(value, &column);
        sets.push(format!("{column}={marker}"));
        names.push(column);
        vals.push(marker);
    }
    let mut keys = vec![];
    for (field, value) in c.keys {
        if value.is_none() {
            return Err("主键不能为空".into());
        }
        keys.push(format!("{}={}", ident(&field), bind(value, &ident(&field))));
    }
    let filter = keys.join(" AND ");
    let sql = match c.kind.as_str() {
        "insert" if keys.is_empty() && !vals.is_empty() => format!(
            "INSERT INTO {table} ({}) VALUES ({})",
            names.join(", "),
            vals.join(", ")
        ),
        "update" if !keys.is_empty() && !sets.is_empty() => {
            format!("UPDATE {table} SET {} WHERE {filter}", sets.join(", "))
        }
        "delete" if !keys.is_empty() && sets.is_empty() => {
            format!("DELETE FROM {table} WHERE {filter}")
        }
        _ => return Err("缺少主键或待保存的字段".into()),
    };
    Ok(Statement { sql, params })
}

fn local(path: String, batch: Vec<Statement>) -> Result<(), String> {
    let mut db = crate::database::grid_connection(path)?;
    let tx = db.transaction().map_err(|e| e.to_string())?;
    for stmt in batch {
        let count = tx
            .execute(&stmt.sql, rusqlite::params_from_iter(stmt.params))
            .map_err(|e| e.to_string())?;
        check(count as u64)?;
    }
    tx.commit().map_err(|e| e.to_string())
}
fn check(count: u64) -> Result<(), String> {
    if count == 1 {
        Ok(())
    } else {
        Err("目标行不存在或匹配多行，已取消事务".into())
    }
}

async fn commit(pool: Pools, batch: Vec<Statement>) -> Result<(), String> {
    macro_rules! apply {
        ($pool:expr,$cast:expr) => {{
            let mut tx = $pool.begin().await.map_err(|e| e.to_string())?;
            for stmt in batch {
                let mut query = sqlx::query(&stmt.sql);
                for param in stmt.params {
                    query = query.bind($cast(param));
                }
                let count = query
                    .execute(&mut *tx)
                    .await
                    .map_err(|e| e.to_string())?
                    .rows_affected();
                check(count)?;
            }
            tx.commit().await.map_err(|e| e.to_string())
        }};
    }
    match pool {
        Pools::Mysql(pool) => apply!(pool, std::convert::identity),
        Pools::Pg(pool) => apply!(pool, std::convert::identity),
    }
}

#[tauri::command]
pub async fn database_changes(
    mut profile: Profile,
    path: String,
    table: String,
    changes: Vec<Change>,
    preview: bool,
    window: tauri::WebviewWindow,
    state: tauri::State<'_, crate::Workspace>,
) -> Result<Vec<String>, String> {
    if changes.is_empty() || changes.len() > 1000 {
        return Err("每次提交 1 至 1000 行".into());
    }
    let batch = changes
        .into_iter()
        .map(|c| build(&profile.engine, &table, c))
        .collect::<Result<Vec<_>, _>>()?;
    if preview {
        return Ok(batch
            .into_iter()
            .map(|stmt| format!("{}\n参数 {}", stmt.sql, serde_json::json!(stmt.params)))
            .collect());
    }
    if profile.engine == "SQLite" {
        tokio::task::spawn_blocking(move || local(path, batch))
            .await
            .map_err(|e| e.to_string())??;
    } else {
        if !valid_host(&profile.host)
            || (!profile.proxy_host.is_empty() && !valid_host(&profile.proxy_host))
        {
            return Err("主机地址无效".into());
        }
        tokio::time::timeout(
            std::time::Duration::from_secs(profile.timeout.unwrap_or(20).clamp(1, 120)),
            async {
                let (pool, _route) = sessions::routed(&mut profile, &state, window.label()).await?;
                commit(pool, batch).await
            },
        )
        .await
        .map_err(|_| "提交超时，请刷新核实结果")??;
    }
    Ok(vec![])
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn pg_fixture() {
        let Ok(port) = std::env::var("KAVRO_TEST_PG_PORT") else {
            return;
        };
        let p = Profile {
            id: "pg".into(),
            host: "127.0.0.1".into(),
            port: port.parse().unwrap(),
            user: "fixture".into(),
            database: "postgres".into(),
            engine: "PostgreSQL".into(),
            disable_tls: true,
            ..Default::default()
        };
        let pool = sessions::pool(&p, "pg").unwrap();
        write(
            pool.clone(),
            "CREATE TABLE test_grid(id INT PRIMARY KEY, flag BOOLEAN)".into(),
        )
        .await
        .unwrap();
        let page = write(
            pool.clone(),
            "INSERT INTO test_grid VALUES(1,false) RETURNING id".into(),
        )
        .await
        .unwrap();
        assert_eq!(page.rows[0][0].as_deref(), Some("1"));
        let change = build(
            "PostgreSQL",
            "test_grid",
            Change {
                kind: "update".into(),
                values: Fields::from([("flag".into(), Some("true".into()))]),
                keys: Fields::from([("id".into(), Some("1".into()))]),
            },
        )
        .unwrap();
        commit(pool.clone(), vec![change]).await.unwrap();
        write(pool.clone(), r#"CREATE SCHEMA "odd "" schema""#.into())
            .await
            .unwrap();
        let scoped = Profile {
            schema: "odd \" schema".into(),
            ..p
        };
        let other = sessions::pool(&scoped, "pg").unwrap();
        write(
            other.clone(),
            "CREATE TABLE test_grid(id INT PRIMARY KEY, flag BOOLEAN)".into(),
        )
        .await
        .unwrap();
        let empty = read(other, "SELECT flag FROM test_grid".into(), 1)
            .await
            .unwrap();
        assert!(empty.rows.is_empty());
        let page = read(pool, "SELECT flag FROM test_grid".into(), 1)
            .await
            .unwrap();
        assert_eq!(page.rows[0][0].as_deref(), Some("t"));
    }
    #[tokio::test]
    async fn mysql_fixture() {
        let Ok(port) = std::env::var("KAVRO_TEST_MYSQL_PORT") else {
            return;
        };
        let p = Profile {
            password: std::env::var("KAVRO_TEST_DB_PASSWORD").unwrap(),
            id: "fixture".into(),
            host: "127.0.0.1".into(),
            port: port.parse().unwrap(),
            user: "root".into(),
            database: "fixture".into(),
            engine: "MySQL".into(),
            disable_tls: true,
            ..Default::default()
        };
        let pool = sessions::pool(&p, "fixture").unwrap();
        write(
            pool.clone(),
            "CREATE TABLE test_grid(id INT PRIMARY KEY, field VARCHAR(160))".into(),
        )
        .await
        .unwrap();
        let insert = |id: &str| {
            build(
                "MySQL",
                "test_grid",
                Change {
                    kind: "insert".into(),
                    values: Fields::from([
                        ("id".into(), Some(id.into())),
                        ("field".into(), Some("A'B".into())),
                    ]),
                    keys: Fields::new(),
                },
            )
            .unwrap()
        };
        commit(pool.clone(), vec![insert("1"), insert("2")])
            .await
            .unwrap();
        assert!(commit(pool.clone(), vec![insert("3"), insert("1")])
            .await
            .is_err());
        let (sql, skip) = paginate("SELECT * FROM test_grid ORDER BY id", 1, false, 1).unwrap();
        let page = read_offset(pool, sql, 1, skip).await.unwrap();
        assert_eq!(
            page.rows,
            vec![vec![Some("2".to_string()), Some("A'B".to_string())]]
        );
        assert!(!page.has_more);
    }
    #[test]
    fn atomic_grid() {
        let file = tempfile::NamedTempFile::new().unwrap();
        let path = file.path().to_str().unwrap().to_owned();
        let db = rusqlite::Connection::open(&path).unwrap();
        db.execute_batch(
            "CREATE TABLE t(id INTEGER PRIMARY KEY, value TEXT); INSERT INTO t VALUES(1,'before')",
        )
        .unwrap();
        let update = |id: &str| {
            build(
                "SQLite",
                "t",
                Change {
                    kind: "update".into(),
                    values: Fields::from([("value".into(), Some("it's safe".into()))]),
                    keys: Fields::from([("id".into(), Some(id.into()))]),
                },
            )
            .unwrap()
        };
        let value = || {
            db.query_row("SELECT value FROM t", [], |r| r.get::<_, String>(0))
                .unwrap()
        };
        assert!(local(path.clone(), vec![update("1"), update("2")]).is_err());
        assert_eq!(value(), "before");
        local(path, vec![update("1")]).unwrap();
        assert_eq!(value(), "it's safe");
    }
}
