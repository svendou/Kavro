use std::collections::{BTreeMap, BTreeSet};

use serde::Serialize;

use crate::{files::local_path, Reply};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Candidate {
    name: String,
    hostname: String,
    port: Option<u16>,
    username: Option<String>,
    key_file: Option<String>,
    needs_proxy: bool,
}

#[derive(Serialize)]
pub struct Import {
    hosts: Vec<Candidate>,
    extended: bool,
}

fn parse(source: &str) -> Import {
    let mut sections = vec![(vec!["*".to_owned()], BTreeMap::new())];
    let mut aliases = BTreeSet::new();
    let mut extended = false;
    for line in source.lines() {
        let line = line.trim();
        let Some(separator) = line.find(|ch: char| ch == '=' || ch.is_whitespace()) else {
            continue;
        };
        let name = line[..separator].to_ascii_lowercase();
        let value =
            line[separator..].trim_start_matches(|ch: char| ch == '=' || ch.is_whitespace());
        if name == "match" || name == "include" {
            extended = true;
            if name == "match" {
                sections.push((Vec::new(), BTreeMap::new()));
            }
            continue;
        }
        let Some(args) = shlex::split(value) else {
            continue;
        };
        if name == "host" {
            aliases.extend(
                args.iter()
                    .filter(|alias| !alias.contains(['*', '?', '!']))
                    .cloned(),
            );
            sections.push((args, BTreeMap::new()));
        } else if let Some(arg) = args.into_iter().next() {
            sections.last_mut().unwrap().1.entry(name).or_insert(arg);
        }
    }

    let hosts = aliases
        .into_iter()
        .map(|name| {
            let mut effective = BTreeMap::new();
            for (patterns, options) in &sections {
                let mut matched = false;
                let mut excluded = false;
                for pattern in patterns {
                    if let Some(negated) = pattern.strip_prefix('!') {
                        excluded |= host_matches(negated, &name);
                    } else {
                        matched |= host_matches(pattern, &name);
                    }
                }
                if matched && !excluded {
                    for (key, value) in options {
                        effective.entry(key.as_str()).or_insert(value.as_str());
                    }
                }
            }
            let hostname = effective
                .get("hostname")
                .copied()
                .unwrap_or(&name)
                .replace("%h", &name);
            let needs_proxy = ["proxyjump", "proxycommand"].iter().any(|key| {
                effective
                    .get(key)
                    .is_some_and(|value| !value.eq_ignore_ascii_case("none"))
            });
            Candidate {
                hostname,
                name,
                port: effective
                    .get("port")
                    .and_then(|value| value.parse::<u16>().ok())
                    .filter(|port| *port != 0),
                username: effective.get("user").map(|value| (*value).to_owned()),
                key_file: effective
                    .get("identityfile")
                    .filter(|value| !value.eq_ignore_ascii_case("none") && !value.contains('%'))
                    .map(|value| (*value).to_owned()),
                needs_proxy,
            }
        })
        .collect();
    Import { hosts, extended }
}

fn host_matches(pattern: &str, value: &str) -> bool {
    let pattern = pattern.as_bytes();
    let value = value.as_bytes();
    let (mut p, mut v) = (0, 0);
    let mut star = None;
    let mut after_star = 0;
    while v < value.len() {
        match pattern.get(p) {
            Some(b'*') => {
                star = Some(p);
                after_star = v;
                p += 1;
            }
            Some(&byte) if byte == b'?' || byte.eq_ignore_ascii_case(&value[v]) => {
                p += 1;
                v += 1;
            }
            _ => {
                let Some(star) = star else {
                    return false;
                };
                after_star += 1;
                v = after_star;
                p = star + 1;
            }
        }
    }
    pattern[p..].iter().all(|byte| *byte == b'*')
}

#[tauri::command]
pub async fn inspect_ssh_config(path: Option<String>) -> Reply<Import> {
    use tokio::io::AsyncReadExt;
    let path = local_path(path.as_deref().unwrap_or("~/.ssh/config"));
    let mut text = String::new();
    let file = tokio::fs::File::open(&path)
        .await
        .map_err(|error| format!("无法读取 SSH 配置 {} · {error}", path.display()))?;
    file.take(1024 * 1024 + 1)
        .read_to_string(&mut text)
        .await
        .map_err(|error| error.to_string())?;
    if text.len() > 1024 * 1024 {
        return Err("SSH 配置文件超过 1 MiB".into());
    }
    Ok(parse(&text))
}

#[cfg(test)]
mod tests {
    use super::parse;

    #[test]
    fn matches_named_aliases_defaults_and_marks_proxies() {
        let result = parse(
            "Host web web-2\n HostName %h.example.test\n User deploy\nHost * !web-2\n Port 2222\nHost web-2\n ProxyJump bastion\nInclude another-config\n",
        );
        assert_eq!(result.hosts.len(), 2);
        assert_eq!(result.hosts[0].hostname, "web.example.test");
        assert_eq!(result.hosts[0].port, Some(2222));
        assert_eq!(result.hosts[1].port, None);
        assert!(result.hosts[1].needs_proxy);
        assert!(result.extended);
    }
}
