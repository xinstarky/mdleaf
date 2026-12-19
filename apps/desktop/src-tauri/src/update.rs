//! 应用内更新：下载更新文件到临时目录、校验大小与 SHA-256，然后交给后台脚本覆盖当前程序。
//!
//! - 便携版（当前目录没有 `uninstall.exe`）：退出后替换当前 exe 并重新启动；
//! - 安装版（NSIS 安装目录）：退出后以 `/S /UPDATE` 静默覆盖安装并重新启动。
//!
//! 更新文件只接受 HTTPS 地址，必须与清单声明的大小、SHA-256 完全一致才会执行。

use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

use crate::{create_private_temp_file, unique_temp_name};

const MAX_UPDATE_BYTES: u64 = 256 * 1024 * 1024;
const PROGRESS_INTERVAL: Duration = Duration::from_millis(120);

#[derive(Default)]
pub(crate) struct UpdateDownload(Mutex<Option<PathBuf>>);

#[derive(Clone, Serialize)]
struct UpdateProgress {
    downloaded: u64,
    total: u64,
}

/// 当前可执行文件属于安装版还是便携版：安装目录里带 NSIS 生成的 `uninstall.exe`。
#[tauri::command]
pub(crate) fn update_target_mode() -> Result<String, String> {
    let exe = std::env::current_exe().map_err(|error| format!("无法定位当前程序: {error}"))?;
    let dir = exe
        .parent()
        .ok_or_else(|| "无法定位当前程序所在目录".to_string())?;
    let installed = fs::read_dir(dir)
        .map(|entries| {
            entries.flatten().any(|entry| {
                entry
                    .file_name()
                    .to_string_lossy()
                    .eq_ignore_ascii_case("uninstall.exe")
            })
        })
        .unwrap_or(false);
    Ok(if installed { "installed" } else { "portable" }.to_string())
}

fn validate_download_request(url: &str, size: u64, sha256: &str) -> Result<(), String> {
    if !url.starts_with("https://") {
        return Err("更新地址必须使用 HTTPS".to_string());
    }
    if url.len() > 2048 || url.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("更新地址格式无效".to_string());
    }
    if size == 0 || size > MAX_UPDATE_BYTES {
        return Err("更新文件大小无效".to_string());
    }
    if sha256.len() != 64 || !sha256.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("更新文件校验值无效".to_string());
    }
    Ok(())
}

fn hex_lower(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        use std::fmt::Write as _;
        let _ = write!(&mut out, "{byte:02x}");
    }
    out
}

/// 下载并校验更新文件；失败时不保留残缺文件。
fn download_update_file(
    app: &AppHandle,
    url: &str,
    expected_size: u64,
    expected_sha256: &str,
) -> Result<PathBuf, String> {
    let path = unique_temp_name("mdleaf-update", ".exe");
    let mut file =
        create_private_temp_file(&path).map_err(|error| format!("无法创建临时文件: {error}"))?;
    let mut last_emit = Instant::now() - PROGRESS_INTERVAL;
    let mut on_progress = |downloaded: u64, total: u64| {
        if downloaded >= total || last_emit.elapsed() >= PROGRESS_INTERVAL {
            last_emit = Instant::now();
            let _ = app.emit("update-progress", UpdateProgress { downloaded, total });
        }
    };
    let download_result = download_https(url, expected_size, &mut file, &mut on_progress);
    if let Err(error) = download_result {
        drop(file);
        let _ = fs::remove_file(&path);
        return Err(error);
    }
    if let Err(error) = file.flush() {
        drop(file);
        let _ = fs::remove_file(&path);
        return Err(format!("写入更新文件失败: {error}"));
    }
    drop(file);

    let actual_size = match fs::metadata(&path) {
        Ok(metadata) => metadata.len(),
        Err(error) => {
            let _ = fs::remove_file(&path);
            return Err(format!("无法读取更新文件: {error}"));
        }
    };
    if actual_size != expected_size {
        let _ = fs::remove_file(&path);
        return Err(format!(
            "更新文件大小不一致（期望 {expected_size} 字节，实际 {actual_size} 字节）"
        ));
    }

    let actual_hash = match sha256_file(&path) {
        Ok(hash) => hash,
        Err(error) => {
            let _ = fs::remove_file(&path);
            return Err(error);
        }
    };
    if actual_hash != expected_sha256.to_ascii_lowercase() {
        let _ = fs::remove_file(&path);
        return Err("更新文件校验失败（SHA-256 不匹配）".to_string());
    }
    on_progress(actual_size, expected_size);
    Ok(path)
}

