//! 应用内打印与 PDF 导出：通过 WebView2 的打印接口静默输出，
//! 不弹出系统打印对话框或 Edge 打印预览窗口。

use std::fs;
use std::sync::mpsc;
use std::time::Duration;

use serde::Serialize;

#[cfg(target_os = "windows")]
use crate::atomic_file;
#[cfg(target_os = "windows")]
use crate::constants::PDF_EXTENSIONS;
use crate::grants::Grants;
#[cfg(target_os = "windows")]
use crate::path_security::prepare_write;

#[cfg(target_os = "windows")]
const A4_WIDTH_IN: f64 = 8.2677;
#[cfg(target_os = "windows")]
const A4_HEIGHT_IN: f64 = 11.6929;
#[cfg(target_os = "windows")]
const PRINT_TIMEOUT: Duration = Duration::from_secs(180);
#[cfg(target_os = "windows")]
const PDF_TIMEOUT: Duration = Duration::from_secs(180);

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PrinterList {
    printers: Vec<String>,
    default_printer: Option<String>,
}

/// 列出本机可用打印机（Windows 上含本地与已连接打印机）。
#[tauri::command]
pub(crate) fn list_printers() -> Result<PrinterList, String> {
    #[cfg(target_os = "windows")]
    {
        windows_printers()
    }

    #[cfg(not(target_os = "windows"))]
    {
        Ok(PrinterList {
            printers: Vec::new(),
            default_printer: None,
        })
    }
}

#[cfg(target_os = "windows")]
fn windows_printers() -> Result<PrinterList, String> {
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStringExt;
    use windows_sys::Win32::Graphics::Printing::{
        EnumPrintersW, PRINTER_ENUM_CONNECTIONS, PRINTER_ENUM_LOCAL, PRINTER_INFO_4W,
    };

    let flags = PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS;
    let mut needed = 0u32;
    let mut returned = 0u32;
    // 第一次调用只取所需缓冲区大小；无打印机时可能返回 0 字节与 0 项。
    unsafe {
        EnumPrintersW(
            flags,
            std::ptr::null(),
            4,
            std::ptr::null_mut(),
            0,
            &mut needed,
            &mut returned,
        );
    }

    let mut printers: Vec<String> = Vec::new();
    if needed > 0 {
        // 用 usize 数组保证 PRINTER_INFO_4W 中指针字段的对齐。
        let words = (needed as usize).div_ceil(std::mem::size_of::<usize>());
        let mut buffer = vec![0usize; words];
        let ok = unsafe {
            EnumPrintersW(
                flags,
                std::ptr::null(),
                4,
                buffer.as_mut_ptr().cast::<u8>(),
                needed,
                &mut needed,
                &mut returned,
            )
        };
        if ok == 0 {
            return Err(format!(
                "无法列出打印机：{}",
                std::io::Error::last_os_error()
            ));
        }
        let entries = unsafe {
            std::slice::from_raw_parts(buffer.as_ptr().cast::<PRINTER_INFO_4W>(), returned as usize)
        };
        for entry in entries {
            if entry.pPrinterName.is_null() {
                continue;
            }
            let mut length = 0usize;
            unsafe {
                while *entry.pPrinterName.add(length) != 0 {
                    length += 1;
                }
                let wide = std::slice::from_raw_parts(entry.pPrinterName, length);
                let name = OsString::from_wide(wide).to_string_lossy().into_owned();
                if !name.is_empty() && !printers.contains(&name) {
                    printers.push(name);
                }
            }
        }
    }

    let default_printer = default_printer_name();
    if let Some(default) = default_printer.as_ref() {
        if let Some(index) = printers
            .iter()
            .position(|name| name.eq_ignore_ascii_case(default))
        {
            let name = printers.remove(index);
            printers.insert(0, name);
        }
    }
    let default_printer = default_printer.filter(|default| {
        printers
            .iter()
            .any(|name| name.eq_ignore_ascii_case(default))
    });
    Ok(PrinterList {
        printers,
        default_printer,
    })
}

