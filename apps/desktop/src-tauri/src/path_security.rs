use crate::file_io::ensure_extension;
use crate::grants::*;
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

/// 拒绝 UNC（`\\server\share`、`//server/share`）、设备命名空间（`\\.\`）与
/// `\\?\UNC\` 等远端/设备路径。它们在 Windows 上即使只做 canonicalize/metadata
/// 也可能触发向远端主机的出站 SMB 请求（NTLM 泄露 / 内网探测），因此必须在
/// 任何文件系统调用之前、授权判定之前拦下。本机逐字路径 `\\?\C:\...` 仍放行。
pub(crate) fn is_remote_or_device_path(path: &Path) -> bool {
    let text = path.to_string_lossy().replace('/', "\\");
    let lower = text.to_ascii_lowercase();
    if lower.starts_with("\\\\?\\unc\\") || lower.starts_with("\\\\.\\") {
        return true;
    }
    if let Some(rest) = text.strip_prefix("\\\\?\\") {
        let bytes = rest.as_bytes();
        return !(bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':');
    }
    lower.starts_with("\\\\")
}

/// 读取文件：先拦远端/设备路径，再解析链接、**在读取元数据之前**做授权判定，
/// 最后才检查文件类型与大小。
pub(crate) fn ensure_readable_file(
    path: &Path,
    max_bytes: u64,
    grants: &Grants,
) -> Result<PathBuf, String> {
    if is_remote_or_device_path(path) {
        return Err(format!("{}: 不支持网络或设备路径", path.display()));
    }
    // canonicalize 会解析符号链接，避免用 .md 链接指向任意文件
    let target = path
        .canonicalize()
        .map_err(|error| format!("{}: {error}", path.display()))?;
    grants.ensure_readable(&target)?;
    let metadata =
        fs::metadata(&target).map_err(|error| format!("{}: {error}", target.display()))?;
    if !metadata.is_file() {
        return Err(format!("{}: 不是文件", target.display()));
    }
    if metadata.len() > max_bytes {
        return Err(format!(
            "{}: 文件过大（上限 {} MB）",
            target.display(),
            max_bytes / 1024 / 1024
        ));
    }
    Ok(target)
}

/// 写文件前的顺序：**扩展名 → 授权判定 → 建目录 → 按 canonical 复核**。
///
/// 早先的实现先 `fs::create_dir_all(parent)` 再判授权（S3 审查 B4），
/// 于是任何一个未授权的 `write_text` 调用都能凭空创建任意目录树，判定失败也留下副作用。
/// 现在建目录之前先按「最近一层真实存在的祖先 + 剩余相对段」判定，
/// 建完之后再按 canonical 结果复核一次，挡住中途被符号链接换树的写法。
/// 相对路径先按当前工作目录展开：授权判定必须基于文件的真实位置。
pub(crate) fn prepare_write(
    path: &str,
    allowed: &[&str],
    grants: &Grants,
) -> Result<PathBuf, String> {
    let raw = PathBuf::from(path);
    let target = if raw.is_absolute() {
        raw
    } else {
        std::env::current_dir()
            .map_err(|error| error.to_string())?
            .join(raw)
    };
    ensure_extension(&target, allowed)?;
    if is_remote_or_device_path(&target) {
        return Err(format!("{}: 不支持网络或设备路径", target.display()));
    }
    let name = target
        .file_name()
        .ok_or_else(|| format!("{}: 没有文件名", target.display()))?;
    let anchor = existing_ancestor_dir(&target, GRANT_ANCESTOR_LIMIT + 1)
        .ok_or_else(|| format!("{}: 找不到已存在的父目录", target.display()))?;
    let tail = target
        .strip_prefix(&anchor)
        .unwrap_or_else(|_| Path::new(name));
    let canonical_anchor = anchor
        .canonicalize()
        .map_err(|error| format!("{}: {error}", anchor.display()))?;
    let derived = canonical_anchor.join(tail);
    grants.ensure_allowed(&derived)?;
    let Some(parent) = derived.parent() else {
        return Err(format!("{}: 无法解析父目录", derived.display()));
    };
    fs::create_dir_all(parent).map_err(|error| format!("{parent:?}: {error}"))?;
    let canonical_parent = parent
        .canonicalize()
        .map_err(|error| format!("{}: {error}", parent.display()))?;
    let resolved = canonical_parent.join(name);
    // 最后一段可能已存在且是指向授权目录之外的符号链接/联接点：必须先解析再复核，
    // 否则 fs::write / fs::rename 会跟随链接写到授权范围之外。
    match fs::symlink_metadata(&resolved) {
        Ok(meta) if meta.file_type().is_symlink() => {
            let canonical = resolved
                .canonicalize()
                .map_err(|error| format!("{}: 无效的符号链接（{error}）", resolved.display()))?;
            if !canonical.is_file() {
                return Err(format!("{}: 符号链接目标不是文件", resolved.display()));
            }
            ensure_extension(&canonical, allowed)?;
            grants.ensure_allowed(&canonical)?;
            Ok(canonical)
        }
        Ok(_) => {
            let canonical = resolved
                .canonicalize()
                .map_err(|error| format!("{}: {error}", resolved.display()))?;
            if !canonical.is_file() {
                return Err(format!("{}: 不是文件", canonical.display()));
            }
            ensure_extension(&canonical, allowed)?;
            grants.ensure_allowed(&canonical)?;
            Ok(canonical)
        }
        // 悬空符号链接：exists() 为 false，但 symlink_metadata 仍能看见；不能写到链接目标
        Err(error) if error.kind() == ErrorKind::NotFound => {
            if fs::symlink_metadata(&resolved).is_ok() {
                return Err(format!("{}: 指向不存在目标的符号链接", resolved.display()));
            }
            grants.ensure_allowed(&resolved)?;
            Ok(resolved)
        }
        Err(error) => Err(format!("{}: {error}", resolved.display())),
    }
}
