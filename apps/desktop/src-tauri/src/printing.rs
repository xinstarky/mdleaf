//! 应用内打印与 PDF 导出：通过 WebView2 的打印接口静默输出，
//! 不弹出系统打印对话框或 Edge 打印预览窗口。

use std::fs;
use std::sync::mpsc;
use std::time::Duration;

use serde::{Deserialize, Serialize};

#[cfg(target_os = "windows")]
use crate::atomic_file;
#[cfg(target_os = "windows")]
use crate::constants::PDF_EXTENSIONS;
use crate::grants::Grants;
#[cfg(target_os = "windows")]
use crate::path_security::prepare_write;

#[cfg(target_os = "windows")]
const PRINT_TIMEOUT: Duration = Duration::from_secs(180);
#[cfg(target_os = "windows")]
const PDF_TIMEOUT: Duration = Duration::from_secs(180);

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", default)]
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
pub(crate) struct PrintSettings {
    paper_size: String,
    landscape: bool,
    margins: String,
    scale: f64,
    pages_per_side: i32,
    page_ranges: String,
    color_mode: String,
    duplex: String,
    collate: bool,
    backgrounds: bool,
    header_footer: bool,
    header_title: String,
}

impl Default for PrintSettings {
    fn default() -> Self {
        Self {
            paper_size: "a4".to_string(),
            landscape: false,
            margins: "default".to_string(),
            scale: 100.0,
            pages_per_side: 1,
            page_ranges: String::new(),
            color_mode: "color".to_string(),
            duplex: "one-sided".to_string(),
            collate: true,
            backgrounds: true,
            header_footer: false,
            header_title: String::new(),
        }
    }
}

impl PrintSettings {
    fn validate(&self) -> Result<(), String> {
        paper_size_inches(&self.paper_size)?;
        margins_mm(&self.margins, self.landscape)?;
        normalize_page_ranges(&self.page_ranges)?;
        if !matches!(self.pages_per_side, 1 | 2 | 4 | 6 | 9 | 16) {
            return Err(format!("不支持的每张纸页数：{}", self.pages_per_side));
        }
        if !matches!(self.color_mode.as_str(), "color" | "grayscale") {
            return Err(format!("不支持的颜色模式：{}", self.color_mode));
        }
        if !matches!(
            self.duplex.as_str(),
            "one-sided" | "two-sided-long-edge" | "two-sided-short-edge"
        ) {
            return Err(format!("不支持的双面打印方式：{}", self.duplex));
        }
        Ok(())
    }
}

/// 纸张尺寸（英寸，纵向宽高）；与前端 PAPER_SIZES 保持一致。
fn paper_size_inches(paper: &str) -> Result<(f64, f64), String> {
    let (width_mm, height_mm) = match paper {
        "a4" => (210.0, 297.0),
        "a3" => (297.0, 420.0),
        "a5" => (148.0, 210.0),
        "b5" => (176.0, 250.0),
        "letter" => (215.9, 279.4),
        "legal" => (215.9, 355.6),
        other => return Err(format!("不支持的纸张大小：{other}")),
    };
    Ok((width_mm / 25.4, height_mm / 25.4))
}

/// 页边距预设（毫米）：上、右、下、左；与前端 printMarginsMm 保持一致。
fn margins_mm(preset: &str, landscape: bool) -> Result<[f64; 4], String> {
    match preset {
        "default" => Ok(if landscape {
            [12.0, 14.0, 14.0, 14.0]
        } else {
            [16.0, 15.0, 18.0, 15.0]
        }),
        "none" => Ok([0.0, 0.0, 0.0, 0.0]),
        "narrow" => Ok([8.0, 8.0, 8.0, 8.0]),
        "wide" => Ok([25.0, 25.0, 25.0, 25.0]),
        other => Err(format!("不支持的页边距：{other}")),
    }
}

