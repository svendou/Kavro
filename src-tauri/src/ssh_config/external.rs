use std::{
    collections::BTreeMap,
    fs::{self, File},
    io::{Cursor, Read},
    path::Path,
};

use serde_json::Value;

use super::{parse, Candidate, Import};
use crate::Reply;

const FILE_LIMIT: usize = 1024 * 1024;
const ARCHIVE_LIMIT: usize = 32 * FILE_LIMIT;
const ENTRY_LIMIT: usize = 4096;

pub(super) fn inspect(path: &Path) -> Reply<Import> {
    let metadata =
        fs::metadata(path).map_err(|error| format!("无法读取配置 {} · {error}", path.display()))?;
    if metadata.is_dir() {
        let connections = path.join("conn");
        return finalshell_folder(if connections.is_dir() {
            &connections
        } else {
            path
        });
    }
    let name = path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("");
    let lower = name.to_ascii_lowercase();
    let limit = if lower.ends_with(".xts") || lower.ends_with(".zip") {
        ARCHIVE_LIMIT
    } else {
        FILE_LIMIT
    };
    let bytes = read_bytes(File::open(path).map_err(|error| error.to_string())?, limit)?;
    if lower.ends_with(".mxtsessions") || lower == "mobaxterm.ini" {
        return Ok(parse_moba(&decode(&bytes)?));
    }
    if lower.ends_with(".xts") || lower.ends_with(".zip") {
        let format = if lower.ends_with(".xts") {
            ArchiveFormat::Xshell
        } else {
            ArchiveFormat::FinalShell
        };
        return parse_archive(&bytes, format);
    }
    if lower.ends_with(".xsh") {
        let mut result = empty("Xshell");
        result.add(parse_xshell(&decode(&bytes)?, name, None));
        return Ok(result);
    }
    if lower.ends_with("_connect_config.json") {
        let mut result = empty("FinalShell");
        result.add(parse_finalshell(&bytes, None));
        return Ok(result);
    }
    let text = std::str::from_utf8(&bytes).map_err(|_| "无法识别配置文件的格式或编码")?;
    let result = parse(text.trim_start_matches('\u{feff}'));
    if result.hosts.is_empty() && !result.extended && lower != "config" {
        return Err("请选择 OpenSSH config、MobaXterm .mxtsessions、Xshell .xsh/.xts 或 FinalShell 导出文件。".into());
    }
    Ok(result)
}

fn empty(source: &'static str) -> Import {
    Import {
        hosts: Vec::new(),
        extended: false,
        source,
        skipped: 0,
    }
}

impl Import {
    fn add(&mut self, candidate: Option<Candidate>) {
        if let Some(candidate) = candidate {
            self.hosts.push(candidate);
        } else {
            self.skipped += 1;
        }
    }
}

fn read_bytes(reader: impl Read, limit: usize) -> Reply<Vec<u8>> {
    let mut bytes = Vec::new();
    reader
        .take(limit as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| error.to_string())?;
    if bytes.len() > limit {
        return Err("配置文件超过支持的大小".into());
    }
    Ok(bytes)
}

fn decode(bytes: &[u8]) -> Reply<String> {
    if let Some((encoding, offset)) = encoding_rs::Encoding::for_bom(bytes) {
        return encoding
            .decode_without_bom_handling_and_without_replacement(&bytes[offset..])
            .map(|text| text.into_owned())
            .ok_or_else(|| "无法读取配置文件编码".into());
    }
    if bytes.starts_with(b"[\0") || bytes.starts_with(b"\0[") {
        let encoding = if bytes[0] == 0 {
            encoding_rs::UTF_16BE
        } else {
            encoding_rs::UTF_16LE
        };
        return encoding
            .decode_without_bom_handling_and_without_replacement(bytes)
            .map(|text| text.into_owned())
            .ok_or_else(|| "无法读取 UTF-16 配置".into());
    }
    if let Ok(text) = std::str::from_utf8(bytes) {
        return Ok(text.to_owned());
    }
    encoding_rs::GB18030
        .decode_without_bom_handling_and_without_replacement(bytes)
        .map(|text| text.into_owned())
        .ok_or_else(|| "无法读取配置文件编码".into())
}

