use rusqlite::{params, Connection};
use serde_json::Value;
use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
};

type Settings = BTreeMap<String, Value>;

fn db_path(config: &Path) -> PathBuf {
    config.with_file_name("config.sqlite")
}

pub fn mirror_config(config: &Path, values: &Settings) -> Result<(), String> {
    let path = db_path(config);
    if !path.try_exists().map_err(|e| e.to_string())? {
        let tmp = tempfile::NamedTempFile::new_in(path.parent().ok_or("无效目录")?)
            .map_err(|e| e.to_string())?;
        let tmp = tmp.into_temp_path();
        save(&tmp, values, true)?;
        tmp.persist_noclobber(path).map_err(|e| e.to_string())?;
        return Ok(());
    }
    if load(config).is_none() {
        return Err("不能覆盖未知或不可读的配置库".into());
    }
    save(&path, values, false)
}

fn save(path: &Path, values: &Settings, new: bool) -> Result<(), String> {
    let mut connection = Connection::open_with_flags(
        path,
        rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE | rusqlite::OpenFlags::SQLITE_OPEN_NOFOLLOW,
    )
    .map_err(|e| e.to_string())?;
    let transaction = connection
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|e| e.to_string())?;
    if new {
        transaction
            .execute_batch(
                "PRAGMA application_id=1262572114;
            CREATE TABLE config_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
            CREATE TABLE config_values (key TEXT PRIMARY KEY, value TEXT NOT NULL);",
            )
            .map_err(|e| e.to_string())?;
    } else if transaction.query_row("PRAGMA application_id", [], |r| r.get::<_, i64>(0))
        != Ok(1262572114)
        || transaction
            .query_row(
                "SELECT value FROM config_meta WHERE key='schema_version'",
                [],
                |r| r.get::<_, String>(0),
            )
            .as_deref()
            != Ok("1")
    {
        return Err("配置库版本不兼容".into());
    }
    for (key, value) in values {
        let json = serde_json::to_string(value).map_err(|e| e.to_string())?;
        transaction
            .execute(
                "INSERT INTO config_values(key,value) VALUES(?1,?2)
             ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                params![key, json],
            )
            .map_err(|e| e.to_string())?;
    }
    let keys: Vec<String> = transaction
        .prepare("SELECT key FROM config_values")
        .map_err(|e| e.to_string())?
        .query_map([], |row| row.get(0))
        .map_err(|e| e.to_string())?
        .collect::<Result<_, _>>()
        .map_err(|e| e.to_string())?;
    for key in keys {
        if !values.contains_key(&key) {
            transaction
                .execute("DELETE FROM config_values WHERE key=?1", params![key])
                .map_err(|e| e.to_string())?;
        }
    }
    transaction
        .execute(
            "INSERT INTO config_meta(key,value) VALUES('schema_version','1')
         ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            [],
        )
        .map_err(|e| e.to_string())?;
    transaction.commit().map_err(|e| e.to_string())
}

pub fn load(config: &Path) -> Option<Settings> {
    let db = Connection::open_with_flags(
        db_path(config),
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NOFOLLOW,
    )
    .ok()?;
    if db
        .query_row("PRAGMA application_id", [], |row| row.get::<_, i64>(0))
        .ok()?
        != 1262572114
    {
        return None;
    }
    let version: String = db
        .query_row(
            "SELECT value FROM config_meta WHERE key='schema_version'",
            [],
            |r| r.get(0),
        )
        .ok()?;
    if version != "1" {
        return None;
    }
    let mut stmt = db.prepare("SELECT key,value FROM config_values").ok()?;
    let mut rows = stmt.query([]).ok()?;
    let mut values = Settings::new();
    while let Some(row) = rows.next().ok()? {
        values.insert(
            row.get(0).ok()?,
            serde_json::from_str(&row.get::<_, String>(1).ok()?).ok()?,
        );
    }
    Some(values)
}

pub fn exists(config: &Path) -> Result<bool, String> {
    db_path(config).try_exists().map_err(|e| e.to_string())
}

static STORE: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();
pub fn init(dir: PathBuf) {
    if std::fs::create_dir_all(&dir).is_ok() {
        let _ = STORE.set(dir.join("transfers.sqlite"));
    }
}

pub fn checkpoint(key: &str, update: Option<&str>) -> Option<String> {
    let db = Connection::open(STORE.get()?).ok()?;
    db.execute_batch("CREATE TABLE IF NOT EXISTS parts(id TEXT PRIMARY KEY, name TEXT NOT NULL)")
        .ok()?;
    match update {
        Some("") => {
            db.execute("DELETE FROM parts WHERE id=?1", [key]).ok()?;
            None
        }
        Some(name) => {
            db.execute("INSERT OR REPLACE INTO parts VALUES(?1,?2)", [key, name])
                .ok()?;
            Some(name.into())
        }
        None => db
            .query_row("SELECT name FROM parts WHERE id=?1", [key], |r| r.get(0))
            .ok(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn mirrors_and_removes_stale_values() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("config.json");
        let mut values = BTreeMap::new();
        values.insert("kavro-host:a".to_string(), Value::String("one".into()));
        mirror_config(&path, &values).unwrap();
        values.remove("kavro-host:a");
        values.insert("kavro-host:b".to_string(), Value::Bool(true));
        mirror_config(&path, &values).unwrap();
        let db = Connection::open(dir.path().join("config.sqlite")).unwrap();
        let count: i64 = db
            .query_row("SELECT count(*) FROM config_values", [], |row| row.get(0))
            .unwrap();
        assert_eq!(count, 1);
        assert_eq!(load(&path), Some(values));
        db.execute(
            "UPDATE config_meta SET value='2' WHERE key='schema_version'",
            [],
        )
        .unwrap();
        assert!(mirror_config(&path, &Settings::new()).is_err());
        assert_eq!(
            db.query_row("SELECT count(*) FROM config_values", [], |r| r
                .get::<_, i64>(0))
                .unwrap(),
            1
        );
    }
}
