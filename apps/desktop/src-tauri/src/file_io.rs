use std::fs;
use std::path::{Path, PathBuf};
use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;

use crate::atomic_file;
use crate::constants::*;
use crate::grants::Grants;
use crate::path_security::{ensure_readable_file, is_remote_or_device_path, prepare_write};

/// 另存为时用户可能不写扩展名（Linux 的原生对话框不会自动补），按过滤器首项补齐，
/// 这样 `write_text` 就能一律要求合法扩展名。
pub(crate) fn complete_extension(path: PathBuf, fallback: &str) -> PathBuf {
    if path.extension().is_some() {
        return path;
    }
    let mut completed = path;
    completed.set_extension(fallback);
    completed
}

/// 保存对话框的过滤器由 Rust 固定，前端只能选 kind，不能自定义扩展名
pub(crate) fn save_filter(kind: &str) -> Result<(&'static str, &'static [&'static str]), String> {
    match kind {
        "markdown" => Ok(("Markdown", &MARKDOWN_EXTENSIONS)),
        "html" => Ok(("HTML", &HTML_EXTENSIONS)),
        "docx" => Ok(("Word", &["docx"])),
        "epub" => Ok(("EPUB", &["epub"])),
        "pdf" => Ok(("PDF", &["pdf"])),
        other => Err(format!("未知的保存类型: {other}")),
    }
}

pub(crate) fn extension_of(path: &Path) -> String {
    path.extension()
        .and_then(|extension| extension.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase()
}

pub(crate) fn ensure_extension(path: &Path, allowed: &[&str]) -> Result<(), String> {
    let extension = extension_of(path);
    if allowed.contains(&extension.as_str()) {
        Ok(())
    } else {
        Err(format!(
            "不允许的文件类型: {}",
            if extension.is_empty() {
                "(无扩展名)"
            } else {
                extension.as_str()
            }
        ))
    }
}

pub(crate) fn is_workspace_markdown(path: &Path) -> bool {
    let extension = extension_of(path);
    !extension.is_empty() && MARKDOWN_EXTENSIONS.contains(&extension.as_str())
}

/// 由 Rust 弹原生打开对话框，并把选中文件所在目录登记为授权目录。
///
/// 前端不再直接调 `plugin:dialog|open`：授权只能来自"用户在系统对话框里真的选过"，
/// 因此不能存在任何让页面脚本自行扩表的命令。对话框本身由操作系统绘制，
/// 脚本能触发的只是"再弹一次框"，拿不到用户没选过的路径。
#[tauri::command]
pub(crate) async fn pick_open_path(
    app: AppHandle,
    grants: tauri::State<'_, Grants>,
) -> Result<Option<String>, String> {
    let picked = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .add_filter("Markdown", &MARKDOWN_EXTENSIONS)
            .blocking_pick_file()
    })
    .await
    .map_err(|error| error.to_string())?;
    let Some(picked) = picked else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(|error| error.to_string())?;
    grants.grant_path(&path);
    Ok(Some(path.to_string_lossy().into_owned()))
}

/// 由 Rust 弹原生保存对话框并授权目标目录；用户没写扩展名时按过滤器补齐，
/// 这样 `write_text` 就能一律要求合法扩展名（不再放行无扩展名路径）。
#[tauri::command]
pub(crate) async fn pick_save_path(
    app: AppHandle,
    grants: tauri::State<'_, Grants>,
    kind: String,
    default_name: String,
) -> Result<Option<String>, String> {
    let (label, extensions) = save_filter(&kind)?;
    let fallback =
        extensions
            .first()
            .copied()
            .unwrap_or(if label == "HTML" { "html" } else { "md" });
    let picked = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .add_filter(label, extensions)
            .set_file_name(&default_name)
            .blocking_save_file()
    })
    .await
    .map_err(|error| error.to_string())?;
    let Some(picked) = picked else {
        return Ok(None);
    };
    let path = complete_extension(
        picked.into_path().map_err(|error| error.to_string())?,
        fallback,
    );
    grants.grant_path(&path);
    Ok(Some(path.to_string_lossy().into_owned()))
}

/// 读文本文件。前端拿到的是 UTF-8 字符串，编辑器直接载入。
/// 读允许落在读写目录、只读目录或精确文件授权内（见 `Grants`）。
#[tauri::command]
pub(crate) fn read_text(path: String, grants: tauri::State<'_, Grants>) -> Result<String, String> {
    let path = PathBuf::from(&path);
    ensure_extension(&path, &TEXT_EXTENSIONS)?;
    let target = ensure_readable_file(&path, MAX_TEXT_BYTES, &grants)?;
    ensure_extension(&target, &TEXT_EXTENSIONS)?;
    fs::read_to_string(&target).map_err(|error| format!("{}: {error}", target.display()))
}

