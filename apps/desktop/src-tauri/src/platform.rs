use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

/// 便携模式：WebView2 的用户数据目录放在 exe 同级的 mdleaf-data。
/// 安装到 Program Files 等只读位置时创建失败，返回 None 让 Tauri 用系统默认目录。
#[cfg(any(target_os = "windows", target_os = "linux"))]
pub(crate) fn portable_data_dir() -> Option<PathBuf> {
    let dir = std::env::current_exe().ok()?.parent()?.join("mdleaf-data");
    fs::create_dir_all(&dir).ok()?;
    // 目录存在不代表可写，实际写一个探针文件确认
    let probe = dir.join(".write-probe");
    fs::write(&probe, b"").ok()?;
    let _ = fs::remove_file(&probe);
    Some(dir)
}

/// 首次迁移：把旧版留在 %LOCALAPPDATA% 的 WebView2 配置复制到便携目录，
/// 保留主题、草稿与最近文件。缓存目录不迁移，否则首启可能复制几百 MB。
#[cfg(any(target_os = "windows", target_os = "linux"))]
pub(crate) fn migrate_legacy_profile(app: &AppHandle, target: &Path) {
    let marker = target.join(".migrated");
    if marker.exists() {
        return;
    }
    let Ok(legacy) = app.path().app_local_data_dir() else {
        return;
    };
    if legacy.as_path() != target && legacy.join("EBWebView").is_dir() {
        // 先清掉上次可能中断的半成品，保证复制结果完整
        if target.join("EBWebView").exists() {
            let _ = fs::remove_dir_all(target.join("EBWebView"));
        }
        if copy_dir(&legacy, target).is_err() {
            return;
        }
    }
    let _ = fs::write(marker, b"portable");
}

#[cfg(any(target_os = "windows", target_os = "linux"))]
pub(crate) fn is_cache_dir(name: &str) -> bool {
    matches!(
        name,
        "Cache" | "Code Cache" | "GPUCache" | "DawnCache" | "ShaderCache" | "GrShaderCache"
    ) || name.eq_ignore_ascii_case("CacheStorage")
}

/// 迁移 WebView 配置时不能复制到便携目录的运行态文件：
/// 文件访问授权清单的权威位置始终是系统应用数据目录，
/// 复制过去会造成“便携目录包含授权数据”的隐私误解。
#[cfg(any(target_os = "windows", target_os = "linux"))]
pub(crate) fn is_excluded_from_profile_migration(name: &str) -> bool {
    name.eq_ignore_ascii_case("authorized-folders.txt")
}

#[cfg(any(target_os = "windows", target_os = "linux"))]
pub(crate) fn copy_dir(from: &Path, to: &Path) -> std::io::Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let file_type = entry.file_type()?;
        let name = entry.file_name();
        if file_type.is_dir() && is_cache_dir(&name.to_string_lossy()) {
            continue;
        }
        if file_type.is_file() && is_excluded_from_profile_migration(&name.to_string_lossy()) {
            continue;
        }
        let dest = to.join(&name);
        if file_type.is_dir() {
            copy_dir(&entry.path(), &dest)?;
        } else if file_type.is_file() {
            fs::copy(entry.path(), &dest)?;
        }
    }
    Ok(())
}
