use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

use crate::license_anchor;

/// 试用锚点文件位置（应用数据目录，与便携数据目录分开，复制便携版不会带走或重置它）。
pub(crate) fn license_anchor_file(app: &tauri::AppHandle) -> Option<PathBuf> {
    app.path()
        .app_local_data_dir()
        .ok()
        .map(|dir| dir.join("trial-anchor.txt"))
}

/// 读取带机器签名的试用起点（注册表 + 应用数据目录双份，取较大合法值）。
#[tauri::command]
pub(crate) fn license_anchor_read(app: tauri::AppHandle) -> Option<u64> {
    let file = license_anchor_file(&app);
    license_anchor::read_anchor(file.as_deref(), &license_anchor::machine_id())
}

/// 写入带机器签名的试用起点。
#[tauri::command]
pub(crate) fn license_anchor_write(app: tauri::AppHandle, first_run_at: u64) -> Result<(), String> {
    if first_run_at == 0 {
        return Err("无效的试用时间戳".to_string());
    }
    let file = license_anchor_file(&app);
    license_anchor::write_anchor(file.as_deref(), &license_anchor::machine_id(), first_run_at)
}

/// 本机硬件派生设备标识（SHA-256 十六进制），供授权设备绑定与跨机复制检测。
/// 读不到稳定机器标识时返回 None，前端回退到随机 UUID（不启用跨机绑定）。
#[tauri::command]
pub(crate) fn device_fingerprint() -> Option<String> {
    license_anchor::hardware_machine_id()
        .map(|machine| license_anchor::device_fingerprint(&machine))
}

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
/// 授权清单与试用锚点的权威位置始终是系统应用数据目录（见 PRIVACY.md），
/// 复制过去会造成“便携目录包含授权/试用数据”的隐私误解。
#[cfg(any(target_os = "windows", target_os = "linux"))]
pub(crate) fn is_excluded_from_profile_migration(name: &str) -> bool {
    name.eq_ignore_ascii_case("authorized-folders.txt")
        || name.eq_ignore_ascii_case("trial-anchor.txt")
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
