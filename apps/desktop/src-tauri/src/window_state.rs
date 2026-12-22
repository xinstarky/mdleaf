use std::fs;
use std::path::Path;

use serde::Deserialize;

/// 显示器工作区（物理像素）与缩放因子。
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct WorkArea {
    pub(crate) x: i32,
    pub(crate) y: i32,
    pub(crate) width: u32,
    pub(crate) height: u32,
    pub(crate) scale_factor: f64,
}

/// 计算得到的窗口几何信息（物理像素）。
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct WindowGeometry {
    pub(crate) width: u32,
    pub(crate) height: u32,
    pub(crate) x: i32,
    pub(crate) y: i32,
    pub(crate) maximized: bool,
}

/// 插件 `.window-state.json` 中 `main` 条目里窗口尺寸/位置相关的字段。
/// 其它字段（visible/decorated/fullscreen 等）由 serde 默认忽略。
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
#[serde(default)]
pub(crate) struct SavedWindowState {
    pub(crate) width: u32,
    pub(crate) height: u32,
    pub(crate) x: i32,
    pub(crate) y: i32,
    pub(crate) prev_x: i32,
    pub(crate) prev_y: i32,
    pub(crate) maximized: bool,
}

#[derive(Debug, Default, Deserialize)]
pub(crate) struct WindowStateFile {
    #[serde(default)]
    pub(crate) main: Option<SavedWindowState>,
}

/// 首次打开时的默认逻辑尺寸与最小逻辑尺寸。
pub(crate) const DEFAULT_WINDOW_LOGICAL_WIDTH: f64 = 1360.0;
pub(crate) const DEFAULT_WINDOW_LOGICAL_HEIGHT: f64 = 860.0;
pub(crate) const MIN_WINDOW_LOGICAL_WIDTH: f64 = 760.0;
pub(crate) const MIN_WINDOW_LOGICAL_HEIGHT: f64 = 480.0;
/// 首次打开最多占主显示器工作区的比例。
pub(crate) const INITIAL_WINDOW_WORK_AREA_RATIO: f64 = 0.9;
pub(crate) const FALLBACK_WINDOW_WIDTH: u32 = 1280;
pub(crate) const FALLBACK_WINDOW_HEIGHT: u32 = 800;

pub(crate) fn load_saved_window_state(path: &Path) -> Option<SavedWindowState> {
    let text = fs::read_to_string(path).ok()?;
    let file: WindowStateFile = serde_json::from_str(&text).ok()?;
    file.main
}

pub(crate) fn usable_scale(scale_factor: f64) -> f64 {
    if scale_factor.is_finite() && scale_factor > 0.0 {
        scale_factor
    } else {
        1.0
    }
}

pub(crate) fn initial_window_geometry(area: &WorkArea) -> WindowGeometry {
    let scale = usable_scale(area.scale_factor);
    let work_width = area.width as i64;
    let work_height = area.height as i64;
    let target_width = (DEFAULT_WINDOW_LOGICAL_WIDTH * scale).round() as i64;
    let target_height = (DEFAULT_WINDOW_LOGICAL_HEIGHT * scale).round() as i64;
    let max_width = (work_width as f64 * INITIAL_WINDOW_WORK_AREA_RATIO).floor() as i64;
    let max_height = (work_height as f64 * INITIAL_WINDOW_WORK_AREA_RATIO).floor() as i64;
    let min_width = ((MIN_WINDOW_LOGICAL_WIDTH * scale).round() as i64).min(work_width);
    let min_height = ((MIN_WINDOW_LOGICAL_HEIGHT * scale).round() as i64).min(work_height);
    let upper_width = max_width.max(min_width).min(work_width);
    let upper_height = max_height.max(min_height).min(work_height);
    let width = target_width.clamp(min_width, upper_width);
    let height = target_height.clamp(min_height, upper_height);
    WindowGeometry {
        width: width as u32,
        height: height as u32,
        x: area.x + ((work_width - width) / 2) as i32,
        y: area.y + ((work_height - height) / 2) as i32,
        maximized: false,
    }
}

