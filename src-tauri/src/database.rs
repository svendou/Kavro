use rusqlite::{Connection, OpenFlags};
use serde::{Deserialize, Serialize};

use crate::Reply;

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseOpen {
    pub path: String,
    pub read_only: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseInfo {
    pub path: String,
    pub tables: Vec<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QueryResult {
    pub columns: Vec<String>,
    pub rows: Vec<Vec<String>>,
    pub affected: usize,
    pub elapsed_ms: u128,
}

fn open(request: &DatabaseOpen) -> Reply<Connection> {
    let flags = if request.read_only { OpenFlags::SQLITE_OPEN_READ_ONLY } else { OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_CREATE };
    Connection::open_with_flags(&request.path, flags).map_err(|e| e.to_string())
}

pub fn inspect(request: DatabaseOpen) -> Reply<DatabaseInfo> {
    let connection = open(&request)?;
    let mut statement = connection.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").map_err(|e| e.to_string())?;
    let tables = statement.query_map([], |row| row.get(0)).map_err(|e| e.to_string())?.collect::<Result<Vec<String>, _>>().map_err(|e| e.to_string())?;
    Ok(DatabaseInfo { path: request.path, tables })
}

pub fn query(request: DatabaseOpen, sql: String, limit: usize) -> Reply<QueryResult> {
    let started = std::time::Instant::now();
    let connection = open(&request)?;
    let mut statement = connection.prepare(&sql).map_err(|e| e.to_string())?;
    let columns = statement.column_names().into_iter().map(str::to_owned).collect::<Vec<_>>();
    let mut rows = Vec::new();
    let mut query = statement.query([]).map_err(|e| e.to_string())?;
    while let Some(row) = query.next().map_err(|e| e.to_string())? {
        let mut values = Vec::with_capacity(columns.len());
        for index in 0..columns.len() {
            let value: rusqlite::types::Value = row.get(index).map_err(|e| e.to_string())?;
            values.push(match value { rusqlite::types::Value::Null => "NULL".into(), rusqlite::types::Value::Integer(v) => v.to_string(), rusqlite::types::Value::Real(v) => v.to_string(), rusqlite::types::Value::Text(v) => v, rusqlite::types::Value::Blob(v) => format!("<blob {} bytes>", v.len()) });
        }
        rows.push(values);
        if rows.len() >= limit.clamp(1, 1000) { break; }
    }
    Ok(QueryResult { columns, rows, affected: 0, elapsed_ms: started.elapsed().as_millis() })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn inspects_and_queries_sqlite() {
        let file = tempfile::NamedTempFile::new().unwrap();
        let path = file.path().to_string_lossy().into_owned();
        let connection = Connection::open(&path).unwrap();
        connection.execute("CREATE TABLE users (id INTEGER, name TEXT)", []).unwrap();
        connection.execute("INSERT INTO users VALUES (1,'Ada')", []).unwrap();
        drop(connection);
        let info = inspect(DatabaseOpen { path: path.clone(), read_only: true }).unwrap();
        assert_eq!(info.tables, vec!["users"]);
        let result = query(DatabaseOpen { path, read_only: true }, "SELECT * FROM users".into(), 100).unwrap();
        assert_eq!(result.rows[0][1], "Ada");
    }
}
