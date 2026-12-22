mod external;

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
    #[serde(skip_serializing_if = "Option::is_none")]
    proxy_jump: Option<String>,
    group: Option<String>,
    note: Option<String>,
    needs_key: bool,
}

#[derive(Serialize)]
pub struct Import {
    hosts: Vec<Candidate>,
    extended: bool,
    source: &'static str,
    skipped: usize,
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
            let proxy_jump = effective
                .get("proxyjump")
                .copied()
                .filter(|value| !value.is_empty() && !value.eq_ignore_ascii_case("none"))
                .map(str::to_owned);
            let needs_proxy = effective
                .get("proxycommand")
                .is_some_and(|value| !value.is_empty() && !value.eq_ignore_ascii_case("none"));
            let port = effective
                .get("port")
                .and_then(|value| value.parse::<u16>().ok())
                .filter(|port| *port != 0);
            let username = effective.get("user").map(|value| (*value).to_owned());
            let key_file = effective.get("identityfile").and_then(|value| {
                expand_identity_file(value, &name, &hostname, port, username.as_deref())
            });
            Candidate {
                hostname,
                name,
                port,
                username,
                key_file,
                needs_proxy,
                proxy_jump,
                group: None,
                note: None,
                needs_key: false,
            }
        })
        .collect();
    Import {
        hosts,
        extended,
        source: "OpenSSH",
        skipped: 0,
    }
}

fn expand_identity_file(
    value: &str,
    alias: &str,
    hostname: &str,
    port: Option<u16>,
    remote_user: Option<&str>,
) -> Option<String> {
    if value.eq_ignore_ascii_case("none") {
        return None;
    }
    let mut expanded = String::new();
    let mut chars = value.chars();
    while let Some(ch) = chars.next() {
        if ch != '%' {
            expanded.push(ch);
            continue;
        }
        match chars.next()? {
            '%' => expanded.push('%'),
            'd' => expanded.push_str(local_path("~").to_str()?),
            'h' => expanded.push_str(hostname),
            'n' => expanded.push_str(alias),
            'p' => expanded.push_str(&port.unwrap_or(22).to_string()),
            'r' => expanded.push_str(remote_user?),
            'u' => expanded
                .push_str(&std::env::var(if cfg!(windows) { "USERNAME" } else { "USER" }).ok()?),
            _ => return None,
        }
    }
    Some(expanded)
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
    let path = local_path(path.as_deref().unwrap_or("~/.ssh/config"));
    tokio::task::spawn_blocking(move || external::inspect(&path))
        .await
        .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::{local_path, parse};

    #[test]
    fn expands_identity_file_tokens_using_the_effective_host() {
        let result = parse("Host work\n HostName server.test\n Port 2222\n User deploy\n IdentityFile %d/.ssh/%n-%h-%r-%p%%");
        let key = result.hosts[0].key_file.as_deref().unwrap();
        assert_eq!(
            key,
            format!(
                "{}/.ssh/work-server.test-deploy-2222%",
                local_path("~").display()
            )
        );
    }

    #[test]
    fn matches_named_aliases_defaults_and_marks_proxies() {
        let result = parse(
            "Host web web-2\n HostName %h.example.test\n User deploy\nHost * !web-2\n Port 2222\nHost web-2\n ProxyJump bastion\nInclude another-config\n",
        );
        assert_eq!(result.hosts.len(), 2);
        assert_eq!(result.hosts[0].hostname, "web.example.test");
        assert_eq!(result.hosts[0].port, Some(2222));
        assert_eq!(result.hosts[1].port, None);
        assert!(!result.hosts[1].needs_proxy);
        assert_eq!(result.hosts[1].proxy_jump.as_deref(), Some("bastion"));
        assert!(result.extended);
    }
}