/// 校验并规范化页码范围（如 "1-3, 5" → "1-3,5"）；空字符串表示全部页面。
pub(crate) fn normalize_page_ranges(input: &str) -> Result<String, String> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return Ok(String::new());
    }
    let invalid = || "页码范围格式无效，示例：1-3,5".to_string();
    let mut parts = Vec::new();
    for raw in trimmed.split([',', '，']) {
        let segment = raw.trim();
        if segment.is_empty() {
            return Err(invalid());
        }
        let (start, end) = if let Some((left, right)) = segment.split_once('-') {
            let left = left.trim();
            let right = right.trim();
            if left.is_empty() || right.is_empty() {
                return Err(invalid());
            }
            let start: u32 = left.parse().map_err(|_| invalid())?;
            let end: u32 = right.parse().map_err(|_| invalid())?;
            if start == 0 || end < start {
                return Err(invalid());
            }
            (start, end)
        } else {
            let start: u32 = segment.parse().map_err(|_| invalid())?;
            if start == 0 {
                return Err(invalid());
            }
            (start, start)
        };
        parts.push(if start == end {
            start.to_string()
        } else {
            format!("{start}-{end}")
        });
    }
    Ok(parts.join(","))
}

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

/// 创建与打印预览/打印窗口一致的打印设置：纸张、方向、页边距、缩放、背景与页眉页脚。
#[cfg(target_os = "windows")]
unsafe fn create_print_settings(
    webview: &tauri::webview::PlatformWebview,
    settings: &PrintSettings,
) -> Result<webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2PrintSettings, String> {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2Environment6, ICoreWebView2PrintSettings,
        COREWEBVIEW2_PRINT_ORIENTATION_LANDSCAPE, COREWEBVIEW2_PRINT_ORIENTATION_PORTRAIT,
    };
    use windows_core::{Interface, HSTRING};

    let environment = webview
        .environment()
        .cast::<ICoreWebView2Environment6>()
        .map_err(|error| error.to_string())?;
    let print_settings: ICoreWebView2PrintSettings = environment
        .CreatePrintSettings()
        .map_err(|error| error.to_string())?;
    let (paper_width, paper_height) = paper_size_inches(&settings.paper_size)?;
    let margins = margins_mm(&settings.margins, settings.landscape)?;
    let orientation = if settings.landscape {
        COREWEBVIEW2_PRINT_ORIENTATION_LANDSCAPE
    } else {
        COREWEBVIEW2_PRINT_ORIENTATION_PORTRAIT
    };
    print_settings
        .SetOrientation(orientation)
        .map_err(|error| error.to_string())?;
    print_settings
        .SetPageWidth(paper_width)
        .map_err(|error| error.to_string())?;
    print_settings
        .SetPageHeight(paper_height)
        .map_err(|error| error.to_string())?;
    print_settings
        .SetMarginTop(margins[0] / 25.4)
        .map_err(|error| error.to_string())?;
    print_settings
        .SetMarginRight(margins[1] / 25.4)
        .map_err(|error| error.to_string())?;
    print_settings
        .SetMarginBottom(margins[2] / 25.4)
        .map_err(|error| error.to_string())?;
    print_settings
        .SetMarginLeft(margins[3] / 25.4)
        .map_err(|error| error.to_string())?;
    print_settings
        .SetShouldPrintBackgrounds(settings.backgrounds)
        .map_err(|error| error.to_string())?;
    print_settings
        .SetScaleFactor(settings.scale.clamp(10.0, 200.0) / 100.0)
        .map_err(|error| error.to_string())?;
    print_settings
        .SetShouldPrintHeaderAndFooter(settings.header_footer)
        .map_err(|error| error.to_string())?;
    if settings.header_footer {
        print_settings
            .SetHeaderTitle(&HSTRING::from(settings.header_title.as_str()))
            .map_err(|error| error.to_string())?;
        // 不在页脚显示本地文件路径/URI，只保留文件名、时间与页码。
        print_settings
            .SetFooterUri(&HSTRING::from(""))
            .map_err(|error| error.to_string())?;
    }
    Ok(print_settings)
}

