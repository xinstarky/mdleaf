//! 窗口尺寸、位置和最大化状态跨真实重启的自动化探针。

use std::fs;
use std::path::PathBuf;
use std::time::Duration;

use tauri::{Manager, PhysicalPosition, PhysicalSize};

use crate::window_state::{persist_current_window_state, WindowGeometry, WorkArea};

#[derive(Debug, Clone)]
pub(crate) struct SmokeWindowStateSpec {
    pub(crate) mode: String,
    pub(crate) marker: PathBuf,
}

impl SmokeWindowStateSpec {
    pub(crate) fn state_file(&self) -> PathBuf {
        self.marker.with_extension("window-state.json")
    }
}

fn close_enough(actual: (u32, u32, i32, i32), expected: WindowGeometry) -> bool {
    actual.0.abs_diff(expected.width) <= 16
        && actual.1.abs_diff(expected.height) <= 16
        && (actual.2 - expected.x).abs() <= 16
        && (actual.3 - expected.y).abs() <= 16
}

fn write_result(spec: &SmokeWindowStateSpec, value: serde_json::Value) {
    let _ = fs::write(
        &spec.marker,
        format!("{}\n", serde_json::to_string(&value).unwrap_or_default()).as_bytes(),
    );
}

fn setup_normal(
    window: &tauri::WebviewWindow,
    spec: &SmokeWindowStateSpec,
    area: Option<WorkArea>,
) -> bool {
    let Some(area) = area else {
        write_result(
            spec,
            serde_json::json!({"mode":"setup-normal","pass":false,"error":"没有可用显示器工作区"}),
        );
        return false;
    };
    let width = 1000u32
        .min(area.width.saturating_sub(80))
        .max(760.min(area.width));
    let height = 700u32
        .min(area.height.saturating_sub(80))
        .max(480.min(area.height));
    let x = area.x + ((area.width - width) / 2) as i32;
    let y = area.y + ((area.height - height) / 2) as i32;
    let _ = window.unmaximize();
    let _ = window.set_size(PhysicalSize::new(width, height));
    let _ = window.set_position(PhysicalPosition::new(x, y));
    std::thread::sleep(Duration::from_millis(700));
    let actual_size = window.inner_size().unwrap_or(PhysicalSize::new(0, 0));
    let actual_position = window
        .outer_position()
        .unwrap_or(PhysicalPosition::new(0, 0));
    let maximized = window.is_maximized().unwrap_or(false);
    let expected = WindowGeometry {
        width,
        height,
        x,
        y,
        maximized: false,
    };
    let pass = close_enough(
        (
            actual_size.width,
            actual_size.height,
            actual_position.x,
            actual_position.y,
        ),
        expected,
    ) && !maximized;
    write_result(
        spec,
        serde_json::json!({
            "mode": "setup-normal",
            "pass": pass,
            "expected": {"width": width, "height": height, "x": x, "y": y},
            "actual": {
                "width": actual_size.width,
                "height": actual_size.height,
                "x": actual_position.x,
                "y": actual_position.y,
                "maximized": maximized
            }
        }),
    );
    pass
}

fn maximize_and_verify(
    window: &tauri::WebviewWindow,
    spec: &SmokeWindowStateSpec,
    expected: WindowGeometry,
) -> bool {
    std::thread::sleep(Duration::from_millis(700));
    let normal_size = window.inner_size().unwrap_or(PhysicalSize::new(0, 0));
    let normal_position = window
        .outer_position()
        .unwrap_or(PhysicalPosition::new(0, 0));
    let restored_normal = close_enough(
        (
            normal_size.width,
            normal_size.height,
            normal_position.x,
            normal_position.y,
        ),
        expected,
    ) && !window.is_maximized().unwrap_or(true);
    let _ = window.maximize();
    std::thread::sleep(Duration::from_millis(700));
    let maximized = window.is_maximized().unwrap_or(false);
    let pass = restored_normal && maximized;
    write_result(
        spec,
        serde_json::json!({
            "mode": "maximize",
            "pass": pass,
            "restoredNormal": restored_normal,
            "maximized": maximized,
            "expected": {
                "width": expected.width,
                "height": expected.height,
                "x": expected.x,
                "y": expected.y
            },
            "actualNormal": {
                "width": normal_size.width,
                "height": normal_size.height,
                "x": normal_position.x,
                "y": normal_position.y
            }
        }),
    );
    pass
}

fn verify_maximized(
    window: &tauri::WebviewWindow,
    spec: &SmokeWindowStateSpec,
    expected: WindowGeometry,
) -> bool {
    std::thread::sleep(Duration::from_millis(700));
    let started_maximized = window.is_maximized().unwrap_or(false);
    let _ = window.unmaximize();
    std::thread::sleep(Duration::from_millis(700));
    let size = window.inner_size().unwrap_or(PhysicalSize::new(0, 0));
    let position = window
        .outer_position()
        .unwrap_or(PhysicalPosition::new(0, 0));
    let normal_matches = close_enough((size.width, size.height, position.x, position.y), expected);
    let pass = started_maximized && normal_matches;
    write_result(
        spec,
        serde_json::json!({
            "mode": "verify-maximized",
            "pass": pass,
            "startedMaximized": started_maximized,
            "normalMatches": normal_matches,
            "expected": {
                "width": expected.width,
                "height": expected.height,
                "x": expected.x,
                "y": expected.y
            },
            "actualNormal": {
                "width": size.width,
                "height": size.height,
                "x": position.x,
                "y": position.y
            }
        }),
    );
    pass
}

pub(crate) fn schedule_smoke_window_state(
    window: tauri::WebviewWindow,
    spec: SmokeWindowStateSpec,
    expected: WindowGeometry,
    primary_area: Option<WorkArea>,
) {
    let app = window.app_handle().clone();
    std::thread::spawn(move || {
        let pass = match spec.mode.as_str() {
            "setup-normal" => setup_normal(&window, &spec, primary_area),
            "maximize" => maximize_and_verify(&window, &spec, expected),
            "verify-maximized" => verify_maximized(&window, &spec, expected),
            other => {
                write_result(
                    &spec,
                    serde_json::json!({"mode": other, "pass": false, "error": "未知窗口状态场景"}),
                );
                false
            }
        };
        persist_current_window_state(&app);
        app.exit(if pass { 0 } else { 1 });
    });
}
