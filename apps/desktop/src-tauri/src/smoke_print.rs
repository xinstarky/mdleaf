//! 原生 WebView2 打印到 PDF 的自动化测试入口。

use std::fs;
use std::path::PathBuf;

use tauri::Manager;

use crate::shell::SmokeMode;

#[derive(Debug, Clone)]
pub(crate) struct SmokePrintSpec {
    pub(crate) pdf: PathBuf,
    pub(crate) marker: PathBuf,
}

#[tauri::command]
pub(crate) fn smoke_print_target(mode: tauri::State<'_, SmokeMode>) -> Option<String> {
    mode.print
        .as_ref()
        .map(|spec| spec.pdf.to_string_lossy().into_owned())
}

#[tauri::command]
pub(crate) fn smoke_print_finished(app: tauri::AppHandle, success: bool, error: Option<String>) {
    let Some(mode) = app.try_state::<SmokeMode>() else {
        return;
    };
    let Some(spec) = mode.print.as_ref() else {
        return;
    };
    let body = if success {
        "pass\n".to_string()
    } else {
        format!(
            "fail: {}\n",
            error.unwrap_or_else(|| "未知打印错误".to_string())
        )
    };
    let _ = fs::write(&spec.marker, body.as_bytes());
    app.exit(if success { 0 } else { 1 });
}