fn sha256_file(path: &Path) -> Result<String, String> {
    let bytes = fs::read(path).map_err(|error| format!("读取更新文件失败: {error}"))?;
    let mut hasher = Sha256::new();
    hasher.update(&bytes);
    Ok(hex_lower(&hasher.finalize()))
}

#[tauri::command]
pub(crate) async fn download_update(
    app: AppHandle,
    url: String,
    size: u64,
    sha256: String,
) -> Result<(), String> {
    validate_download_request(&url, size, &sha256)?;
    let app_for_task = app.clone();
    let path = tauri::async_runtime::spawn_blocking(move || {
        download_update_file(&app_for_task, &url, size, &sha256)
    })
    .await
    .map_err(|error| format!("更新下载任务失败: {error}"))??;

    let state = app.state::<UpdateDownload>();
    let mut guard = state.0.lock().map_err(|_| "更新状态不可用".to_string())?;
    if let Some(previous) = guard.replace(path) {
        let _ = fs::remove_file(previous);
    }
    Ok(())
}

/// 启动后台脚本，等当前进程退出后替换/覆盖安装并重新启动应用。
#[tauri::command]
pub(crate) fn install_update(app: AppHandle, kind: String) -> Result<(), String> {
    if kind != "portable" && kind != "installer" {
        return Err("不支持的更新方式".to_string());
    }
    let path = {
        let state = app.state::<UpdateDownload>();
        let mut guard = state.0.lock().map_err(|_| "更新状态不可用".to_string())?;
        guard.take().ok_or_else(|| "尚未下载更新文件".to_string())?
    };
    let exe = std::env::current_exe().map_err(|error| format!("无法定位当前程序: {error}"))?;
    let script = build_apply_script(std::process::id(), &kind, &path, &exe);
    let result = spawn_hidden_powershell(&script);
    if result.is_err() {
        let _ = fs::remove_file(&path);
    }
    result
}

fn ps_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "''"))
}

fn build_apply_script(pid: u32, kind: &str, source: &Path, target: &Path) -> String {
    let source = ps_quote(&source.to_string_lossy());
    let target = ps_quote(&target.to_string_lossy());
    let wait_exit = format!(
        "$procId = {pid}\n$deadline = (Get-Date).AddSeconds(30)\nwhile ($null -ne (Get-Process -Id $procId -ErrorAction SilentlyContinue)) {{\n  if ((Get-Date) -ge $deadline) {{ exit 1 }}\n  Start-Sleep -Milliseconds 100\n}}"
    );
    if kind == "portable" {
        format!(
            "$ErrorActionPreference = 'Stop'\n{wait_exit}\n$source = {source}\n$target = {target}\nfor ($attempt = 0; $attempt -lt 60; $attempt++) {{\n  try {{\n    Copy-Item -LiteralPath $source -Destination $target -Force -ErrorAction Stop\n    Start-Process -FilePath $target\n    exit 0\n  }} catch {{\n    Start-Sleep -Milliseconds 250\n  }}\n}}\nexit 1"
        )
    } else {
        format!(
            "$ErrorActionPreference = 'Stop'\n{wait_exit}\n$source = {source}\n$target = {target}\ntry {{\n  $installer = Start-Process -FilePath $source -ArgumentList '/S', '/UPDATE' -PassThru -Wait -ErrorAction Stop\n  if ($installer.ExitCode -ne 0) {{ exit $installer.ExitCode }}\n  Remove-Item -LiteralPath $source -Force -ErrorAction SilentlyContinue\n  Start-Process -FilePath $target\n  exit 0\n}} catch {{\n  Remove-Item -LiteralPath $source -Force -ErrorAction SilentlyContinue\n  exit 1\n}}"
        )
    }
}