fn candidate(
    name: &str,
    hostname: &str,
    port: &str,
    user: &str,
    group: Option<String>,
) -> Option<Candidate> {
    let hostname = hostname.trim();
    if hostname.is_empty()
        || hostname
            .chars()
            .any(|ch| ch.is_control() || ch.is_whitespace())
    {
        return None;
    }
    let port = match port.trim() {
        "" => None,
        value => Some(value.parse::<u16>().ok().filter(|port| *port != 0)?),
    };
    let name = name.trim();
    let user = user.trim();
    Some(Candidate {
        name: if name.is_empty() { hostname } else { name }.to_owned(),
        hostname: hostname.to_owned(),
        port,
        username: (!user.is_empty() && user != "<default>").then(|| user.to_owned()),
        key_file: None,
        needs_proxy: false,
        proxy_jump: None,
        needs_key: false,
        group,
        note: None,
    })
}

fn note(value: &str) -> Option<String> {
    let value = value.trim();
    (!value.is_empty()).then(|| value.chars().take(240).collect())
}

fn group<'a>(parts: impl IntoIterator<Item = &'a str>) -> Option<String> {
    let label = parts
        .into_iter()
        .map(str::trim)
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join(" / ");
    (!label.is_empty()).then_some(label)
}

fn parse_moba(text: &str) -> Import {
    fn unescape(value: &str) -> String {
        value
            .replace("__PIPE__", "|")
            .replace("__PERCENT__", "%")
            .replace("__DIEZE__", "#")
    }
    fn session(name: &str, value: &str, folder: Option<String>) -> Option<Candidate> {
        let mut blocks = value.split('#');
        let settings: Vec<_> = blocks.nth(2)?.split('%').map(unescape).collect();
        let at = |index| settings.get(index).map(String::as_str).unwrap_or("").trim();
        if at(0) != "0" && !at(0).is_empty() {
            return None;
        }
        let mut entry = candidate(&unescape(name), at(1), at(2), at(3), folder)?;
        entry.needs_proxy = !at(8).trim_matches('|').is_empty() || !matches!(at(19), "" | "0");
        entry.needs_key = !at(14).is_empty();
        entry.note = blocks.nth(2).and_then(|value| note(&unescape(value)));
        Some(entry)
    }
    let mut result = empty("MobaXterm");
    let mut bookmarks = true;
    let mut folder = None;
    let mut rows: Vec<(&str, &str)> = Vec::new();
    for line in text.lines().chain(std::iter::once("[]")) {
        let line = line.trim();
        if let Some(section) = line
            .strip_prefix('[')
            .and_then(|line| line.strip_suffix(']'))
        {
            for (name, value) in rows.drain(..) {
                result.add(session(name, value, folder.clone()));
            }
            let section = section.to_ascii_lowercase();
            bookmarks = section == "bookmarks"
                || section.strip_prefix("bookmarks_").is_some_and(|suffix| {
                    !suffix.is_empty() && suffix.bytes().all(|ch| ch.is_ascii_digit())
                });
            folder = None;
        } else if bookmarks && !line.starts_with([';', '#']) {
            if let Some((key, value)) = line.split_once('=') {
                if key.trim().eq_ignore_ascii_case("SubRep") {
                    folder = group(unescape(value).split('\\'));
                } else if value.matches('#').count() >= 2 {
                    rows.push((key, value));
                }
            }
        }
    }
    result
}

fn parse_xshell(text: &str, name: &str, folder: Option<String>) -> Option<Candidate> {
    let mut section = String::new();
    let (mut host, mut port, mut user, mut description) = ("", "", "", "");
    let (mut protocol, mut method, mut key) = ("", "", "");
    let mut needs_proxy = false;
    for line in text.lines().map(str::trim) {
        if let Some(header) = line
            .strip_prefix('[')
            .and_then(|line| line.strip_suffix(']'))
        {
            section = header.to_ascii_lowercase();
        } else if let Some((setting, value)) = line.split_once('=') {
            let value = value.trim();
            match (
                section.as_str(),
                setting.trim().to_ascii_lowercase().as_str(),
            ) {
                ("connection", "host") => host = value,
                ("connection", "port") => port = value,
                ("connection", "protocol") => protocol = value,
                ("connection", "description") => description = value,
                ("connection:authentication", "username") => user = value,
                ("connection:authentication", "method") => method = value,
                ("connection:authentication", "userkey") => key = value,
                ("connection" | "connection:proxy", "proxy" | "firewall") => {
                    needs_proxy |= !value.is_empty()
                        && !value.trim_matches(['<', '>']).eq_ignore_ascii_case("none");
                }
                _ => {}
            }
        }
    }
    if !protocol.is_empty() && !protocol.to_ascii_lowercase().starts_with("ssh") {
        return None;
    }
    let name = name.rsplit_once('.').map_or(name, |(name, _)| name);
    let mut entry = candidate(name, host, port, user, folder)?;
    entry.needs_proxy = needs_proxy;
    entry.needs_key = method == "1"
        || method.to_ascii_lowercase().contains("publickey")
        || (method.is_empty() && !key.is_empty());
    entry.note = note(description);
    Some(entry)
}

