use crate::Reply;
use rusqlite::{
    hooks::{AuthAction, AuthContext, Authorization},
    limits::Limit,
    types::ValueRef,
    Batch, Connection, OpenFlags,
};
use serde::{Deserialize, Serialize};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use std::time::Instant;

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseOpen {
    path: String,
    read_only: bool,
}
#[derive(Serialize)]
pub struct DatabaseInfo {
    path: String,
    objects: Vec<DatabaseObject>,
}
#[derive(Serialize)]
struct DatabaseObject {
    name: String,
    kind: String,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QueryResult {
    columns: Vec<String>,
    rows: Vec<Vec<Option<String>>>,
    affected: u64,
    elapsed_ms: u128,
    has_more: bool,
    page_size: usize,
}

fn open_database(request: &DatabaseOpen) -> Reply<Connection> {
    open_database_with_cancel(request, None)
}

fn open_database_with_cancel(
    request: &DatabaseOpen,
    cancelled: Option<Arc<AtomicBool>>,
) -> Reply<Connection> {
    let flags = if request.read_only {
        OpenFlags::SQLITE_OPEN_READ_ONLY
    } else {
        OpenFlags::SQLITE_OPEN_READ_WRITE
    };
    if !std::path::Path::new(&request.path).is_file() {
        return Err("请选择已有的 SQLite 文件".into());
    }
    let db = Connection::open_with_flags(&request.path, flags).map_err(|e| e.to_string())?;
    db.execute_batch("PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON;")
        .map_err(|e| e.to_string())?;
    if request.read_only {
        db.execute_batch("PRAGMA query_only=ON")
            .map_err(|e| e.to_string())?;
    }
    db.set_limit(Limit::SQLITE_LIMIT_LENGTH, 16 * 1024 * 1024);
    let start = Instant::now();
    db.progress_handler(
        2000,
        Some(move || {
            start.elapsed().as_secs() >= 30
                || cancelled
                    .as_ref()
                    .is_some_and(|flag| flag.load(Ordering::Relaxed))
        }),
    );
    db.authorizer(Some(|ctx: AuthContext<'_>| match ctx.action {
        AuthAction::Attach { .. }
        | AuthAction::Detach { .. }
        | AuthAction::Transaction { .. }
        | AuthAction::Savepoint { .. } => Authorization::Deny,
        AuthAction::Pragma { pragma_name, .. }
            if ![
                "table_info",
                "table_xinfo",
                "index_list",
                "index_info",
                "foreign_key_list",
            ]
            .iter()
            .any(|n| pragma_name.eq_ignore_ascii_case(n)) =>
        {
            Authorization::Deny
        }
        _ => Authorization::Allow,
    }));
    Ok(db)
}