fn spawn_hidden_powershell(script: &str) -> Result<(), String> {
    use base64::Engine as _;
    let mut utf16 = Vec::with_capacity(script.len() * 2);
    for unit in script.encode_utf16() {
        utf16.extend_from_slice(&unit.to_le_bytes());
    }
    let encoded = base64::engine::general_purpose::STANDARD.encode(utf16);
    let mut command = Command::new("powershell.exe");
    command.args([
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-WindowStyle",
        "Hidden",
        "-EncodedCommand",
        &encoded,
    ]);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt as _;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map(|_| ())
        .map_err(|error| format!("无法启动更新程序: {error}"))
}

#[cfg(target_os = "windows")]
fn download_https<F>(
    url: &str,
    expected_size: u64,
    out: &mut fs::File,
    progress: &mut F,
) -> Result<(), String>
where
    F: FnMut(u64, u64),
{
    use std::ffi::c_void;
    use std::ptr;
    use windows_sys::Win32::Foundation::GetLastError;
    use windows_sys::Win32::Networking::WinHttp::{
        WinHttpCloseHandle, WinHttpConnect, WinHttpOpen, WinHttpOpenRequest, WinHttpQueryHeaders,
        WinHttpReadData, WinHttpReceiveResponse, WinHttpSendRequest, WinHttpSetTimeouts,
        INTERNET_DEFAULT_HTTPS_PORT, WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, WINHTTP_FLAG_SECURE,
        WINHTTP_QUERY_FLAG_NUMBER, WINHTTP_QUERY_STATUS_CODE,
    };

    struct Handle(*mut c_void);
    impl Drop for Handle {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe {
                    WinHttpCloseHandle(self.0);
                }
            }
        }
    }

    fn wide(value: &str) -> Vec<u16> {
        value.encode_utf16().chain(std::iter::once(0)).collect()
    }

    fn last_error(context: &str) -> String {
        let code = unsafe { GetLastError() };
        format!("{context}（错误码 {code}）")
    }

    let rest = url
        .strip_prefix("https://")
        .ok_or_else(|| "更新地址必须使用 HTTPS".to_string())?;
    let (hostport, path) = match rest.find('/') {
        Some(index) => (&rest[..index], &rest[index..]),
        None => (rest, "/"),
    };
    if hostport.is_empty() || hostport.contains('@') || hostport.contains('[') {
        return Err("更新地址格式无效".to_string());
    }
    let (host, port) = match hostport.rsplit_once(':') {
        Some((host, port)) => {
            let port = port
                .parse::<u16>()
                .map_err(|_| "更新地址端口无效".to_string())?;
            (host, port)
        }
        None => (hostport, INTERNET_DEFAULT_HTTPS_PORT),
    };
    if host.is_empty()
        || !host
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
    {
        return Err("更新地址主机名无效".to_string());
    }
    if path.is_empty() || !path.chars().all(|c| c.is_ascii_graphic()) {
        return Err("更新地址路径无效".to_string());
    }

    let agent = wide("Mdleaf-Updater/1.0");
    let host_w = wide(host);
    let path_w = wide(path);
    let verb_w = wide("GET");

    unsafe {
        let session = WinHttpOpen(
            agent.as_ptr(),
            WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
            ptr::null(),
            ptr::null(),
            0,
        );
        if session.is_null() {
            return Err(last_error("无法初始化网络会话"));
        }
        let session = Handle(session);
        WinHttpSetTimeouts(session.0, 10_000, 15_000, 15_000, 60_000);

        let connect = WinHttpConnect(session.0, host_w.as_ptr(), port, 0);
        if connect.is_null() {
            return Err(last_error("无法连接更新服务器"));
        }
        let connect = Handle(connect);

        let request = WinHttpOpenRequest(
            connect.0,
            verb_w.as_ptr(),
            path_w.as_ptr(),
            ptr::null(),
            ptr::null(),
            ptr::null(),
            WINHTTP_FLAG_SECURE,
        );
        if request.is_null() {
            return Err(last_error("无法创建更新请求"));
        }
        let request = Handle(request);

        if WinHttpSendRequest(request.0, ptr::null(), 0, ptr::null(), 0, 0, 0) == 0 {
            return Err(last_error("无法发送更新请求"));
        }
        if WinHttpReceiveResponse(request.0, ptr::null_mut()) == 0 {
            return Err(last_error("无法接收更新响应"));
        }

        let mut status: u32 = 0;
        let mut status_len = std::mem::size_of::<u32>() as u32;
        if WinHttpQueryHeaders(
            request.0,
            WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
            ptr::null(),
            (&mut status as *mut u32).cast(),
            &mut status_len,
            ptr::null_mut(),
        ) == 0
        {
            return Err(last_error("无法读取更新响应状态"));
        }
        if status != 200 {
            return Err(format!("更新服务器返回 HTTP {status}"));
        }

        let mut buffer = vec![0u8; 64 * 1024];
        let mut downloaded: u64 = 0;
        loop {
            let mut read: u32 = 0;
            if WinHttpReadData(
                request.0,
                buffer.as_mut_ptr().cast(),
                buffer.len() as u32,
                &mut read,
            ) == 0
            {
                return Err(last_error("下载更新文件中断"));
            }
            if read == 0 {
                break;
            }
            downloaded += u64::from(read);
            if downloaded > expected_size {
                return Err("更新文件大小超出预期".to_string());
            }
            out.write_all(&buffer[..read as usize])
                .map_err(|error| format!("写入更新文件失败: {error}"))?;
            progress(downloaded, expected_size);
        }
    }
    Ok(())
}

