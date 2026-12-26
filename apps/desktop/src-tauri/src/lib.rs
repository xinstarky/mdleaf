mod api_vault;
/// 单文件读写上限；前端插入图片另有 5MB 限制，这里只做兜底。
mod atomic_file;
mod constants;
mod file_io;
mod grants;
mod knowledge;
mod net_proxy;
mod path_security;
mod pdf;
mod platform;
mod printing;
mod replace_recovery;
mod secret;
mod share;
mod shell;
mod smoke_fs;
mod smoke_print;
mod smoke_window;
mod temp;
mod update;
mod window_state;
mod workspace_fs;
mod workspace_search;

#[cfg(test)]
mod tests;

use std::fs;
use std::path::Path;
use std::sync::Mutex;
use tauri::{DragDropEvent, Emitter, Manager};
use tauri_plugin_window_state::StateFlags;

use api_vault::{
    api_key_clear, api_key_import_ciphertext, api_key_status, api_key_store, ApiVault,
};
use file_io::{
    binary_exists, pick_open_path, pick_save_path, read_binary, read_text, rename_binary,
    write_binary, write_document_binary, write_text,
};
use grants::Grants;
use knowledge::workspace_knowledge;
use net_proxy::{
    cancel_native_http, poll_native_http, release_native_http, start_native_http, NativeHttpJobs,
};
use pdf::html_to_pdf;
use printing::{list_printers, print_to_pdf, print_to_printer};
use replace_recovery::{
    discard_workspace_replace, list_workspace_replace_recoveries, recover_workspace_replace,
    ReplaceRecoveryState,
};
use share::{create_share_temp_dir, start_lan_share, stop_lan_share, ShareServer};
use shell::{
    hide_main_window, initial_file, is_allowed_app_navigation, markdown_path_from_strings,
    open_external, quit_app, set_ui_language, setup_tray, show_main_window, smoke_file_opened,
    smoke_mode_requested, smoke_ready,
};
use smoke_print::{smoke_print_finished, smoke_print_target};
use smoke_window::schedule_smoke_window_state;
use update::{download_update, install_update, update_target_mode, UpdateDownload};
use window_state::{load_saved_window_state, resolve_window_geometry, WorkArea};
use workspace_fs::{
    file_stamp, list_workspace_dirs, list_workspace_markdown, pick_folder_path,
    pick_new_workspace_path, scan_workspace_files, scan_workspace_tree, workspace_create_dir,
    workspace_create_file, workspace_delete_entry, workspace_rename_entry,
};
use workspace_search::{
    cancel_workspace_replace, preview_workspace_replace, replace_workspace, search_workspace,
    start_workspace_replace, workspace_replace_status, WorkspaceReplaceJobs,
};