pub(crate) fn restore_window_geometry(
    state: &SavedWindowState,
    work_areas: &[WorkArea],
    primary_area: &WorkArea,
) -> WindowGeometry {
    let saved_width = state.width as i64;
    let saved_height = state.height as i64;
    let (candidate_x, candidate_y) = if state.maximized {
        (state.prev_x, state.prev_y)
    } else {
        (state.x, state.y)
    };
    let left = candidate_x as i64;
    let top = candidate_y as i64;
    let right = left + saved_width;
    let bottom = top + saved_height;

    let mut best_match: Option<(usize, i64)> = None;
    for (index, area) in work_areas.iter().enumerate() {
        let area_left = area.x as i64;
        let area_top = area.y as i64;
        let overlap_width = right.min(area_left + area.width as i64) - left.max(area_left);
        let overlap_height = bottom.min(area_top + area.height as i64) - top.max(area_top);
        if overlap_width <= 0 || overlap_height <= 0 {
            continue;
        }
        let overlap = overlap_width.saturating_mul(overlap_height);
        if overlap > 0 && best_match.is_none_or(|(_, best_area)| overlap > best_area) {
            best_match = Some((index, overlap));
        }
    }

    let (target_area, on_screen) = match best_match {
        Some((index, _)) => (&work_areas[index], true),
        None => (primary_area, false),
    };
    let scale = usable_scale(target_area.scale_factor);
    let work_width = target_area.width as i64;
    let work_height = target_area.height as i64;
    let min_width = ((MIN_WINDOW_LOGICAL_WIDTH * scale).round() as i64).min(work_width);
    let min_height = ((MIN_WINDOW_LOGICAL_HEIGHT * scale).round() as i64).min(work_height);
    let width = saved_width.clamp(min_width, work_width.max(min_width));
    let height = saved_height.clamp(min_height, work_height.max(min_height));

    let (x, y) = if on_screen {
        let max_x = target_area.x as i64 + (work_width - width);
        let max_y = target_area.y as i64 + (work_height - height);
        (
            left.clamp(target_area.x as i64, max_x) as i32,
            top.clamp(target_area.y as i64, max_y) as i32,
        )
    } else {
        (
            primary_area.x + ((primary_area.width as i64 - width) / 2) as i32,
            primary_area.y + ((primary_area.height as i64 - height) / 2) as i32,
        )
    };
    WindowGeometry {
        width: width as u32,
        height: height as u32,
        x,
        y,
        maximized: state.maximized,
    }
}

pub(crate) fn resolve_window_geometry(
    saved: Option<&SavedWindowState>,
    work_areas: &[WorkArea],
    primary: usize,
) -> WindowGeometry {
    let Some(primary_area) = work_areas.get(primary).or_else(|| work_areas.first()) else {
        return WindowGeometry {
            width: FALLBACK_WINDOW_WIDTH,
            height: FALLBACK_WINDOW_HEIGHT,
            x: 0,
            y: 0,
            maximized: saved.is_some_and(|state| state.maximized),
        };
    };
    let Some(state) = saved.filter(|state| state.width > 0 && state.height > 0) else {
        return initial_window_geometry(primary_area);
    };
    restore_window_geometry(state, work_areas, primary_area)
}

#[cfg(target_os = "windows")]
pub(crate) fn disable_webview2_autofill(window: &tauri::WebviewWindow) {
    use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings4;
    use windows_core::Interface;

    let _ = window.with_webview(|webview| unsafe {
        let Ok(core) = webview.controller().CoreWebView2() else {
            return;
        };
        let Ok(settings) = core.Settings() else {
            return;
        };
        let Ok(settings4) = settings.cast::<ICoreWebView2Settings4>() else {
            return;
        };
        let _ = settings4.SetIsGeneralAutofillEnabled(false);
        let _ = settings4.SetIsPasswordAutosaveEnabled(false);
    });
}

/// Windows 上用 WebView2 的系统打印对话框，避免 `window.print()` 默认打开
/// Edge 浏览器打印预览并接管整个应用窗口。旧版运行时退回 `window.print()`。
#[tauri::command]
pub(crate) fn show_system_print_dialog(window: tauri::WebviewWindow) -> Result<bool, String> {
    #[cfg(target_os = "windows")]
    {
        window
            .with_webview(|webview| unsafe {
                use webview2_com::Microsoft::Web::WebView2::Win32::{
                    ICoreWebView2_16, COREWEBVIEW2_PRINT_DIALOG_KIND_SYSTEM,
                };
                use windows_core::{Interface, HSTRING};

                let Ok(core) = webview.controller().CoreWebView2() else {
                    return;
                };
                if let Ok(print_ui) = core.cast::<ICoreWebView2_16>() {
                    if print_ui
                        .ShowPrintUI(COREWEBVIEW2_PRINT_DIALOG_KIND_SYSTEM)
                        .is_ok()
                    {
                        return;
                    }
                }
                let _ = core.ExecuteScript(&HSTRING::from("window.print()"), None);
            })
            .map_err(|error| error.to_string())?;
        Ok(true)
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = window;
        Ok(false)
    }
}