fn json_text(value: &Value) -> String {
    value
        .as_str()
        .map(str::to_owned)
        .or_else(|| value.as_i64().map(|value| value.to_string()))
        .unwrap_or_default()
}

fn parse_finalshell(bytes: &[u8], folder: Option<String>) -> Option<Candidate> {
    let value: Value =
        serde_json::from_slice(bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(bytes)).ok()?;
    if !matches!(json_text(&value["conection_type"]).as_str(), "" | "100")
        || !matches!(json_text(&value["delete_time"]).as_str(), "" | "0")
    {
        return None;
    }
    let mut entry = candidate(
        value["name"].as_str().unwrap_or(""),
        value["host"].as_str()?,
        &json_text(&value["port"]),
        value["user_name"].as_str().unwrap_or(""),
        folder,
    )?;
    entry.needs_proxy = !matches!(json_text(&value["proxy_id"]).as_str(), "" | "0" | "-1");
    entry.needs_key = json_text(&value["authentication_type"]) == "2";
    entry.note = value["description"].as_str().and_then(note);
    Some(entry)
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum ArchiveFormat {
    Xshell,
    FinalShell,
}

fn folder_name(bytes: &[u8]) -> Option<String> {
    let json: Value =
        serde_json::from_slice(bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(bytes)).ok()?;
    json["name"]
        .as_str()
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .map(str::to_owned)
}

fn read_archive_entry(
    archive: &mut zip::ZipArchive<Cursor<&[u8]>>,
    index: usize,
    remaining: &mut usize,
) -> Reply<Vec<u8>> {
    let mut entry = archive
        .by_index(index)
        .map_err(|_| "无法打开压缩包中的配置文件")?;
    let limit = FILE_LIMIT.min(*remaining);
    if entry.size() > limit as u64 {
        return Err("压缩包解压后的配置超过支持的大小".into());
    }
    let bytes = read_bytes(&mut entry, limit)?;
    *remaining -= bytes.len();
    Ok(bytes)
}

fn parse_archive(bytes: &[u8], format: ArchiveFormat) -> Reply<Import> {
    let mut archive = zip::ZipArchive::new(Cursor::new(bytes))
        .map_err(|_| "无法读取压缩包。请使用未加密的导出文件。")?;
    if archive.len() > ENTRY_LIMIT {
        return Err("压缩包内文件过多".into());
    }
    let (label, extension) = match format {
        ArchiveFormat::Xshell => ("Xshell", ".xsh"),
        ArchiveFormat::FinalShell => ("FinalShell", "_connect_config.json"),
    };
    let mut result = empty(label);
    let mut remaining = ARCHIVE_LIMIT;
    let mut folder_names = BTreeMap::new();
    let mut sessions = Vec::new();
    for index in 0..archive.len() {
        let path = archive
            .name_for_index(index)
            .and_then(Result::ok)
            .unwrap_or_default()
            .replace('\\', "/");
        let parts: Vec<_> = path.split('/').collect();
        let name = parts
            .last()
            .copied()
            .unwrap_or_default()
            .to_ascii_lowercase();
        let metadata = format == ArchiveFormat::FinalShell && name == "folder.json";
        if !metadata && !name.ends_with(extension) {
            continue;
        }
        if parts
            .iter()
            .any(|part| matches!(*part, "" | "." | "..") || part.contains(':'))
        {
            result.skipped += 1;
            continue;
        }
        if metadata {
            if let Some(label) =
                folder_name(&read_archive_entry(&mut archive, index, &mut remaining)?)
            {
                let parent = parts[..parts.len() - 1].join("/");
                folder_names.insert(parent, label);
            }
        } else {
            sessions.push((index, path));
        }
    }
    for (index, path) in sessions {
        let parts: Vec<_> = path.split('/').collect();
        let Some((name, parents)) = parts.split_last() else {
            continue;
        };
        let mut folder_path = String::new();
        let folder = group(parents.iter().map(|part| {
            if !folder_path.is_empty() {
                folder_path.push('/');
            }
            folder_path.push_str(part);
            folder_names.get(&folder_path).map_or(*part, String::as_str)
        }));
        let bytes = read_archive_entry(&mut archive, index, &mut remaining)?;
        result.add(match format {
            ArchiveFormat::Xshell => decode(&bytes)
                .ok()
                .and_then(|text| parse_xshell(&text, name, folder)),
            ArchiveFormat::FinalShell => parse_finalshell(&bytes, folder),
        });
    }
    Ok(result)
}

fn finalshell_folder(root: &Path) -> Reply<Import> {
    let mut result = empty("FinalShell");
    let mut pending = vec![(root.to_path_buf(), None::<String>, 0)];
    let (mut entries, mut remaining) = (0, ARCHIVE_LIMIT);
    while let Some((path, parent, depth)) = pending.pop() {
        for item in fs::read_dir(&path).map_err(|error| error.to_string())? {
            let item = item.map_err(|error| error.to_string())?;
            entries += 1;
            if entries > ENTRY_LIMIT {
                return Err("导出目录内文件过多".into());
            }
            let name = item.file_name();
            let name = name.to_string_lossy();
            let kind = item.file_type().map_err(|error| error.to_string())?;
            if kind.is_dir() && depth < 12 {
                let folder_file = item.path().join("folder.json");
                let label = fs::symlink_metadata(&folder_file)
                    .ok()
                    .filter(|metadata| metadata.is_file())
                    .and_then(|_| File::open(folder_file).ok())
                    .and_then(|file| read_bytes(file, FILE_LIMIT.min(remaining)).ok())
                    .and_then(|bytes| {
                        remaining -= bytes.len();
                        folder_name(&bytes)
                    });
                let label = label.as_deref().unwrap_or(&name);
                pending.push((
                    item.path(),
                    group(
                        parent
                            .iter()
                            .map(String::as_str)
                            .chain(std::iter::once(label)),
                    ),
                    depth + 1,
                ));
            } else if kind.is_file() && name.to_ascii_lowercase().ends_with("_connect_config.json")
            {
                let Some(file) = File::open(item.path()).ok() else {
                    result.skipped += 1;
                    continue;
                };
                let bytes = read_bytes(file, FILE_LIMIT.min(remaining))?;
                remaining -= bytes.len();
                result.add(parse_finalshell(&bytes, parent.clone()));
            }
        }
    }
    result.hosts.sort_by(|first, second| {
        first
            .group
            .cmp(&second.group)
            .then(first.name.cmp(&second.name))
    });
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn imports_moba_groups_and_skips_non_ssh() {
        let result = parse_moba("[Bookmarks_1]\n台北=#109#0%example.test%2222%deploy\n网页=#109#7%other.test%80%\nSubRep=生产\\数据库");
        assert_eq!(result.skipped, 1);
        assert_eq!(result.hosts[0].group.as_deref(), Some("生产 / 数据库"));
        assert_eq!(result.hosts[0].port, Some(2222));
    }

    #[test]
    fn reads_utf16_xshell_zip_and_keeps_duplicate_names() {
        use std::io::Write;
        use zip::write::SimpleFileOptions;

        let mut data = zip::ZipWriter::new(Cursor::new(Vec::new()));
        let text = "[CONNECTION]\r\nProtocol=SSH\r\nHost=example.test\r\nPort=22\r\n[CONNECTION:AUTHENTICATION]\r\nUserName=deploy\r\nMethod=1";
        let bytes: Vec<_> = [0xff, 0xfe]
            .into_iter()
            .chain(text.encode_utf16().flat_map(u16::to_le_bytes))
            .collect();
        for name in ["Production/Node.xsh", "Staging/Node.xsh"] {
            data.start_file(
                name,
                SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated),
            )
            .unwrap();
            data.write_all(&bytes).unwrap();
        }
        let result =
            parse_archive(&data.finish().unwrap().into_inner(), ArchiveFormat::Xshell).unwrap();
        assert_eq!(result.hosts.len(), 2);
        assert_eq!(result.hosts[0].name, "Node");
        assert_eq!(result.hosts[1].group.as_deref(), Some("Staging"));
        assert!(result.hosts[1].needs_key);
    }

    #[test]
    fn imports_finalshell_export_folder_metadata() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join("db");
        fs::create_dir(&folder).unwrap();
        fs::write(folder.join("folder.json"), br#"{"name":"Production"}"#).unwrap();
        fs::write(folder.join("01_connect_config.json"), br#"{"name":"Database","host":"db.test","port":"2201","user_name":"deploy","conection_type":100,"proxy_id":"23","description":"primary"}"#).unwrap();
        let result = inspect(dir.path()).unwrap();
        assert_eq!(result.hosts[0].group.as_deref(), Some("Production"));
        assert_eq!(result.hosts[0].note.as_deref(), Some("primary"));
        assert!(result.hosts[0].needs_proxy);
    }
}
