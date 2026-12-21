// Return only outer keywords. Preserve the original SQL for the driver.
pub(super) fn words(sql: &str, pg: bool, escape: bool) -> Result<Vec<String>, String> {
    scan_words(sql, pg, escape, true)
}

// Read guards need to see write keywords inside CTE bodies as well as at the
// outer level. Quoted strings and comments are still ignored by the scanner.
pub(super) fn all_words(sql: &str, pg: bool, escape: bool) -> Result<Vec<String>, String> {
    scan_words(sql, pg, escape, false)
}

fn scan_words(sql: &str, pg: bool, escape: bool, outer_only: bool) -> Result<Vec<String>, String> {
    let b = sql.as_bytes();
    if b.contains(&0) {
        return Err("SQL 含空字符".into());
    }
    let mut out = vec![];
    let mut depth = 0usize;
    let mut i = 0;
    while i < b.len() {
        let c = b[i];
        let rest = &b[i..];
        if c == b';' {
            return Err("仅允许单条语句".into());
        }
        if (rest.starts_with(b"--") && (pg || rest.get(2).is_none_or(|x| x.is_ascii_whitespace())))
            || (!pg && c == b'#')
        {
            while i < b.len() && b[i] != b'\n' {
                i += 1
            }
        } else if rest.starts_with(b"/*") {
            if !pg && (rest.starts_with(b"/*!") || rest.starts_with(b"/*M!")) {
                return Err("不支持可执行注释".into());
            }
            i += 2;
            let mut level = 1;
            while level > 0 {
                if i >= b.len() {
                    return Err("注释未闭合".into());
                }
                if b[i..].starts_with(b"*/") {
                    level -= 1;
                    i += 2
                } else if pg && b[i..].starts_with(b"/*") {
                    level += 1;
                    i += 2
                } else {
                    i += 1
                }
            }
        } else if c == 39 || c == 34 || (!pg && c == 96) {
            let backslash = (!pg && escape && c != 96)
                || (pg && c == 39 && i > 0 && b[i - 1].eq_ignore_ascii_case(&b'e'));
            i += 1;
            loop {
                if i >= b.len() {
                    return Err("引号未闭合".into());
                }
                if backslash && b[i] == 92 {
                    i += 2;
                    continue;
                }
                if b[i] == c {
                    i += 1;
                    if b.get(i) != Some(&c) {
                        break;
                    }
                }
                i += 1;
            }
        } else if pg && c == b'$' {
            let mut j = i + 1;
            while j < b.len() && (b[j].is_ascii_alphanumeric() || b[j] == b'_') {
                j += 1
            }
            if b.get(j) == Some(&b'$') && !b[i + 1].is_ascii_digit() {
                let tag = &sql[i..=j];
                i = j + 1;
                i += sql[i..].find(tag).ok_or("美元引号未闭合")? + tag.len();
            } else {
                i += 1
            }
        } else if c.is_ascii_alphabetic() || c == b'_' {
            let start = i;
            i += 1;
            while i < b.len() && (b[i].is_ascii_alphanumeric() || matches!(b[i], b'_' | b'$')) {
                i += 1
            }
            if !outer_only || depth == 0 {
                out.push(sql[start..i].to_ascii_lowercase())
            }
        } else {
            if c == 40 {
                depth += 1
            } else if c == 41 {
                depth = depth.saturating_sub(1)
            }
            i += 1
        }
    }
    Ok(out)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn quotes_and_delimiters() {
        assert!(words(r"INSERT INTO t VALUES ('it\'s; ok')", false, true).is_ok());
        assert!(words("SELECT $q$1;2$q$", true, false).is_ok());
        assert!(words("SELECT $$;$$; DROP TABLE t", true, false).is_err());
        assert!(words("SELECT 1 /*! ; */", false, true).is_err());
        assert_eq!(
            words("SELECT 'over limit' /* offset */ FOR UPDATE", true, false).unwrap(),
            ["select", "for", "update"]
        );
    }
}
