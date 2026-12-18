use super::*;
use serde_json::Value;
type ResultPage = Result<Page, Box<dyn std::error::Error + Send + Sync>>;

fn oracle_page(p: Profile, object: Option<String>) -> ResultPage {
    if !p
        .database
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || "._-".contains(c))
        || p.database.is_empty()
    {
        return Err("服务名无效".into());
    }
    let protocol = if p.disable_tls { "tcp" } else { "tcps" };
    let timeout = p.timeout.unwrap_or(20).clamp(1, 120);
    let target = format!(
        "{protocol}://{}:{}/{}?connect_timeout={timeout}&ssl_server_dn_match=yes",
        p.host, p.port, p.database
    );
    let conn = oracle::Connection::connect(p.user, p.password, target)?;
    conn.set_call_timeout(Some(std::time::Duration::from_secs(timeout)))?;
    let sql=match object{
 None=>"SELECT object_name FROM (SELECT object_name FROM user_objects WHERE object_type IN ('TABLE','VIEW') ORDER BY object_name) WHERE rownum<=5000".into(),
 Some(name)=>format!("SELECT * FROM \"{}\" WHERE rownum<=100",name.replace('"',"\"\""))
 };
    let rows = conn.query(&sql, &[])?;
    let mut page = Page::default();
    for row in rows {
        let row = row?;
        if page.columns.is_empty() {
            page.columns = row
                .column_info()
                .iter()
                .map(|c| c.name().to_string())
                .collect()
        }
        page.rows.push(
            (0..page.columns.len())
                .map(|i| {
                    row.get::<_, Option<String>>(i)
                        .unwrap_or(Some("<二进制或复杂类型>".into()))
                })
                .collect(),
        );
    }
    Ok(page)
}

async fn mssql(p: &Profile, object: Option<&str>) -> ResultPage {
    use tokio_util::compat::TokioAsyncWriteCompatExt;
    let mut config = tiberius::Config::new();
    config.host(&p.host);
    config.port(p.port);
    if !p.database.is_empty() {
        config.database(&p.database)
    }
    config.authentication(tiberius::AuthMethod::sql_server(&p.user, &p.password));
    config.encryption(if p.disable_tls {
        tiberius::EncryptionLevel::NotSupported
    } else {
        tiberius::EncryptionLevel::Required
    });
    let tcp = tokio::net::TcpStream::connect(config.get_addr()).await?;
    let mut client = tiberius::Client::connect(config, tcp.compat_write()).await?;
    let sql=match object{
 None=>"SELECT TOP (5000) TABLE_SCHEMA+'.'+TABLE_NAME FROM INFORMATION_SCHEMA.TABLES ORDER BY 1".to_owned(),
 Some(name)=>{
 let (schema,table)=name.split_once('.').ok_or("缺少架构")?;
 format!("SELECT TOP (100) * FROM [{}].[{}] FOR JSON PATH, INCLUDE_NULL_VALUES",schema.replace(']',"]]"),table.replace(']',"]]"))
 }};
    let rows = client.simple_query(sql).await?.into_first_result().await?;
    let parts = rows
        .iter()
        .filter_map(|r| r.get::<&str, _>(0))
        .map(String::from);
    if object.is_none() {
        return Ok(list(parts));
    }
    let json = parts.collect::<String>();
    let data: Vec<Value> = if json.trim().is_empty() {
        Vec::new()
    } else {
        serde_json::from_str(&json)?
    };
    Ok(Page {
        columns: vec!["JSON".into()],
        rows: data.iter().map(|v| vec![Some(v.to_string())]).collect(),
        ..Default::default()
    })
}

pub(super) async fn load(p: Profile, object: Option<String>) -> ResultPage {
    match p.engine.as_str() {
        "Redis" => redis_page(&p, object.as_deref()).await,
        "MongoDB" => mongo(&p, object.as_deref()).await,
        "Oracle" => tokio::task::spawn_blocking(move || oracle_page(p, object)).await?,
        "SQL Server" => mssql(&p, object.as_deref()).await,
        "ClickHouse" | "Elasticsearch" | "OpenSearch" => http(&p, object.as_deref()).await,
        _ => Err("不支持的类型".into()),
    }
}

fn list(names: impl IntoIterator<Item = String>) -> Page {
    Page {
        columns: vec!["名称".into()],
        rows: names
            .into_iter()
            .take(5000)
            .map(|name| vec![Some(name)])
            .collect(),
        ..Default::default()
    }
}