/// 读二进制文件（图片预览时按需读取字节，转成 Blob URL）。
#[tauri::command]
pub(crate) fn read_binary(
    path: String,
    grants: tauri::State<'_, Grants>,
) -> Result<Vec<u8>, String> {
    let path = PathBuf::from(&path);
    ensure_extension(&path, &BINARY_EXTENSIONS)?;
    let target = ensure_readable_file(&path, MAX_BINARY_BYTES, &grants)?;
    ensure_extension(&target, &BINARY_EXTENSIONS)?;
    fs::read(&target).map_err(|error| format!("{}: {error}", target.display()))
}

/// 写文本文件（Markdown 与导出 HTML）。必须带白名单扩展名，且落在授权目录内。
#[tauri::command]
pub(crate) fn write_text(
    path: String,
    contents: String,
    grants: tauri::State<'_, Grants>,
) -> Result<(), String> {
    if contents.len() as u64 > MAX_TEXT_BYTES {
        return Err("文本超过 32 MB 上限".to_string());
    }
    let target = prepare_write(&path, &TEXT_EXTENSIONS, &grants)?;
    atomic_file::atomic_write(&target, contents.as_bytes())
        .map_err(|error| format!("{}: {error}", target.display()))
}

/// 写二进制文件（粘贴图片时保存到文档旁的 assets 目录）。
#[tauri::command]
pub(crate) fn write_binary(
    path: String,
    bytes: Vec<u8>,
    grants: tauri::State<'_, Grants>,
) -> Result<(), String> {
    if bytes.len() as u64 > MAX_BINARY_BYTES {
        return Err("图片超过 20 MB 上限".to_string());
    }
    let target = prepare_write(&path, &BINARY_EXTENSIONS, &grants)?;
    atomic_file::atomic_write(&target, &bytes)
        .map_err(|error| format!("{}: {error}", target.display()))
}

/// 写导出的 DOCX / EPUB 二进制文档。
#[tauri::command]
pub(crate) fn write_document_binary(
    path: String,
    bytes: Vec<u8>,
    grants: tauri::State<'_, Grants>,
) -> Result<(), String> {
    if bytes.len() as u64 > 100 * 1024 * 1024 {
        return Err("导出文件超过 100 MB 上限".to_string());
    }
    let target = prepare_write(&path, &DOCUMENT_EXTENSIONS, &grants)?;
    atomic_file::atomic_write(&target, &bytes)
        .map_err(|error| format!("{}: {error}", target.display()))
}

/// 判断二进制文件是否存在且位于可读授权范围内（用于图片资产重名检测）。
#[tauri::command]
pub(crate) fn binary_exists(
    path: String,
    grants: tauri::State<'_, Grants>,
) -> Result<bool, String> {
    let path = PathBuf::from(&path);
    ensure_extension(&path, &BINARY_EXTENSIONS)?;
    if is_remote_or_device_path(&path) {
        return Err(format!("{}: 不支持网络或设备路径", path.display()));
    }
    let Ok(target) = path.canonicalize() else {
        return Ok(false);
    };
    if !target.is_file() {
        return Ok(false);
    }
    Ok(grants.allows_read(&target))
}

/// 重命名图片资产：源与目标扩展名都必须在图片白名单内，源必须在可写授权目录内，目标不得已存在。
#[tauri::command]
pub(crate) fn rename_binary(
    from: String,
    to: String,
    grants: tauri::State<'_, Grants>,
) -> Result<(), String> {
    let source_raw = PathBuf::from(&from);
    ensure_extension(&source_raw, &BINARY_EXTENSIONS)?;
    if is_remote_or_device_path(&source_raw) {
        return Err(format!("{}: 不支持网络或设备路径", source_raw.display()));
    }
    let source = source_raw
        .canonicalize()
        .map_err(|error| format!("{}: {error}", source_raw.display()))?;
    if !source.is_file() {
        return Err(format!("{}: 不是文件", source.display()));
    }
    grants.ensure_allowed(&source)?;
    let target = prepare_write(&to, &BINARY_EXTENSIONS, &grants)?;
    if target == source {
        return Ok(());
    }
    if target.exists() {
        return Err("目标文件已存在".to_string());
    }
    fs::rename(&source, &target).map_err(|error| format!("{}: {error}", source.display()))
}
