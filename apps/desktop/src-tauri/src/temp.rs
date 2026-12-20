use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

pub(crate) static TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);

/// 可预测的临时路径会被预先埋下的符号链接劫持：每次都带纳秒时间戳与进程内计数器，
/// 并用 `create_new` / `create_dir` 原子占位（已存在即换名重试，绝不跟随链接）。
pub(crate) fn unique_temp_name(prefix: &str, suffix: &str) -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or(0);
    let counter = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    std::env::temp_dir().join(format!(
        "{prefix}-{}-{nanos:x}-{counter:x}{suffix}",
        std::process::id()
    ))
}

pub(crate) fn create_private_temp_file(path: &Path) -> std::io::Result<fs::File> {
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    // 临时 PDF 的 HTML 可能包含未公开文档内容，Unix 下只让当前用户读写
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(path)
}

pub(crate) fn create_private_temp_dir(path: &Path) -> std::io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        let mut builder = fs::DirBuilder::new();
        builder.mode(0o700);
        return builder.create(path);
    }
    #[cfg(not(unix))]
    {
        fs::create_dir(path)
    }
}

pub(crate) fn create_unique_temp_file(
    prefix: &str,
    suffix: &str,
) -> Result<(PathBuf, fs::File), String> {
    for _ in 0..32 {
        let path = unique_temp_name(prefix, suffix);
        match create_private_temp_file(&path) {
            Ok(file) => return Ok((path, file)),
            Err(error) if error.kind() == ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(error.to_string()),
        }
    }
    Err("无法创建临时文件".to_string())
}
