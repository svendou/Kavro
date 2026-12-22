use std::path::{Path, PathBuf};
use tokio_util::sync::CancellationToken;

const MAX_SCAN_DEPTH: usize = 64;

/// Fast local directory pre-scan to compute total regular file count and total bytes
/// before starting a directory upload, so the UI can show real progress and remaining counts.
pub async fn scan_local_directory(root: &Path, cancel: &CancellationToken) -> (usize, u64) {
    let mut stack: Vec<(PathBuf, usize)> = vec![(root.to_path_buf(), 0)];
    let mut total_files: usize = 0;
    let mut total_bytes: u64 = 0;

    while let Some((dir, depth)) = stack.pop() {
        if cancel.is_cancelled() || depth > MAX_SCAN_DEPTH {
            break;
        }
        let Ok(mut entries) = tokio::fs::read_dir(&dir).await else {
            continue;
        };
        while let Ok(Some(entry)) = entries.next_entry().await {
            if cancel.is_cancelled() {
                break;
            }
            let Ok(meta) = tokio::fs::symlink_metadata(entry.path()).await else {
                continue;
            };
            if meta.file_type().is_symlink() {
                continue;
            }
            if meta.is_dir() {
                if depth < MAX_SCAN_DEPTH {
                    stack.push((entry.path(), depth + 1));
                }
            } else if meta.is_file() {
                total_files += 1;
                total_bytes = total_bytes.saturating_add(meta.len());
            }
        }
    }
    (total_files, total_bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn scans_nested_files_and_bytes() {
        let base = std::env::temp_dir().join(format!("kavro_scan_test_{}", std::process::id()));
        let nested = base.join("sub");
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&nested).unwrap();
        std::fs::write(base.join("a.txt"), b"hello").unwrap();
        std::fs::write(nested.join("b.txt"), b"world!").unwrap();

        let cancel = CancellationToken::new();
        let (files, bytes) = scan_local_directory(&base, &cancel).await;
        let _ = std::fs::remove_dir_all(&base);

        assert_eq!(files, 2);
        assert_eq!(bytes, 11);
    }
}