pub(crate) fn grid_connection(path: String) -> Reply<Connection> {
    let db = open_database(&DatabaseOpen {
        path,
        read_only: false,
    })?;
    db.authorizer(None::<fn(AuthContext<'_>) -> Authorization>);
    Ok(db)
}

#[cfg(test)]
pub fn inspect(request: DatabaseOpen) -> Reply<DatabaseInfo> {
    inspect_with_cancel(request, None)
}

pub fn inspect_with_cancel(
    mut request: DatabaseOpen,
    cancelled: Option<Arc<AtomicBool>>,
) -> Reply<DatabaseInfo> {
    if cancelled
        .as_ref()
        .is_some_and(|f| f.load(Ordering::Relaxed))
    {
        return Err("查询已取消".into());
    }
    request.read_only = true;
    let db = open_database_with_cancel(&request, cancelled.clone())?;
    let map_err = |e: rusqlite::Error| {
        if cancelled
            .as_ref()
            .is_some_and(|f| f.load(Ordering::Relaxed))
        {
            "查询已取消".to_owned()
        } else {
            e.to_string()
        }
    };
    let mut stmt = db
        .prepare("SELECT name,type FROM sqlite_schema WHERE type IN ('table','view') AND name NOT GLOB 'sqlite_*' ORDER BY type,name COLLATE NOCASE")
        .map_err(&map_err)?;
    let objects = stmt
        .query_map([], |r| {
            Ok(DatabaseObject {
                name: r.get(0)?,
                kind: r.get(1)?,
            })
        })
        .map_err(&map_err)?
        .collect::<rusqlite::Result<_>>()
        .map_err(&map_err)?;
    Ok(DatabaseInfo {
        path: request.path,
        objects,
    })
}

fn cell(value: ValueRef<'_>) -> Option<String> {
    Some(match value {
        ValueRef::Null => return None,
        ValueRef::Integer(v) => v.to_string(),
        ValueRef::Real(v) => v.to_string(),
        ValueRef::Text(v) => String::from_utf8_lossy(v).into_owned(),
        ValueRef::Blob(v) => format!("<BLOB {} bytes>", v.len()),
    })
}

#[cfg(test)]
pub fn query(
    request: DatabaseOpen,
    sql: String,
    limit: usize,
    offset: usize,
) -> Reply<QueryResult> {
    query_with_cancel(request, sql, limit, offset, None)
}

pub fn query_with_cancel(
    request: DatabaseOpen,
    sql: String,
    limit: usize,
    offset: usize,
    cancelled: Option<Arc<AtomicBool>>,
) -> Reply<QueryResult> {
    if cancelled
        .as_ref()
        .is_some_and(|f| f.load(Ordering::Relaxed))
    {
        return Err("查询已取消".into());
    }
    let started = Instant::now();
    if !request.read_only && offset != 0 {
        return Err("写操作不支持翻页".into());
    }
    if sql.contains('\0') {
        return Err("SQL 包含空字符".into());
    }
    let db = open_database_with_cancel(&request, cancelled.clone())?;
    let map_err = |e: rusqlite::Error| {
        if cancelled
            .as_ref()
            .is_some_and(|f| f.load(Ordering::Relaxed))
        {
            "查询已取消".to_owned()
        } else {
            e.to_string()
        }
    };
    let mut batch = Batch::new(&db, &sql);
    let mut stmt = batch.next().map_err(&map_err)?.ok_or("请输入 SQL")?;
    if batch.next().map_err(&map_err)?.is_some() {
        return Err("一次只能执行一条 SQL".into());
    }
    if request.read_only && !stmt.readonly() {
        return Err("只读模式禁止修改，请使用「写入」并确认".into());
    }
    let columns: Vec<_> = stmt.column_names().into_iter().map(str::to_owned).collect();
    let mut rows = Vec::new();
    let mut has_more = false;
    let cap = limit
        .clamp(1, 1000)
        .min((2048 / columns.len().max(1)).max(1));
    if columns.is_empty() {
        stmt.execute([]).map_err(&map_err)?;
    } else {
        let mut cursor = stmt.query([]).map_err(&map_err)?;
        let mut bytes = 0usize;
        let mut skipped = 0;
        while let Some(row) = cursor.next().map_err(&map_err)? {
            if skipped < offset {
                skipped += 1;
                continue;
            }
            if rows.len() >= cap {
                has_more = true;
                if request.read_only {
                    break;
                }
                continue;
            }
            let values = (0..columns.len())
                .map(|idx| row.get_ref(idx).map(cell))
                .collect::<rusqlite::Result<_>>()
                .map_err(&map_err)?;
            let values: Vec<Option<String>> = values;
            bytes += values.iter().flatten().map(String::len).sum::<usize>();
            if bytes > 8 * 1024 * 1024 {
                if request.read_only {
                    return Err("结果超过 8 MB，请减少列或行数".into());
                }
                // Drain RETURNING so a committed write is never reported as failed for its preview size.
                has_more = true;
                while cursor.next().map_err(&map_err)?.is_some() {}
                break;
            }
            rows.push(values);
        }
    }
    Ok(QueryResult {
        columns,
        rows,
        affected: db.changes(),
        elapsed_ms: started.elapsed().as_millis(),
        has_more,
        page_size: cap,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sqlite_page_total_is_bounded() {
        let file = tempfile::NamedTempFile::new().unwrap();
        let request = DatabaseOpen {
            path: file.path().to_str().unwrap().into(),
            read_only: true,
        };
        let sql = "SELECT hex(zeroblob(2097152)) UNION ALL SELECT hex(zeroblob(2097153))";
        let error = query(request, sql.into(), 100, 0).err().unwrap();
        assert!(error.contains("8 MB"));
    }
    #[test]
    fn long_utf8_text_roundtrip() {
        let file = tempfile::NamedTempFile::new().unwrap();
        let path = file.path().to_str().unwrap().to_string();
        let db = Connection::open(&path).unwrap();
        db.execute("CREATE TABLE notes(body TEXT)", []).unwrap();
        let original = "中文".repeat(1400) + "…";
        db.execute("INSERT INTO notes VALUES(?)", [&original])
            .unwrap();
        let request = DatabaseOpen {
            path,
            read_only: true,
        };
        let loaded = query(request, "SELECT body FROM notes".into(), 100, 0).unwrap();
        let value = loaded.rows[0][0].as_ref().unwrap();
        assert_eq!(value, &original);
        db.execute("UPDATE notes SET body=?", [value]).unwrap();
        assert_eq!(
            db.query_row("SELECT body FROM notes", [], |r| r.get::<_, String>(0))
                .unwrap(),
            original
        );
    }
    #[test]
    fn browse_and_protect_database() {
        let file = tempfile::NamedTempFile::new().unwrap();
        let req = DatabaseOpen {
            path: file.path().to_string_lossy().into_owned(),
            read_only: true,
        };
        Connection::open(file.path()).unwrap().execute_batch("CREATE TABLE users(id INTEGER,name TEXT); INSERT INTO users VALUES(1,'Ada'),(2,NULL);CREATE VIEW names AS SELECT name FROM users").unwrap();
        assert_eq!(inspect(req.clone()).unwrap().objects.len(), 2);
        let run = |sql: &str, read_only, offset| {
            query(
                DatabaseOpen {
                    read_only,
                    ..req.clone()
                },
                sql.into(),
                1,
                offset,
            )
        };
        assert!(run("PRAGMA table_info(users)", true, 0).unwrap().has_more);
        let sql = "SELECT name FROM users ORDER BY id";
        let first = run(sql, true, 0).unwrap();
        assert_eq!(first.rows[0][0].as_deref(), Some("Ada"));
        assert!(first.has_more);
        let last = run(sql, true, 1).unwrap();
        assert!(!last.has_more);
        assert_eq!(last.rows[0][0], None);
        for statement in [
            "DELETE FROM users",
            "WITH t AS (SELECT 1) DELETE FROM users RETURNING id",
            "PRAGMA query_only=OFF",
            "ATTACH ':memory:' AS aux",
        ] {
            assert!(run(statement, true, 0).is_err());
        }
        assert!(run("DELETE FROM users; SELECT 1", false, 0).is_err());
        assert!(run("DELETE FROM users RETURNING id", false, 1).is_err());
        let changed = run("DELETE FROM users RETURNING id", false, 0).unwrap();
        assert_eq!(changed.affected, 2);
        assert!(changed.has_more);
        assert!(run(sql, true, 0).unwrap().rows.is_empty());
    }
}

#[cfg(test)]
mod cancel_tests {
    use super::*;

    #[test]
    fn cancels_running_sqlite_query_via_progress_handler() {
        let path =
            std::env::temp_dir().join(format!("kavro_cancel_test_{}.db", std::process::id()));
        let _ = std::fs::remove_file(&path);
        {
            let conn = Connection::open(&path).unwrap();
            conn.execute("CREATE TABLE t (id INTEGER)", []).unwrap();
        }
        let flag = Arc::new(AtomicBool::new(false));
        let trigger = flag.clone();
        let handle = std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(30));
            trigger.store(true, Ordering::SeqCst);
        });
        let req = DatabaseOpen {
            path: path.to_string_lossy().into_owned(),
            read_only: true,
        };
        let slow_sql = "WITH RECURSIVE cnt(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM cnt WHERE x < 20000000) SELECT SUM(x) FROM cnt".to_owned();
        let err = query_with_cancel(req, slow_sql, 10, 0, Some(flag)).unwrap_err();
        let _ = handle.join();
        let _ = std::fs::remove_file(&path);
        assert_eq!(err, "查询已取消");
    }
}