/// 应用 WebView2 高级打印设置（页码范围、每张纸页数、颜色、双面、份数与排序）。
#[cfg(target_os = "windows")]
unsafe fn apply_advanced_print_settings(
    settings: &webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2PrintSettings,
    options: &PrintSettings,
    printer_name: Option<&str>,
    copies: Option<i32>,
) -> Result<(), String> {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2PrintSettings2, COREWEBVIEW2_PRINT_COLLATION_COLLATED,
        COREWEBVIEW2_PRINT_COLLATION_UNCOLLATED, COREWEBVIEW2_PRINT_COLOR_MODE_COLOR,
        COREWEBVIEW2_PRINT_COLOR_MODE_GRAYSCALE, COREWEBVIEW2_PRINT_DUPLEX_ONE_SIDED,
        COREWEBVIEW2_PRINT_DUPLEX_TWO_SIDED_LONG_EDGE,
        COREWEBVIEW2_PRINT_DUPLEX_TWO_SIDED_SHORT_EDGE, COREWEBVIEW2_PRINT_MEDIA_SIZE_CUSTOM,
    };
    use windows_core::{Interface, HSTRING};

    let advanced = settings
        .cast::<ICoreWebView2PrintSettings2>()
        .map_err(|_| "当前 WebView2 运行时不支持高级打印设置".to_string())?;
    let page_ranges = normalize_page_ranges(&options.page_ranges)?;
    if !page_ranges.is_empty() {
        advanced
            .SetPageRanges(&HSTRING::from(page_ranges.as_str()))
            .map_err(|error| error.to_string())?;
    }
    advanced
        .SetPagesPerSide(options.pages_per_side)
        .map_err(|error| error.to_string())?;
    let color_mode = match options.color_mode.as_str() {
        "color" => COREWEBVIEW2_PRINT_COLOR_MODE_COLOR,
        "grayscale" => COREWEBVIEW2_PRINT_COLOR_MODE_GRAYSCALE,
        other => return Err(format!("不支持的颜色模式：{other}")),
    };
    advanced
        .SetColorMode(color_mode)
        .map_err(|error| error.to_string())?;
    if let Some(printer_name) = printer_name {
        advanced
            .SetPrinterName(&HSTRING::from(printer_name))
            .map_err(|error| error.to_string())?;
        let duplex = match options.duplex.as_str() {
            "one-sided" => COREWEBVIEW2_PRINT_DUPLEX_ONE_SIDED,
            "two-sided-long-edge" => COREWEBVIEW2_PRINT_DUPLEX_TWO_SIDED_LONG_EDGE,
            "two-sided-short-edge" => COREWEBVIEW2_PRINT_DUPLEX_TWO_SIDED_SHORT_EDGE,
            other => return Err(format!("不支持的双面打印方式：{other}")),
        };
        advanced
            .SetDuplex(duplex)
            .map_err(|error| error.to_string())?;
        advanced
            .SetMediaSize(COREWEBVIEW2_PRINT_MEDIA_SIZE_CUSTOM)
            .map_err(|error| error.to_string())?;
        if let Some(copies) = copies {
            advanced
                .SetCopies(copies)
                .map_err(|error| error.to_string())?;
            let collation = if options.collate {
                COREWEBVIEW2_PRINT_COLLATION_COLLATED
            } else {
                COREWEBVIEW2_PRINT_COLLATION_UNCOLLATED
            };
            advanced
                .SetCollation(collation)
                .map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

/// 把当前打印文档静默发送到指定打印机（不弹出系统对话框）。
#[tauri::command]
pub(crate) async fn print_to_printer(
    window: tauri::WebviewWindow,
    printer_name: String,
    copies: u32,
    settings: PrintSettings,
) -> Result<(), String> {
    settings.validate()?;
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
                    ICoreWebView2_16, COREWEBVIEW2_PRINT_STATUS_PRINTER_UNAVAILABLE,
                    COREWEBVIEW2_PRINT_STATUS_SUCCEEDED,
                };
                use webview2_com::PrintCompletedHandler;
                use windows_core::Interface;

                let result = (|| -> Result<(), String> {
                    let core = webview
                        .controller()
                        .CoreWebView2()
                        .map_err(|error| error.to_string())?;
                    let print_ui = core
                        .cast::<ICoreWebView2_16>()
                        .map_err(|_| "当前 WebView2 运行时不支持直接打印".to_string())?;
                    let print_settings = create_print_settings(&webview, &settings)?;
                    apply_advanced_print_settings(
                        &print_settings,
                        &settings,
                        Some(printer_name.as_str()),
                        Some(copies),
                    )?;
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
                        .Print(&print_settings, &handler)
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
        let _ = (window, printer_name, copies, settings);
        Err("当前平台不支持直接打印".to_string())
    }
}

/// 把当前打印文档直接转换为 PDF 并写入目标路径（先写同目录临时文件再原子替换）。
#[tauri::command]
pub(crate) async fn print_to_pdf(
    window: tauri::WebviewWindow,
    pdf_path: String,
    settings: PrintSettings,
    grants: tauri::State<'_, Grants>,
) -> Result<(), String> {
    settings.validate()?;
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
                    let print_settings = create_print_settings(&webview, &settings)?;
                    apply_advanced_print_settings(&print_settings, &settings, None, None)?;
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
                        .PrintToPdf(&path, &print_settings, &handler)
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
        let _ = (window, pdf_path, settings, grants);
        Err("当前平台不支持直接导出 PDF".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn page_ranges_are_normalized() {
        assert_eq!(normalize_page_ranges("").unwrap(), "");
        assert_eq!(normalize_page_ranges(" 1-3, 5 ").unwrap(), "1-3,5");
        assert_eq!(normalize_page_ranges("2, 2, 4-4").unwrap(), "2,2,4");
        assert_eq!(normalize_page_ranges("1，4-6").unwrap(), "1,4-6");
    }

    #[test]
    fn invalid_page_ranges_are_rejected() {
        for bad in ["0", "3-1", "1-", "-3", "a", "1,,2", "1-2-3"] {
            assert!(normalize_page_ranges(bad).is_err(), "应拒绝：{bad}");
        }
    }

    #[test]
    fn paper_sizes_match_frontend_dimensions() {
        let (w, h) = paper_size_inches("a4").unwrap();
        assert!((w - 8.2677).abs() < 0.001);
        assert!((h - 11.6929).abs() < 0.001);
        assert!(paper_size_inches("unknown").is_err());
        assert_eq!(margins_mm("none", false).unwrap(), [0.0; 4]);
        assert_eq!(margins_mm("wide", true).unwrap(), [25.0; 4]);
    }

    #[test]
    fn print_settings_deserialize_camel_case_with_defaults() {
        let parsed: PrintSettings = serde_json::from_str(
            r#"{"paperSize":"a3","landscape":true,"margins":"narrow","scale":80,"pagesPerSide":4,"pageRanges":"1-2","colorMode":"grayscale","duplex":"two-sided-long-edge","collate":false,"backgrounds":false,"headerFooter":true,"headerTitle":"a.md"}"#,
        )
        .unwrap();
        assert_eq!(parsed.paper_size, "a3");
        assert!(parsed.landscape);
        assert_eq!(parsed.margins, "narrow");
        assert_eq!(parsed.scale, 80.0);
        assert_eq!(parsed.pages_per_side, 4);
        assert_eq!(parsed.page_ranges, "1-2");
        assert_eq!(parsed.color_mode, "grayscale");
        assert_eq!(parsed.duplex, "two-sided-long-edge");
        assert!(!parsed.collate);
        assert!(!parsed.backgrounds);
        assert!(parsed.header_footer);
        assert_eq!(parsed.header_title, "a.md");
        parsed.validate().unwrap();

        let defaults: PrintSettings = serde_json::from_str("{}").unwrap();
        assert_eq!(defaults.paper_size, "a4");
        assert!(!defaults.landscape);
        assert_eq!(defaults.scale, 100.0);
        assert_eq!(defaults.color_mode, "color");
        assert_eq!(defaults.duplex, "one-sided");
        assert!(defaults.collate);
        assert!(defaults.backgrounds);
        assert!(!defaults.header_footer);
        defaults.validate().unwrap();
    }
}
