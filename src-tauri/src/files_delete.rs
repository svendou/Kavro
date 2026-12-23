use crate::{files, ssh};

const MAX_FAST_ITEMS: usize = 64;
const MAX_FAST_CMD_LEN: usize = 16 * 1024;

pub fn shell_quote(value: &str) -> String {
    let mut out = String::with_capacity(value.len() + 2);
    out.push('\'');
    for ch in value.chars() {
        if ch == '\'' {
            out.push_str("'\\''");
        } else {
            out.push(ch);
        }
    }
    out.push('\'');
    out
}

pub fn join_safe_remote_path(directory: &str, name: &str) -> Option<String> {
    if directory.is_empty() || name.is_empty() || directory.contains('\0') || name.contains('\0') {
        return None;
    }
    if matches!(name, "." | "..") || name.contains('/') {
        return None;
    }
    let trimmed_dir = directory.trim_end_matches('/');
    let full = if trimmed_dir.is_empty() {
        format!("/{name}")
    } else {
        format!("{trimmed_dir}/{name}")
    };
    if full == "/" || full.is_empty() {
        return None;
    }
    Some(full)
}

pub fn build_rm_rf_command(directory: &str, names: &[&str]) -> Option<String> {
    if names.is_empty() || names.len() > MAX_FAST_ITEMS {
        return None;
    }
    let mut cmd = String::from("rm -rf --");
    for name in names {
        let path = join_safe_remote_path(directory, name)?;
        cmd.push(' ');
        cmd.push_str(&shell_quote(&path));
        if cmd.len() > MAX_FAST_CMD_LEN {
            return None;
        }
    }
    Some(cmd)
}

pub async fn try_fast_remote_delete(
    remote: &ssh::Remote,
    directory: &str,
    items: &[files::DeleteItem],
) -> Option<Vec<Option<String>>> {
    if !items.iter().any(|item| item.is_recursive()) && items.len() < 2 {
        return None;
    }
    let names: Vec<&str> = items.iter().map(|item| item.name()).collect();
    let cmd = build_rm_rf_command(directory, &names)?;
    remote.exec(&cmd).await.ok()?;
    Some(vec![None; items.len()])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quotes_special_chars_and_leading_dashes_safely() {
        assert_eq!(shell_quote("/opt/a'b/c d"), "'/opt/a'\\''b/c d'");
        let cmd = build_rm_rf_command("/opt/app", &["-rf", "node_modules"]).unwrap();
        assert_eq!(cmd, "rm -rf -- '/opt/app/-rf' '/opt/app/node_modules'");
    }

    #[test]
    fn rejects_invalid_or_root_paths() {
        assert!(join_safe_remote_path("/opt", "").is_none());
        assert!(join_safe_remote_path("/opt", ".").is_none());
        assert!(join_safe_remote_path("/opt", "..").is_none());
        assert!(join_safe_remote_path("/opt", "a/b").is_none());
        assert!(join_safe_remote_path("", "foo").is_none());
    }

    #[test]
    fn joins_root_directory_child_cleanly() {
        assert_eq!(
            join_safe_remote_path("/", "tmp_dir").as_deref(),
            Some("/tmp_dir")
        );
    }
}