#[cfg(target_os = "windows")]
fn default_printer_name() -> Option<String> {
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStringExt;
    use windows_sys::Win32::Graphics::Printing::GetDefaultPrinterW;

    let mut size = 0u32;
    unsafe {
        GetDefaultPrinterW(std::ptr::null_mut(), &mut size);
    }
    if size == 0 {
        return None;
    }
    let mut buffer = vec![0u16; size as usize];
    if unsafe { GetDefaultPrinterW(buffer.as_mut_ptr(), &mut size) } == 0 {
        return None;
    }
    if let Some(end) = buffer.iter().position(|&unit| unit == 0) {
        buffer.truncate(end);
    }
    let name = OsString::from_wide(&buffer).to_string_lossy().into_owned();
    (!name.is_empty()).then_some(name)
}

/// 与打印预览中的 `@page` 规则保持一致的打印设置：A4、当前方向、浅色背景。
#[cfg(target_os = "windows")]
unsafe fn create_print_settings(
    webview: &tauri::webview::PlatformWebview,
    landscape: bool,
) -> windows_core::Result<webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2PrintSettings>
{
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2Environment6, ICoreWebView2PrintSettings,
        COREWEBVIEW2_PRINT_ORIENTATION_LANDSCAPE, COREWEBVIEW2_PRINT_ORIENTATION_PORTRAIT,
    };
    use windows_core::Interface;

    let environment = webview.environment().cast::<ICoreWebView2Environment6>()?;
    let settings: ICoreWebView2PrintSettings = environment.CreatePrintSettings()?;
    settings.SetOrientation(if landscape {
        COREWEBVIEW2_PRINT_ORIENTATION_LANDSCAPE
    } else {
        COREWEBVIEW2_PRINT_ORIENTATION_PORTRAIT
    })?;
    settings.SetPageWidth(A4_WIDTH_IN)?;
    settings.SetPageHeight(A4_HEIGHT_IN)?;
    let (top, right, bottom, left) = if landscape {
        (12.0, 14.0, 14.0, 14.0)
    } else {
        (16.0, 15.0, 18.0, 15.0)
    };
    settings.SetMarginTop(top / 25.4)?;
    settings.SetMarginRight(right / 25.4)?;
    settings.SetMarginBottom(bottom / 25.4)?;
    settings.SetMarginLeft(left / 25.4)?;
    settings.SetShouldPrintBackgrounds(true)?;
    settings.SetScaleFactor(1.0)?;
    Ok(settings)
}

/// 把当前打印文档静默发送到指定打印机（不弹出系统对话框）。
#[tauri::command]
pub(crate) async fn print_to_printer(
    window: tauri::WebviewWindow,
    printer_name: String,
    copies: u32,
    landscape: bool,
) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        let printer_name = printer_name.trim().to_owned();
        if printer_name.is_empty() {
            return Err("未选择打印机".to_string());
        }
        let copies = copies.clamp(1, 99) as i32;
        let (tx, rx) = mpsc::channel::<Result<(), String>>();
        let done_tx = tx.clone();
        window
            .with_webview(move |webview| unsafe {
                use webview2_com::Microsoft::Web::WebView2::Win32::{
                    ICoreWebView2PrintSettings2, ICoreWebView2_16,
                    COREWEBVIEW2_PRINT_COLLATION_COLLATED,
                    COREWEBVIEW2_PRINT_STATUS_PRINTER_UNAVAILABLE,
                    COREWEBVIEW2_PRINT_STATUS_SUCCEEDED,
                };
                use webview2_com::PrintCompletedHandler;
                use windows_core::{Interface, HSTRING};

                let result = (|| -> Result<(), String> {
                    let core = webview
                        .controller()
                        .CoreWebView2()
                        .map_err(|error| error.to_string())?;
                    let print_ui = core
                        .cast::<ICoreWebView2_16>()
                        .map_err(|_| "当前 WebView2 运行时不支持直接打印".to_string())?;
                    let settings = create_print_settings(&webview, landscape)
                        .map_err(|error| error.to_string())?;
                    let settings2 = settings
                        .cast::<ICoreWebView2PrintSettings2>()
                        .map_err(|_| "当前 WebView2 运行时不支持选择打印机".to_string())?;
                    settings2
                        .SetPrinterName(&HSTRING::from(printer_name.as_str()))
                        .map_err(|error| error.to_string())?;
                    settings2
                        .SetCopies(copies)
                        .map_err(|error| error.to_string())?;
                    settings2
                        .SetCollation(COREWEBVIEW2_PRINT_COLLATION_COLLATED)
                        .map_err(|error| error.to_string())?;
                    let handler = PrintCompletedHandler::create(Box::new(move |error, status| {
                        let outcome = match (error, status) {
                            (Err(error), _) => Err(format!("打印失败：{error}")),
                            (Ok(()), status) if status == COREWEBVIEW2_PRINT_STATUS_SUCCEEDED => {
                                Ok(())
                            }
                            (Ok(()), status)
                                if status == COREWEBVIEW2_PRINT_STATUS_PRINTER_UNAVAILABLE =>
                            {
                                Err("找不到所选打印机".to_string())
                            }
                            (Ok(()), _) => {
                                Err("打印机未能完成打印，请检查打印机状态后重试".to_string())
                            }
                        };
                        let _ = done_tx.send(outcome);
                        Ok(())
                    }));
                    print_ui
                        .Print(&settings, &handler)
                        .map_err(|error| error.to_string())
                })();
                if let Err(error) = result {
                    let _ = tx.send(Err(error));
                }
            })
            .map_err(|error| error.to_string())?;
        tauri::async_runtime::spawn_blocking(move || {
            rx.recv_timeout(PRINT_TIMEOUT)
                .unwrap_or_else(|_| Err("打印超时或已取消".to_string()))
        })
        .await
        .map_err(|error| error.to_string())?
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = (window, printer_name, copies, landscape);
        Err("当前平台不支持直接打印".to_string())
    }
}

