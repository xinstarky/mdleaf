//! 原子写文件：先写同目录临时文件，再改名替换目标，避免崩溃/断电留下半截文件。

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

static TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);

/// 在 `path` 同目录生成一个唯一的临时文件名（`.` 开头，降低用户误认概率）。
pub(crate) fn unique_sibling(path: &Path, marker: &str, suffix: &str) -> PathBuf {
    let name = path
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_else(|| "file".to_string());
    let counter = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    let parent = path.parent().unwrap_or_else(|| Path::new("."));
    parent.join(format!(
        ".{name}.{marker}-{}-{counter}{suffix}",
        std::process::id()
    ))
}

/// 原子写入：写入并同步临时文件后改名覆盖 `path`；失败时只清理临时文件，原文件保持不变。
///
/// Windows 下 `fs::rename` 使用 `MoveFileExW(REPLACE_EXISTING)`，可覆盖已存在的目标。
pub(crate) fn atomic_write(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let temp = unique_sibling(path, "tmp", "");
    // Unix 下临时文件按默认 umask 创建，覆盖已有文件前要恢复它的权限位
    #[cfg(unix)]
    let existing_permissions = fs::metadata(path).ok().map(|meta| meta.permissions());
    let result = (|| -> std::io::Result<()> {
        let mut file = fs::File::create(&temp)?;
        file.write_all(bytes)?;
        #[cfg(unix)]
        if let Some(permissions) = existing_permissions {
            file.set_permissions(permissions)?;
        }
        file.sync_all()?;
        drop(file);
        fs::rename(&temp, path)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir(tag: &str) -> PathBuf {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "mdleaf-atomic-{tag}-{}-{unique}",
            std::process::id()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn atomic_write_creates_and_overwrites_without_leaving_temp_files() {
        let dir = temp_dir("write");
        let target = dir.join("note.md");
        atomic_write(&target, b"first").unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"first");
        atomic_write(&target, b"second").unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"second");
        let entries: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        assert_eq!(entries.len(), 1, "不应残留临时文件: {entries:?}");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn atomic_write_failure_keeps_existing_target() {
        let dir = temp_dir("fail");
        let target = dir.join("note.md");
        fs::write(&target, b"original").unwrap();
        // 目标位置换成目录：改名必然失败，且原内容所在文件不应被提前截断
        let blocker = dir.join("blocked");
        fs::create_dir_all(&blocker).unwrap();
        assert!(atomic_write(&blocker, b"new").is_err());
        let entries: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        assert_eq!(entries.len(), 2, "失败后应清理临时文件: {entries:?}");
        assert_eq!(fs::read(&target).unwrap(), b"original");
        let _ = fs::remove_dir_all(&dir);
    }
}
