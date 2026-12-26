use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager};

use crate::constants::MARKDOWN_EXTENSIONS;
use crate::file_io::ensure_extension;
use crate::grants::Grants;
use crate::smoke_fs::{run_smoke_filesystem_case, SmokeFilesystemSpec};
use crate::smoke_window::SmokeWindowStateSpec;

/// 只允许 WebView 停留在应用自身页面：拦截外部链接或重定向在应用窗口内导航，
/// 避免渲染层出现注入内容后把主窗口带到远程站点。
pub(crate) fn is_allowed_app_navigation(url: &tauri::Url) -> bool {
    let scheme = url.scheme();
    let host = url.host_str();
    if matches!(scheme, "tauri" | "asset") {
        return host == Some("localhost");
    }
    if matches!(scheme, "http" | "https") {
        if host == Some("tauri.localhost") {
            return true;
        }
        // 开发模式（devUrl）允许本机回环地址
        return cfg!(debug_assertions) && matches!(host, Some("localhost" | "127.0.0.1" | "::1"));
    }
    false
}

/// 校验外链并统一大小写判断（前端允许 `HTTPS://`，Rust 侧不能只认小写）。
pub(crate) fn validated_external_url(url: &str) -> Result<String, String> {
    let trimmed = url.trim();
    if trimmed.is_empty() {
        return Err("链接为空".to_string());
    }
    if trimmed.chars().any(char::is_whitespace) || trimmed.chars().any(char::is_control) {
        return Err("链接包含空白或控制字符".to_string());
    }
    let lower = trimmed.to_ascii_lowercase();
    if !(lower.starts_with("http://")
        || lower.starts_with("https://")
        || lower.starts_with("mailto:"))
    {
        return Err("只允许打开 http(s) / mailto 链接".to_string());
    }
    Ok(trimmed.to_string())
}

/// 用系统默认浏览器打开链接；拒绝非 http(s)/mailto，且不经过 shell，避免命令注入。
#[tauri::command]
pub(crate) fn open_external(url: String) -> Result<(), String> {
    let url = validated_external_url(&url)?;

    #[cfg(target_os = "windows")]
    let mut command = {
        let mut command = std::process::Command::new("rundll32");
        command.args(["url.dll,FileProtocolHandler", url.as_str()]);
        command
    };
    #[cfg(target_os = "macos")]
    let mut command = {
        let mut command = std::process::Command::new("open");
        command.arg(url.as_str());
        command
    };
    #[cfg(all(unix, not(target_os = "macos")))]
    let mut command = {
        let mut command = std::process::Command::new("xdg-open");
        command.arg(url.as_str());
        command
    };

    command
        .spawn()
        .map(|_| ())
        .map_err(|error| format!("无法打开链接: {error}"))
}

/// 退出由前端触发：它要先确认没有未保存的改动
#[tauri::command]
pub(crate) fn quit_app(app: AppHandle) {
    crate::window_state::persist_current_window_state(&app);
    app.exit(0);
}

/// 显示、取消最小化并聚焦主窗口（托盘图标、托盘菜单与单实例唤回共用）
pub(crate) fn show_main_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// 前端在「关闭时最小化到托盘」开启时调用：隐藏主窗口但不退出应用
#[tauri::command]
pub(crate) fn hide_main_window(window: tauri::WebviewWindow) -> Result<(), String> {
    window.hide().map_err(|error| error.to_string())
}

/// 托盘菜单项句柄：前端切换界面语言时更新原生菜单文本
pub(crate) struct TrayMenu {
    show: MenuItem<tauri::Wry>,
    quit: MenuItem<tauri::Wry>,
}

/// 前端切换语言后同步原生托盘菜单与窗口标题（界面语言变化时调用）
#[tauri::command]
pub(crate) fn set_ui_language(app: AppHandle, language: String) {
    let english = language == "en";
    if let Some(tray) = app.try_state::<TrayMenu>() {
        let _ = tray.show.set_text(if english {
            "Show Mdleaf"
        } else {
            "显示 Mdleaf"
        });
        let _ = tray.quit.set_text(if english { "Quit" } else { "退出" });
    }
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.set_title(if english {
            "Mdleaf Editor"
        } else {
            "Mdleaf 编辑器"
        });
    }
}

/// 创建系统托盘图标与菜单：左键点击恢复窗口，右键菜单可显示窗口或退出
pub(crate) fn setup_tray(app: &tauri::AppHandle) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "tray-show", "显示 Mdleaf", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "tray-quit", "退出", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &quit])?;
    let mut builder = TrayIconBuilder::with_id("main-tray")
        .tooltip("Mdleaf")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        })
        .on_menu_event(|app, event| match event.id().as_ref() {
            "tray-show" => show_main_window(app),
            "tray-quit" => {
                // 先显示窗口，保证前端可能弹出的未保存确认框可见；再由前端走退出确认与 quit_app
                show_main_window(app);
                let _ = app.emit("tray-quit", ());
            }
            _ => {}
        });
    if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }
    builder.build(app)?;
    app.manage(TrayMenu { show, quit });
    Ok(())
}