async fn mongo(p: &Profile, object: Option<&str>) -> ResultPage {
    use mongodb::{
        bson::doc,
        options::{ClientOptions, Credential, ServerAddress, Tls},
    };
    let mut opts = ClientOptions::default();
    opts.hosts = vec![ServerAddress::Tcp {
        host: p.host.clone(),
        port: Some(p.port),
    }];
    if !p.disable_tls {
        opts.tls = Some(Tls::Enabled(Default::default()))
    }
    if !p.user.is_empty() {
        opts.credential = Some(
            Credential::builder()
                .username(p.user.clone())
                .password(p.password.clone())
                .source(if p.auth_source.is_empty() {
                    if p.database.is_empty() {
                        "admin".to_string()
                    } else {
                        p.database.clone()
                    }
                } else {
                    p.auth_source.clone()
                })
                .build(),
        );
    }
    let client = mongodb::Client::with_options(opts)?;
    if p.database.is_empty() {
        return Ok(list(client.list_database_names().await?));
    }
    let db = client.database(&p.database);
    let Some(name) = object else {
        return Ok(list(db.list_collection_names().await?));
    };
    let mut cursor = db
        .collection::<mongodb::bson::Document>(name)
        .find(doc! {})
        .limit(100)
        .await?;
    let mut page = Page {
        columns: vec!["文档".into()],
        ..Default::default()
    };
    let mut bytes = 0;
    while let Some(item) = cursor.try_next().await? {
        let value = serde_json::to_string(&item)?;
        bytes += value.len();
        if bytes > 8388608 {
            return Err("预览超过 8 MB".into());
        }
        page.rows.push(vec![Some(value)]);
    }
    Ok(page)
}

async fn redis_page(p: &Profile, object: Option<&str>) -> ResultPage {
    use redis::{ConnectionAddr, ConnectionInfo, RedisConnectionInfo};
    let addr = if p.disable_tls {
        ConnectionAddr::Tcp(p.host.clone(), p.port)
    } else {
        ConnectionAddr::TcpTls {
            host: p.host.clone(),
            port: p.port,
            insecure: false,
            tls_params: None,
        }
    };
    let client = redis::Client::open(ConnectionInfo {
        addr,
        redis: RedisConnectionInfo {
            db: if p.database.is_empty() {
                0
            } else {
                p.database.parse()?
            },
            username: (!p.user.is_empty()).then(|| p.user.clone()),
            password: (!p.password.is_empty()).then(|| p.password.clone()),
            ..Default::default()
        },
    })?;
    let mut conn = client.get_multiplexed_async_connection().await?;
    if let Some(key) = object {
        let kind: String = redis::cmd("TYPE").arg(key).query_async(&mut conn).await?;
        let val: String = match kind.as_str() {
            "string" => {
                let length: usize = redis::cmd("STRLEN").arg(key).query_async(&mut conn).await?;
                let bytes: Vec<u8> = redis::cmd("GETRANGE")
                    .arg(key)
                    .arg(0)
                    .arg(65535)
                    .query_async(&mut conn)
                    .await?;
                let mut value = String::from_utf8_lossy(&bytes).into_owned();
                if length > bytes.len() {
                    value.push_str("… [已截断]");
                }
                value
            }
            "list" => serde_json::to_string(
                &redis::cmd("LRANGE")
                    .arg(key)
                    .arg(0)
                    .arg(99)
                    .query_async::<Vec<String>>(&mut conn)
                    .await?,
            )?,
            "zset" => serde_json::to_string(
                &redis::cmd("ZRANGE")
                    .arg(key)
                    .arg(0)
                    .arg(99)
                    .arg("WITHSCORES")
                    .query_async::<Vec<String>>(&mut conn)
                    .await?,
            )?,
            "hash" => {
                let mut cursor = 0u64;
                let mut pairs: Vec<(String, String)> = Vec::new();
                loop {
                    let (next, items): (u64, Vec<Vec<u8>>) = redis::cmd("HSCAN")
                        .arg(key)
                        .arg(cursor)
                        .arg("COUNT")
                        .arg(100)
                        .query_async(&mut conn)
                        .await?;
                    for item in items.chunks(2) {
                        if let Some(field) = item.first() {
                            pairs.push((
                                String::from_utf8_lossy(field).into_owned(),
                                String::from_utf8_lossy(
                                    item.get(1).map(Vec::as_slice).unwrap_or_default(),
                                )
                                .into_owned(),
                            ));
                        }
                    }
                    cursor = next;
                    if cursor == 0 || pairs.len() >= 5000 {
                        break;
                    }
                }
                serde_json::to_string(&pairs)?
            }
            "set" => {
                let mut cursor = 0u64;
                let mut values: Vec<String> = Vec::new();
                loop {
                    let (next, items): (u64, Vec<Vec<u8>>) = redis::cmd("SSCAN")
                        .arg(key)
                        .arg(cursor)
                        .arg("COUNT")
                        .arg(100)
                        .query_async(&mut conn)
                        .await?;
                    values.extend(
                        items
                            .into_iter()
                            .map(|v| String::from_utf8_lossy(&v).into_owned()),
                    );
                    cursor = next;
                    if cursor == 0 || values.len() >= 5000 {
                        break;
                    }
                }
                serde_json::to_string(&values)?
            }
            _ => "仅显示类型".into(),
        };
        return Ok(Page {
            columns: vec!["类型".into(), "值预览".into()],
            rows: vec![vec![Some(kind), Some(val)]],
            ..Default::default()
        });
    }
    let mut keys = std::collections::BTreeSet::new();
    let mut cursor = 0u64;
    loop {
        let (next, items): (u64, Vec<Vec<u8>>) = redis::cmd("SCAN")
            .arg(cursor)
            .arg("COUNT")
            .arg(100)
            .query_async(&mut conn)
            .await?;
        keys.extend(
            items
                .into_iter()
                .map(|v| String::from_utf8_lossy(&v).into_owned()),
        );
        cursor = next;
        if cursor == 0 || keys.len() >= 5000 {
            break;
        }
    }
    Ok(list(keys))
}