pub(crate) use grants::{comparable, too_broad};
pub(crate) use path_security::is_remote_or_device_path;
pub(crate) use temp::{create_private_temp_dir, create_private_temp_file, unique_temp_name};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let smoke_mode = smoke_mode_requested();
    let smoke_window_state_file = smoke_mode
        .window_state
        .as_ref()
        .map(smoke_window::SmokeWindowStateSpec::state_file);
    let smoke_test = smoke_mode.active;
    let smoke_print_parent = smoke_mode
        .print
        .as_ref()
        .and_then(|spec| spec.pdf.parent())
        .map(Path::to_path_buf);
    let smoke_timeout = if smoke_mode.forward_marker.is_some()
        || smoke_mode.print.is_some()
        || smoke_mode.window_state.is_some()
    {
        60
    } else {
        20
    };
    let app = tauri::Builder::default()
        // 单实例必须最先注册：第二次启动时把文件路径转交给已运行的窗口
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            if let Some(path) = markdown_path_from_strings(&argv) {
                // 第二次启动带来的路径同样算用户授权，否则"拖到任务栏图标上打开"会读不到
                app.state::<Grants>().grant_entry_file(Path::new(&path));
                let _ = app.emit("open-file", path);
            }
            show_main_window(app);
        }))
        .plugin({
            let builder = tauri_plugin_window_state::Builder::default()
                .with_state_flags(StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED)
                .skip_initial_state("main");
            match smoke_window_state_file.as_ref() {
                Some(file) => builder
                    .with_filename(file.to_string_lossy().into_owned())
                    .build(),
                None => builder.build(),
            }
        })
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .setup(move |app| {
            let smoke_window_state = smoke_mode.window_state.clone();
            app.manage(smoke_mode);
            // 授权清单放在应用数据目录，跨重启保留：恢复上次会话后 Ctrl+S 仍要能写回原文件。
            // 清单里只会出现用户亲手给过应用的目录，不会自己长出新的条目。
            let store = app
                .path()
                .app_local_data_dir()
                .ok()
                .map(|dir| dir.join("authorized-folders.txt"));
            if let Some(file) = store.as_ref() {
                if let Some(dir) = file.parent() {
                    let _ = fs::create_dir_all(dir);
                }
            }
            let vault_path = app
                .path()
                .app_local_data_dir()
                .ok()
                .map(|dir| dir.join("translate-api-key.dat"));
            app.manage(ApiVault::new(vault_path));
            let grants = Grants::with_store(store);
            if let Some(parent) = smoke_print_parent.as_ref() {
                if parent.is_dir() {
                    grants.grant_dir(parent.clone());
                }
            }
            app.manage(grants);
            app.manage(NativeHttpJobs::default());
            app.manage(ShareServer(Mutex::new(None)));
            app.manage(WorkspaceReplaceJobs::default());
            let replace_recovery_root = app
                .path()
                .app_local_data_dir()
                .ok()
                .map(|dir| dir.join("replace-recovery"));
            app.manage(ReplaceRecoveryState::new(replace_recovery_root));
            app.manage(UpdateDownload::default());
            let saved_window_path = smoke_window_state_file.clone().or_else(|| {
                app.path()
                    .app_config_dir()
                    .ok()
                    .map(|dir| dir.join(tauri_plugin_window_state::DEFAULT_FILENAME))
            });
            let saved_window = saved_window_path
                .as_ref()
                .and_then(|file| load_saved_window_state(file));
            let monitors = app.available_monitors().unwrap_or_default();
            let work_areas: Vec<WorkArea> = monitors
                .iter()
                .map(|monitor| {
                    let area = monitor.work_area();
                    WorkArea {
                        x: area.position.x,
                        y: area.position.y,
                        width: area.size.width,
                        height: area.size.height,
                        scale_factor: monitor.scale_factor(),
                    }
                })
                .collect();
            let primary_index = app
                .primary_monitor()
                .ok()
                .flatten()
                .and_then(|primary| {
                    let position = primary.position();
                    let size = primary.size();
                    monitors.iter().position(|monitor| {
                        monitor.position() == position && monitor.size() == size
                    })
                })
                .unwrap_or(0);
            let geometry =
                resolve_window_geometry(saved_window.as_ref(), &work_areas, primary_index);
            let builder = tauri::WebviewWindowBuilder::new(
                app,
                "main",
                tauri::WebviewUrl::App("index.html".into()),
            )
            .title("Mdleaf 编辑器")
            .inner_size(1280.0, 800.0)
            .min_inner_size(760.0, 480.0)
            .decorations(false)
            .visible(false)
            // 否则 WebView2 会吞掉 Ctrl+T / Ctrl+W / Ctrl+F 等快捷键
            .browser_accelerator_keys(false)
            .on_navigation(is_allowed_app_navigation)
            // 外部链接一律交给系统浏览器（open_external），应用内不允许新开窗口
            .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny);
            // Windows / Linux 走便携数据目录；macOS 的 WKWebView 不支持自定义目录
            #[cfg(any(target_os = "windows", target_os = "linux"))]
            let builder = match platform::portable_data_dir() {
                Some(dir) => {
                    platform::migrate_legacy_profile(app.handle(), &dir);
                    builder.data_directory(dir)
                }
                None => builder,
            };
            let window = builder.build()?;
            #[cfg(target_os = "windows")]
            window_state::disable_webview2_autofill(&window);
            window.set_size(tauri::PhysicalSize::new(geometry.width, geometry.height))?;
            window.set_position(tauri::PhysicalPosition::new(geometry.x, geometry.y))?;
            if work_areas.is_empty() {
                let _ = window.center();
            }
            if geometry.maximized {
                window.maximize()?;
            }
            if let Some(spec) = smoke_window_state {
                schedule_smoke_window_state(
                    window.clone(),
                    spec,
                    geometry,
                    work_areas.get(primary_index).copied(),
                );
            }
            if !smoke_test {
                window.show()?;
                window.set_focus()?;
                setup_tray(app.handle())?;
            } else {
                // 等待前端初始化完成后调用 smoke_ready；超时说明前端未能启动，按失败退出
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_secs(smoke_timeout));
                    handle.exit(1);
                });
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            // 拦截系统关闭按钮，让前端先确认未保存的修改；确认后由 quit_app 退出
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.emit("close-requested", ());
            }
            // 拖放进来的路径只有这里能拿到：tauri-runtime-wry 先把 wry 的拖放事件合成
            // WindowEvent::DragDrop，前端监听的 tauri://drag-drop 正是由它转发出来的，
            // 因此 Rust 侧与 JS 侧看到的拖放一致，不存在"JS 收到而 Rust 收不到"的情况。
            if let tauri::WindowEvent::DragDrop(DragDropEvent::Drop { paths, .. }) = event {
                let grants = window.state::<Grants>();
                for path in paths {
                    // 拖放给的是文件，授权也止于文件（父目录只读，见 grant_entry_file）
                    grants.grant_entry_file(path);
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            pick_open_path,
            pick_folder_path,
            pick_new_workspace_path,
            pick_save_path,
            list_workspace_markdown,
            list_workspace_dirs,
            scan_workspace_tree,
            scan_workspace_files,
            workspace_create_file,
            workspace_create_dir,
            workspace_rename_entry,
            workspace_delete_entry,
            file_stamp,
            search_workspace,
            preview_workspace_replace,
            start_workspace_replace,
            workspace_replace_status,
            cancel_workspace_replace,
            list_workspace_replace_recoveries,
            recover_workspace_replace,
            discard_workspace_replace,
            replace_workspace,
            workspace_knowledge,
            api_key_status,
            api_key_store,
            api_key_import_ciphertext,
            api_key_clear,
            start_native_http,
            poll_native_http,
            cancel_native_http,
            release_native_http,
            read_text,
            read_binary,
            write_text,
            write_binary,
            write_document_binary,
            html_to_pdf,
            list_printers,
            print_to_printer,
            print_to_pdf,
            binary_exists,
            rename_binary,
            open_external,
            quit_app,
            hide_main_window,
            set_ui_language,
            create_share_temp_dir,
            start_lan_share,
            stop_lan_share,
            initial_file,
            smoke_ready,
            smoke_file_opened,
            smoke_print_target,
            smoke_print_finished,
            update_target_mode,
            download_update,
            install_update
        ])
        .build(tauri::generate_context!())
        .expect("Mdleaf 启动失败");

    app.run(|app_handle, event| {
        // macOS 的 Finder 双击通过 RunEvent::Opened 传入文件，而不是 argv
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Opened { urls } = event {
            for url in urls {
                if let Ok(path) = url.to_file_path() {
                    if let Some(path) = shell::markdown_path(&path) {
                        app_handle
                            .state::<Grants>()
                            .grant_entry_file(Path::new(&path));
                        let _ = app_handle.emit("open-file", path);
                    }
                }
            }
        }
        #[cfg(not(target_os = "macos"))]
        {
            let _ = (app_handle, event);
        }
    });
}