/// 把当前打印文档直接转换为 PDF 并写入目标路径（先写同目录临时文件再原子替换）。
#[tauri::command]
pub(crate) async fn print_to_pdf(
    window: tauri::WebviewWindow,
    pdf_path: String,
    landscape: bool,
    grants: tauri::State<'_, Grants>,
) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        let pdf = prepare_write(&pdf_path, &PDF_EXTENSIONS, &grants)?;
        let partial = atomic_file::unique_sibling(&pdf, "partial", ".pdf");
        let partial_for_job = partial.clone();
        let (tx, rx) = mpsc::channel::<Result<(), String>>();
        let done_tx = tx.clone();
        window
            .with_webview(move |webview| unsafe {
                use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2_7;
                use webview2_com::PrintToPdfCompletedHandler;
                use windows_core::{Interface, HSTRING};

                let result = (|| -> Result<(), String> {
                    let core = webview
                        .controller()
                        .CoreWebView2()
                        .map_err(|error| error.to_string())?;
                    let pdf_ui = core
                        .cast::<ICoreWebView2_7>()
                        .map_err(|_| "当前 WebView2 运行时不支持直接生成 PDF".to_string())?;
                    let settings = create_print_settings(&webview, landscape)
                        .map_err(|error| error.to_string())?;
                    let path = HSTRING::from(partial_for_job.to_string_lossy().as_ref());
                    let handler =
                        PrintToPdfCompletedHandler::create(Box::new(move |error, success| {
                            let outcome = match (error, success) {
                                (Err(error), _) => Err(format!("生成 PDF 失败：{error}")),
                                (Ok(()), true) => Ok(()),
                                (Ok(()), false) => Err("生成 PDF 失败".to_string()),
                            };
                            let _ = done_tx.send(outcome);
                            Ok(())
                        }));
                    pdf_ui
                        .PrintToPdf(&path, &settings, &handler)
                        .map_err(|error| error.to_string())
                })();
                if let Err(error) = result {
                    let _ = tx.send(Err(error));
                }
            })
            .map_err(|error| error.to_string())?;
        let outcome = tauri::async_runtime::spawn_blocking(move || {
            rx.recv_timeout(PDF_TIMEOUT)
                .unwrap_or_else(|_| Err("生成 PDF 超时或已取消".to_string()))
        })
        .await
        .map_err(|error| error.to_string())?;
        if let Err(error) = outcome {
            let _ = fs::remove_file(&partial);
            return Err(error);
        }
        if let Err(error) = fs::rename(&partial, &pdf) {
            let _ = fs::remove_file(&partial);
            return Err(format!("保存 PDF 失败：{error}"));
        }
        Ok(())
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = (window, pdf_path, landscape, grants);
        Err("当前平台不支持直接导出 PDF".to_string())
    }
}