async fn http(p: &Profile, object: Option<&str>) -> ResultPage {
    let mut builder = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none());
    if !p.proxy_host.is_empty() {
        let mut proxy = reqwest::Proxy::all(format!("http://{}:{}", p.proxy_host, p.proxy_port))?;
        if !p.proxy_user.is_empty() {
            proxy = proxy.basic_auth(&p.proxy_user, &p.proxy_password);
        }
        builder = builder.proxy(proxy);
    }
    let client = builder.build()?;
    let mut url = reqwest::Url::parse("https://localhost")?;
    if p.disable_tls {
        url.set_scheme("http").map_err(|_| "协议错误")?
    }
    url.set_host(Some(&p.host))?;
    url.set_port(Some(p.port)).map_err(|_| "端口错误")?;
    let click = p.engine == "ClickHouse";
    if click {
        let sql = if let Some(name) = object {
            if name.is_empty() || name.contains('\0') {
                return Err("表名无效".into());
            }
            let escaped = name.replace('`', "``");
            format!("SELECT * FROM `{escaped}` LIMIT 100 FORMAT JSON")
        } else {
            "SELECT name FROM system.tables WHERE database=currentDatabase() LIMIT 5000 FORMAT JSON"
                .into()
        };
        url.query_pairs_mut().append_pair("query", &sql);
        if !p.database.is_empty() {
            url.query_pairs_mut().append_pair("database", &p.database);
        }
    } else if let Some(name) = object {
        if name.starts_with('_') || name == ".." || name == "." || name.contains(['/', ',', '*']) {
            return Err("无效索引".into());
        }
        url.path_segments_mut().unwrap().push(name).push("_search");
        url.query_pairs_mut().append_pair("size", "100");
    } else {
        url.set_path("/_cat/indices");
        url.set_query(Some("format=json&h=index"));
    }
    let mut req = client.get(url);
    if !p.user.is_empty() {
        req = req.basic_auth(&p.user, Some(&p.password));
    }
    let mut response = req.send().await?.error_for_status()?;
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await? {
        if bytes.len() + chunk.len() > 8388608 {
            return Err("预览超过 8 MB".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    let json: Value = serde_json::from_slice(&bytes)?;
    let data = if click {
        &json["data"]
    } else if object.is_some() {
        &json["hits"]["hits"]
    } else {
        &json
    };
    let items = data.as_array().ok_or("响应格式错误")?;
    if object.is_none() {
        return Ok(list(items.iter().filter_map(|i| {
            i[if click { "name" } else { "index" }]
                .as_str()
                .map(String::from)
        })));
    }
    Ok(Page {
        columns: vec!["JSON".into()],
        rows: items.iter().map(|i| vec![Some(i.to_string())]).collect(),
        ..Default::default()
    })
}
