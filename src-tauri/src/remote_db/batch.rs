use super::*;

fn validate(items: &[String], pg: bool) -> Result<(), String> {
    if !(2..=200).contains(&items.len()) {
        return Err("事务需要 2 到 200 条写入语句".into());
    }
    for sql in items {
        let words = lex::words(sql, pg, true)?;
        if !matches!(
            words.first().map(String::as_str),
            Some("insert" | "update" | "delete" | "replace" | "merge")
        ) {
            return Err("事务模式仅支持不带 RETURNING 的数据写入".into());
        }
    }
    Ok(())
}

#[cfg(test)]
#[test]
fn returning_column_and_result() {
    let file = tempfile::NamedTempFile::new().unwrap();
    let path = file.path().to_str().unwrap().to_string();
    let db = rusqlite::Connection::open(&path).unwrap();
    db.execute(
        "CREATE TABLE t(id INTEGER PRIMARY KEY, \"returning\" INTEGER)",
        [],
    )
    .unwrap();
    local(
        path.clone(),
        vec![
            "/* note */ INSERT INTO t VALUES (1,0)".into(),
            "UPDATE t SET \"returning\"=2 WHERE id=1".into(),
        ],
    )
    .unwrap();
    assert!(local(
        path,
        vec![
            "UPDATE t SET \"returning\"=3".into(),
            "UPDATE t SET \"returning\"=4 RETURNING id".into()
        ]
    )
    .is_err());
    assert_eq!(
        db.query_row("SELECT \"returning\" FROM t", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        2
    );
}
fn result(count: u64, started: std::time::Instant) -> Page {
    Page {
        affected: Some(count),
        elapsed_ms: started.elapsed().as_millis(),
        ..Default::default()
    }
}
fn local(path: String, items: Vec<String>) -> Result<Vec<Page>, String> {
    validate(&items, false)?;
    let mut db = crate::database::grid_connection(path)?;
    let tx = db.transaction().map_err(|e| e.to_string())?;
    let mut pages = Vec::new();
    for (i, sql) in items.iter().enumerate() {
        let now = std::time::Instant::now();
        if tx.prepare(sql).map_err(|e| e.to_string())?.column_count() > 0 {
            return Err("请单独执行返回结果的语句".into());
        }
        let n = tx
            .execute(sql, [])
            .map_err(|e| format!("第 {} 条失败，已回滚 · {e}", i + 1))?;
        pages.push(result(n as u64, now));
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(pages)
}
pub(super) async fn execute(pool: Pools, items: &[String]) -> Result<Vec<Page>, String> {
    validate(items, matches!(pool, Pools::Pg(_)))?;
    macro_rules! apply {
        ($pool:expr) => {{
            let mut tx = $pool.begin().await.map_err(|e| e.to_string())?;
            let mut pages = Vec::new();
            for (i, sql) in items.iter().enumerate() {
                let now = std::time::Instant::now();
                let statement = tx
                    .prepare(sql.as_str())
                    .await
                    .map_err(|e| format!("第 {} 条校验失败 · {e}", i + 1))?;
                if !sqlx::Statement::columns(&statement).is_empty() {
                    tx.rollback().await.map_err(|e| e.to_string())?;
                    return Err("结果集语句请单独执行，事务已回滚".into());
                }
                match sqlx::query(sql).execute(&mut *tx).await {
                    Ok(r) => pages.push(result(r.rows_affected(), now)),
                    Err(e) => {
                        tx.rollback().await.map_err(|r| format!("回滚失败 · {r}"))?;
                        return Err(format!("第 {} 条失败，已请求回滚 · {e}", i + 1));
                    }
                }
            }
            tx.commit().await.map_err(|e| e.to_string())?;
            Ok(pages)
        }};
    }
    match pool {
        Pools::Mysql(p) => apply!(p),
        Pools::Pg(p) => apply!(p),
    }
}
#[tauri::command]
pub async fn database_batch(
    mut profile: Profile,
    path: String,
    items: Vec<String>,
    window: tauri::WebviewWindow,
    state: tauri::State<'_, crate::Workspace>,
) -> Result<Vec<Page>, String> {
    if profile.engine == "SQLite" {
        return tokio::task::spawn_blocking(move || local(path, items))
            .await
            .map_err(|e| e.to_string())?;
    }
    if !valid_host(&profile.host)
        || (!profile.proxy_host.is_empty() && !valid_host(&profile.proxy_host))
    {
        return Err("主机地址无效".into());
    }
    tokio::time::timeout(
        std::time::Duration::from_secs(profile.timeout.unwrap_or(20).clamp(1, 120)),
        async {
            let (pool, _route) = sessions::routed(&mut profile, &state, window.label()).await?;
            let _temporary = pool.temporary(&profile);
            execute(pool, &items).await
        },
    )
    .await
    .map_err(|_| "事务超时，请刷新核实结果".to_owned())?
}
