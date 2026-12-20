use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use crate::atomic_file;
use crate::constants::PDF_EXTENSIONS;
use crate::grants::Grants;
use crate::path_security::prepare_write;
use crate::temp::create_unique_temp_file;

/// 无头浏览器候选路径：依次检查 Edge 与 Chrome 的常见安装位置。
pub(crate) fn headless_browser_candidates() -> Vec<PathBuf> {
    let mut candidates = Vec::new();
    for variable in ["PROGRAMFILES(X86)", "PROGRAMFILES", "LOCALAPPDATA"] {
        let Some(base) = std::env::var_os(variable) else {
            continue;
        };
        let base = PathBuf::from(base);
        candidates.push(
            base.join("Microsoft")
                .join("Edge")
                .join("Application")
                .join("msedge.exe"),
        );
        candidates.push(
            base.join("Google")
                .join("Chrome")
                .join("Application")
                .join("chrome.exe"),
        );
    }
    candidates
}

pub(crate) fn find_headless_browser() -> Option<PathBuf> {
    headless_browser_candidates()
        .into_iter()
        .find(|path| path.is_file())
}

/// 把本地路径转成 file URL，对空格、`#`、`?`、`%` 与非 ASCII 做百分号编码。
pub(crate) fn file_url(path: &Path) -> String {
    let raw = path.to_string_lossy().replace('\\', "/");
    let mut encoded = String::new();
    for byte in raw.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' | b'/' | b':' => {
                encoded.push(byte as char)
            }
            _ => encoded.push_str(&format!("%{byte:02X}")),
        }
    }
    if raw.starts_with('/') {
        format!("file://{encoded}")
    } else {
        format!("file:///{encoded}")
    }
}

/// 用本机 Edge / Chrome 无头模式把 HTML 字符串打印成 PDF。
#[tauri::command]
pub(crate) fn html_to_pdf(
    html: String,
    pdf_path: String,
    grants: tauri::State<'_, Grants>,
) -> Result<(), String> {
    let pdf = prepare_write(&pdf_path, &PDF_EXTENSIONS, &grants)?;
    let Some(browser) = find_headless_browser() else {
        return Err("未找到可用的 Edge 或 Chrome 浏览器，无法生成 PDF".to_string());
    };
    let (temp_html, mut temp_file) = create_unique_temp_file("mdleaf-pdf", ".html")
        .map_err(|error| format!("无头浏览器生成 PDF 失败: {error}"))?;
    temp_file
        .write_all(html.as_bytes())
        .map_err(|error| format!("无头浏览器生成 PDF 失败: {error}"))?;
    drop(temp_file);
    let url = file_url(&temp_html);
    // 先输出到同目录临时文件，成功后再原子替换目标：
    // 失败时只清理临时文件，绝不删除用户已有的同名 PDF（S 审查发现）。
    let partial = atomic_file::unique_sibling(&pdf, "partial", ".pdf");
    let status = Command::new(&browser)
        .arg("--headless=new")
        .arg("--disable-gpu")
        .arg("--no-pdf-header-footer")
        .arg("--print-to-pdf")
        .arg(&partial)
        .arg(&url)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
    let succeeded = matches!(status, Ok(result) if result.success())
        && partial
            .metadata()
            .map(|meta| meta.len() > 0)
            .unwrap_or(false);
    let _ = fs::remove_file(&temp_html);
    if !succeeded {
        let _ = fs::remove_file(&partial);
        return Err("无头浏览器生成 PDF 失败".to_string());
    }
    if let Err(error) = fs::rename(&partial, &pdf) {
        let _ = fs::remove_file(&partial);
        return Err(format!("保存 PDF 失败：{error}"));
    }
    Ok(())
}