#[cfg(not(target_os = "windows"))]
fn download_https<F>(
    _url: &str,
    _expected_size: u64,
    _out: &mut fs::File,
    _progress: &mut F,
) -> Result<(), String>
where
    F: FnMut(u64, u64),
{
    Err("当前系统暂不支持应用内更新".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validate_download_request_rules() {
        let sha = "A".repeat(64);
        assert!(validate_download_request(
            "https://mdleaf.xinstarky.cn/updates/files/a.exe",
            10,
            &sha
        )
        .is_ok());
        assert!(validate_download_request(
            "http://mdleaf.xinstarky.cn/updates/files/a.exe",
            10,
            &sha
        )
        .is_err());
        assert!(
            validate_download_request("https://mdleaf.xinstarky.cn/a b.exe", 10, &sha).is_err()
        );
        assert!(validate_download_request(
            "https://mdleaf.xinstarky.cn/updates/files/a.exe",
            0,
            &sha
        )
        .is_err());
        assert!(validate_download_request(
            "https://mdleaf.xinstarky.cn/updates/files/a.exe",
            MAX_UPDATE_BYTES + 1,
            &sha
        )
        .is_err());
        assert!(validate_download_request(
            "https://mdleaf.xinstarky.cn/updates/files/a.exe",
            10,
            "abc"
        )
        .is_err());
        assert!(validate_download_request(
            "https://mdleaf.xinstarky.cn/updates/files/a.exe",
            10,
            &"g".repeat(64)
        )
        .is_err());
    }

    #[test]
    fn apply_script_quotes_and_modes() {
        let script = build_apply_script(
            42,
            "portable",
            Path::new("C:\\tmp\\a'b.exe"),
            Path::new("D:\\mdleaf.exe"),
        );
        assert!(script.contains("$procId = 42"));
        assert!(script.contains("'C:\\tmp\\a''b.exe'"));
        assert!(script.contains("'D:\\mdleaf.exe'"));
        assert!(script.contains("Copy-Item"));
        let installer = build_apply_script(
            7,
            "installer",
            Path::new("C:\\tmp\\setup.exe"),
            Path::new("D:\\mdleaf.exe"),
        );
        assert!(installer.contains("'/S', '/UPDATE'"));
        assert!(installer.contains("Start-Process -FilePath $source"));
    }

    #[test]
    #[ignore = "需要访问更新服务器"]
    fn winhttp_download_smoke() {
        let path = unique_temp_name("mdleaf-update-smoke", ".json");
        let mut file = create_private_temp_file(&path).expect("temp file");
        let result = download_https(
            "https://mdleaf.xinstarky.cn/updates/latest.json",
            1024 * 1024,
            &mut file,
            &mut |_, _| {},
        );
        let _ = fs::remove_file(&path);
        result.expect("download latest.json");
    }

    #[test]
    fn hex_lower_outputs_lowercase() {
        assert_eq!(hex_lower(&[0, 15, 16, 255]), "000f10ff");
    }
}