pub(crate) fn markdown_path(path: &Path) -> Option<String> {
    ensure_extension(path, &MARKDOWN_EXTENSIONS).ok()?;
    path.is_file().then(|| path.to_string_lossy().into_owned())
}

pub(crate) fn markdown_path_from_args(args: impl IntoIterator<Item = OsString>) -> Option<String> {
    args.into_iter()
        .skip(1)
        .find_map(|arg| markdown_path(&PathBuf::from(arg)))
}

pub(crate) fn markdown_path_from_strings(args: &[String]) -> Option<String> {
    args.iter()
        .find_map(|arg| markdown_path(&PathBuf::from(arg)))
}

/// 首次启动时命令行里带的 Markdown 文件（Windows 文件关联会以参数形式启动）
#[tauri::command]
pub(crate) fn initial_file(grants: tauri::State<'_, Grants>) -> Option<String> {
    let path = markdown_path_from_args(std::env::args_os())?;
    // 命令行与文件关联由操作系统转交，等同于用户亲手把**这一个文件**交给了应用；
    // 只授该文件读写 + 父目录只读，不再顺手把整棵目录变成可写（S3 审查 B3）
    grants.grant_entry_file(Path::new(&path));
    Some(path)
}

#[derive(Clone)]
pub(crate) struct SmokeMode {
    pub(crate) active: bool,
    pub(crate) forward_marker: Option<PathBuf>,
    pub(crate) filesystem: Option<SmokeFilesystemSpec>,
    pub(crate) print: Option<crate::smoke_print::SmokePrintSpec>,
    pub(crate) window_state: Option<SmokeWindowStateSpec>,
}

pub(crate) fn smoke_mode_from_args(arguments: impl IntoIterator<Item = OsString>) -> SmokeMode {
    let arguments: Vec<OsString> = arguments.into_iter().collect();
    let forward_marker = arguments.iter().enumerate().find_map(|(index, argument)| {
        (argument == "--smoke-forward")
            .then(|| arguments.get(index + 1))
            .flatten()
            .map(PathBuf::from)
    });
    let filesystem = arguments
        .iter()
        .position(|argument| argument == "--smoke-fs")
        .and_then(|index| {
            Some(SmokeFilesystemSpec {
                case: arguments.get(index + 1)?.to_str()?.to_string(),
                marker: PathBuf::from(arguments.get(index + 2)?),
                first: PathBuf::from(arguments.get(index + 3)?),
                second: PathBuf::from(arguments.get(index + 4)?),
            })
        });
    let print = arguments
        .iter()
        .position(|argument| argument == "--smoke-print")
        .and_then(|index| {
            Some(crate::smoke_print::SmokePrintSpec {
                pdf: PathBuf::from(arguments.get(index + 1)?),
                marker: PathBuf::from(arguments.get(index + 2)?),
            })
        });
    let window_state = arguments
        .iter()
        .position(|argument| argument == "--smoke-window-state")
        .and_then(|index| {
            Some(SmokeWindowStateSpec {
                mode: arguments.get(index + 1)?.to_str()?.to_string(),
                marker: PathBuf::from(arguments.get(index + 2)?),
            })
        });
    SmokeMode {
        active: forward_marker.is_some()
            || filesystem.is_some()
            || print.is_some()
            || window_state.is_some()
            || arguments.iter().any(|arg| arg == "--smoke-test"),
        forward_marker,
        filesystem,
        print,
        window_state,
    }
}

pub(crate) fn smoke_mode_requested() -> SmokeMode {
    smoke_mode_from_args(std::env::args_os().skip(1))
}

fn smoke_ready_marker(marker: &Path) -> PathBuf {
    let mut value = marker.as_os_str().to_os_string();
    value.push(".ready");
    PathBuf::from(value)
}

/// 启动冒烟时由前端在初始化完成后调用：只有真正收到前端信号才以 0 退出，
/// 给 `smoke-windows*.mjs` 提供“WebView 与前端脚本确实启动成功”的证据。
#[tauri::command]
pub(crate) fn smoke_ready(app: AppHandle) {
    let Some(mode) = app.try_state::<SmokeMode>() else {
        return;
    };
    if let Some(spec) = mode.filesystem.clone() {
        let passed = run_smoke_filesystem_case(&spec);
        app.exit(if passed { 0 } else { 1 });
        return;
    }
    if let Some(marker) = mode.forward_marker.as_ref() {
        let _ = fs::write(smoke_ready_marker(marker), b"ready");
        return;
    }
    if mode.print.is_some() {
        return;
    }
    if mode.window_state.is_some() {
        return;
    }
    if mode.active {
        app.exit(0);
    }
}

/// 单实例验收：前端确实打开转发路径后才写标记并退出首个实例。
#[tauri::command]
pub(crate) fn smoke_file_opened(app: AppHandle, path: String) {
    let Some(mode) = app.try_state::<SmokeMode>() else {
        return;
    };
    let Some(marker) = mode.forward_marker.as_ref() else {
        return;
    };
    if fs::write(marker, path.as_bytes()).is_ok() {
        app.exit(0);
    }
}
