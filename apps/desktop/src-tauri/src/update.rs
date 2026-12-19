//! 应用内更新：下载更新文件到临时目录、校验大小与 SHA-256，然后交给后台脚本覆盖当前程序。
//!
//! - 便携版（当前目录没有 `uninstall.exe`）：退出后替换当前 exe 并重新启动；
//! - 安装版（NSIS 安装目录）：退出后以 `/S /UPDATE` 静默覆盖安装并重新启动。
//!
//! 更新源由构建期注入的 `MDLEAF_UPDATE_FEED_URL` 固定，Rust 侧会再次拉取并校验清单，
//! 只允许下载清单中声明的、比当前版本更高的同源 HTTPS 文件；页面脚本传入的地址、
//! 大小与 SHA-256 必须与清单完全一致才会下载，避免渲染层被控后变成任意代码执行。

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

use crate::{create_private_temp_file, unique_temp_name};

const MAX_UPDATE_BYTES: u64 = 256 * 1024 * 1024;
const MAX_MANIFEST_BYTES: usize = 256 * 1024;
const PROGRESS_INTERVAL: Duration = Duration::from_millis(120);

fn update_feed_url() -> &'static str {
    option_env!("MDLEAF_UPDATE_FEED_URL").unwrap_or("")
}

struct DownloadedUpdate {
    path: PathBuf,
    size: u64,
    sha256: String,
    kind: String,
}

#[derive(Default)]
pub(crate) struct UpdateDownload(Mutex<Option<DownloadedUpdate>>);

#[derive(Clone, Serialize)]
struct UpdateProgress {
    downloaded: u64,
    total: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct HttpsUrl {
    host: String,
    port: u16,
    path: String,
}

/// 解析并规范化 HTTPS 地址；拒绝 HTTP、userinfo、IPv6 字面量、空白控制字符与路径穿越。
fn parse_https_url(url: &str) -> Result<HttpsUrl, String> {
    if url.len() > 2048 || url.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("更新地址格式无效".to_string());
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
        None => (hostport, 443u16),
    };
    if host.is_empty()
        || !host
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
    {
        return Err("更新地址主机名无效".to_string());
    }
    if port == 0 {
        return Err("更新地址端口无效".to_string());
    }
    if !path.starts_with('/')
        || path.contains('#')
        || !path.chars().all(|c| c.is_ascii_graphic())
        || path
            .split('?')
            .next()
            .unwrap_or("")
            .split('/')
            .any(|segment| segment == "." || segment == "..")
    {
        return Err("更新地址路径无效".to_string());
    }
    Ok(HttpsUrl {
        host: host.to_ascii_lowercase(),
        port,
        path: path.to_string(),
    })
}

fn same_origin(left: &HttpsUrl, right: &HttpsUrl) -> bool {
    left.host == right.host && left.port == right.port
}

#[derive(Debug, Clone, Deserialize)]
struct ManifestAsset {
    name: String,
    url: String,
    size: u64,
    sha256: String,
}

#[derive(Debug, Deserialize)]
struct UpdateManifest {
    version: String,
    installer: ManifestAsset,
    #[serde(default)]
    portable: Option<ManifestAsset>,
}

#[derive(Debug, Clone)]
struct VerifiedAsset {
    url: String,
    size: u64,
    sha256: String,
}

struct ParsedManifest {
    version: String,
    installer: VerifiedAsset,
    portable: Option<VerifiedAsset>,
}

fn validate_manifest_asset(
    asset: &ManifestAsset,
    feed: &HttpsUrl,
) -> Result<VerifiedAsset, String> {
    let name = asset.name.trim();
    if name.is_empty() || name.len() > 200 || name.chars().any(char::is_control) {
        return Err("更新清单中的文件名称无效".to_string());
    }
    let url = asset.url.trim();
    let parsed = parse_https_url(url)?;
    if !same_origin(&parsed, feed) {
        return Err("更新清单中的文件地址不在更新服务域名下".to_string());
    }
    if asset.size == 0 || asset.size > MAX_UPDATE_BYTES {
        return Err("更新清单中的文件大小无效".to_string());
    }
    if asset.sha256.len() != 64 || !asset.sha256.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("更新清单中的文件校验值无效".to_string());
    }
    Ok(VerifiedAsset {
        url: url.to_string(),
        size: asset.size,
        sha256: asset.sha256.to_ascii_lowercase(),
    })
}

fn parse_version(input: &str) -> Option<(u64, u64, u64, Vec<String>)> {
    static VERSION_RE: LazyLock<regex::Regex> = LazyLock::new(|| {
        regex::Regex::new(r"^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$")
            .expect("版本号正则有效")
    });
    let captures = VERSION_RE.captures(input.trim())?;
    let major = captures.get(1)?.as_str().parse::<u64>().ok()?;
    let minor = captures.get(2)?.as_str().parse::<u64>().ok()?;
    let patch = captures.get(3)?.as_str().parse::<u64>().ok()?;
    let prerelease = captures
        .get(4)
        .map(|value| {
            value
                .as_str()
                .split('.')
                .filter(|part| !part.is_empty())
                .map(str::to_string)
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    Some((major, minor, patch, prerelease))
}

fn compare_numeric_identifiers(left: &str, right: &str) -> std::cmp::Ordering {
    let left = left.trim_start_matches('0');
    let right = right.trim_start_matches('0');
    left.len().cmp(&right.len()).then_with(|| left.cmp(right))
}

fn compare_versions(left: &str, right: &str) -> Option<std::cmp::Ordering> {
    use std::cmp::Ordering;
    let (left_major, left_minor, left_patch, left_pre) = parse_version(left)?;
    let (right_major, right_minor, right_patch, right_pre) = parse_version(right)?;
    let core = (left_major, left_minor, left_patch).cmp(&(right_major, right_minor, right_patch));
    if core != Ordering::Equal {
        return Some(core);
    }
    match (left_pre.is_empty(), right_pre.is_empty()) {
        (true, true) => Some(Ordering::Equal),
        (true, false) => Some(Ordering::Greater),
        (false, true) => Some(Ordering::Less),
        (false, false) => {
            let max_len = left_pre.len().max(right_pre.len());
            for index in 0..max_len {
                match (left_pre.get(index), right_pre.get(index)) {
                    (None, None) => return Some(Ordering::Equal),
                    (None, Some(_)) => return Some(Ordering::Less),
                    (Some(_), None) => return Some(Ordering::Greater),
                    (Some(a), Some(b)) => {
                        if a == b {
                            continue;
                        }
                        let a_numeric = a.chars().all(|c| c.is_ascii_digit());
                        let b_numeric = b.chars().all(|c| c.is_ascii_digit());
                        let ordering = match (a_numeric, b_numeric) {
                            (true, true) => compare_numeric_identifiers(a, b),
                            (true, false) => Ordering::Less,
                            (false, true) => Ordering::Greater,
                            (false, false) => a.as_str().cmp(b.as_str()),
                        };
                        if ordering != Ordering::Equal {
                            return Some(ordering);
                        }
                    }
                }
            }
            Some(Ordering::Equal)
        }
    }
}

fn version_is_newer(candidate: &str, current: &str) -> bool {
    matches!(
        compare_versions(candidate, current),
        Some(std::cmp::Ordering::Greater)
    )
}

fn parse_update_manifest(bytes: &[u8], feed_url: &str) -> Result<ParsedManifest, String> {
    if bytes.len() > MAX_MANIFEST_BYTES {
        return Err("更新清单过大".to_string());
    }
    let feed = parse_https_url(feed_url)?;
    let manifest: UpdateManifest =
        serde_json::from_slice(bytes).map_err(|_| "更新清单格式无效".to_string())?;
    if manifest.version.len() > 64 || parse_version(&manifest.version).is_none() {
        return Err("更新清单版本号无效".to_string());
    }
    let installer = validate_manifest_asset(&manifest.installer, &feed)?;
    // 与前端解析保持一致：可选的便携版条目无效时忽略，只使用安装包。
    let portable = manifest
        .portable
        .as_ref()
        .and_then(|asset| validate_manifest_asset(asset, &feed).ok());
    Ok(ParsedManifest {
        version: manifest.version,
        installer,
        portable,
    })
}

fn validate_download_request(url: &str, size: u64, sha256: &str) -> Result<HttpsUrl, String> {
    let parsed = parse_https_url(url)?;
    if size == 0 || size > MAX_UPDATE_BYTES {
        return Err("更新文件大小无效".to_string());
    }
    if sha256.len() != 64 || !sha256.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("更新文件校验值无效".to_string());
    }
    Ok(parsed)
}

/// 以 Rust 侧拉取到的受信清单为准，校验前端请求的资产确实是要安装的官方新版本文件。
fn resolve_verified_asset(
    feed_url: &str,
    manifest_bytes: &[u8],
    current_version: &str,
    mode: &str,
    requested_url: &str,
    requested_size: u64,
    requested_sha256: &str,
) -> Result<(VerifiedAsset, &'static str), String> {
    let requested = validate_download_request(requested_url, requested_size, requested_sha256)?;
    let feed = parse_https_url(feed_url)?;
    if !same_origin(&requested, &feed) {
        return Err("更新地址不在更新服务域名下".to_string());
    }
    let manifest = parse_update_manifest(manifest_bytes, feed_url)?;
    if !version_is_newer(&manifest.version, current_version) {
        return Err("更新清单版本不高于当前版本".to_string());
    }
    let (expected, kind) = if mode == "portable" {
        match manifest.portable.as_ref() {
            Some(portable) => (portable, "portable"),
            None => (&manifest.installer, "installer"),
        }
    } else {
        (&manifest.installer, "installer")
    };
    let expected_url = parse_https_url(&expected.url)?;
    if requested != expected_url {
        return Err("更新文件地址与更新清单不一致".to_string());
    }
    if requested_size != expected.size {
        return Err("更新文件大小与更新清单不一致".to_string());
    }
    if !requested_sha256.eq_ignore_ascii_case(&expected.sha256) {
        return Err("更新文件校验值与更新清单不一致".to_string());
    }
    Ok((expected.clone(), kind))
}

/// 当前可执行文件属于安装版还是便携版：安装目录里带 NSIS 生成的 `uninstall.exe`。
fn detect_update_mode() -> Result<String, String> {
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

#[tauri::command]
pub(crate) fn update_target_mode() -> Result<String, String> {
    detect_update_mode()
}

fn fetch_feed_manifest(feed_url: &str) -> Result<Vec<u8>, String> {
    let mut bytes = Vec::new();
    http_get_https(feed_url, MAX_MANIFEST_BYTES as u64, &mut |chunk| {
        bytes.extend_from_slice(chunk);
        Ok(())
    })?;
    Ok(bytes)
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
    let mut downloaded: u64 = 0;
    let mut last_emit = Instant::now();
    let result = {
        let mut on_chunk = |chunk: &[u8]| -> Result<(), String> {
            file.write_all(chunk)
                .map_err(|error| format!("写入更新文件失败: {error}"))?;
            downloaded += chunk.len() as u64;
            if downloaded >= expected_size || last_emit.elapsed() >= PROGRESS_INTERVAL {
                last_emit = Instant::now();
                let _ = app.emit(
                    "update-progress",
                    UpdateProgress {
                        downloaded,
                        total: expected_size,
                    },
                );
            }
            Ok(())
        };
        http_get_https(url, expected_size, &mut on_chunk)
    };
    if let Err(error) = result {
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
    let _ = app.emit(
        "update-progress",
        UpdateProgress {
            downloaded: actual_size,
            total: expected_size,
        },
    );
    Ok(path)
}

fn sha256_file(path: &Path) -> Result<String, String> {
    let bytes = fs::read(path).map_err(|error| format!("读取更新文件失败: {error}"))?;
    let mut hasher = Sha256::new();
    hasher.update(&bytes);
    Ok(hex_lower(&hasher.finalize()))
}

fn verify_downloaded_update(downloaded: &DownloadedUpdate) -> Result<(), String> {
    let actual_size = fs::metadata(&downloaded.path)
        .map_err(|_| "更新文件已丢失，请重新下载".to_string())?
        .len();
    if actual_size != downloaded.size {
        return Err("更新文件大小校验失败，请重新下载".to_string());
    }
    let actual_hash = sha256_file(&downloaded.path)?;
    if actual_hash != downloaded.sha256 {
        return Err("更新文件校验失败（SHA-256 不匹配），请重新下载".to_string());
    }
    Ok(())
}

#[tauri::command]
pub(crate) async fn download_update(
    app: AppHandle,
    url: String,
    size: u64,
    sha256: String,
) -> Result<(), String> {
    validate_download_request(&url, size, &sha256)?;
    let feed_url = update_feed_url().trim();
    if feed_url.is_empty() {
        return Err("当前版本未配置更新服务地址".to_string());
    }
    let feed_url = feed_url.to_string();
    let app_for_task = app.clone();
    let (path, verified, kind) = tauri::async_runtime::spawn_blocking(
        move || -> Result<(PathBuf, VerifiedAsset, &'static str), String> {
            let manifest_bytes = fetch_feed_manifest(&feed_url)?;
            let mode = detect_update_mode()?;
            let (verified, kind) = resolve_verified_asset(
                &feed_url,
                &manifest_bytes,
                env!("CARGO_PKG_VERSION"),
                &mode,
                &url,
                size,
                &sha256,
            )?;
            let path = download_update_file(
                &app_for_task,
                &verified.url,
                verified.size,
                &verified.sha256,
            )?;
            Ok((path, verified, kind))
        },
    )
    .await
    .map_err(|error| format!("更新下载任务失败: {error}"))??;

    let state = app.state::<UpdateDownload>();
    let mut guard = state.0.lock().map_err(|_| "更新状态不可用".to_string())?;
    if let Some(previous) = guard.replace(DownloadedUpdate {
        path,
        size: verified.size,
        sha256: verified.sha256,
        kind: kind.to_string(),
    }) {
        let _ = fs::remove_file(previous.path);
    }
    Ok(())
}

/// 启动后台脚本，等当前进程退出后替换/覆盖安装并重新启动应用。
#[tauri::command]
pub(crate) fn install_update(app: AppHandle, kind: String) -> Result<(), String> {
    if kind != "portable" && kind != "installer" {
        return Err("不支持的更新方式".to_string());
    }
    let downloaded = {
        let state = app.state::<UpdateDownload>();
        let mut guard = state.0.lock().map_err(|_| "更新状态不可用".to_string())?;
        let Some(current) = guard.as_ref() else {
            return Err("尚未下载更新文件".to_string());
        };
        if current.kind != kind {
            return Err("更新方式与已下载的更新文件不匹配".to_string());
        }
        if let Err(error) = verify_downloaded_update(current) {
            if let Some(previous) = guard.take() {
                let _ = fs::remove_file(previous.path);
            }
            return Err(error);
        }
        guard.take().ok_or_else(|| "尚未下载更新文件".to_string())?
    };
    let exe = std::env::current_exe().map_err(|error| format!("无法定位当前程序: {error}"))?;
    let script = build_apply_script(
        std::process::id(),
        &kind,
        &downloaded.path,
        &exe,
        &downloaded.sha256,
    );
    let result = spawn_hidden_powershell(&script);
    if result.is_err() {
        let _ = fs::remove_file(&downloaded.path);
    }
    result
}

fn ps_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "''"))
}

fn build_apply_script(pid: u32, kind: &str, source: &Path, target: &Path, sha256: &str) -> String {
    let source = ps_quote(&source.to_string_lossy());
    let target = ps_quote(&target.to_string_lossy());
    let sha256 = ps_quote(&sha256.to_ascii_lowercase());
    let wait_exit = format!(
        "$procId = {pid}\n$deadline = (Get-Date).AddSeconds(30)\nwhile ($null -ne (Get-Process -Id $procId -ErrorAction SilentlyContinue)) {{\n  if ((Get-Date) -ge $deadline) {{ exit 1 }}\n  Start-Sleep -Milliseconds 100\n}}"
    );
    let verify_hash = format!(
        "$actualHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $source).Hash.ToLowerInvariant()\nif ($actualHash -ne {sha256}) {{\n  Remove-Item -LiteralPath $source -Force -ErrorAction SilentlyContinue\n  exit 1\n}}"
    );
    if kind == "portable" {
        format!(
            "$ErrorActionPreference = 'Stop'\n{wait_exit}\n$source = {source}\n$target = {target}\n{verify_hash}\nfor ($attempt = 0; $attempt -lt 60; $attempt++) {{\n  try {{\n    Copy-Item -LiteralPath $source -Destination $target -Force -ErrorAction Stop\n    Start-Process -FilePath $target -ErrorAction Stop\n    Remove-Item -LiteralPath $source -Force -ErrorAction SilentlyContinue\n    exit 0\n  }} catch {{\n    Start-Sleep -Milliseconds 250\n  }}\n}}\nexit 1"
        )
    } else {
        format!(
            "$ErrorActionPreference = 'Stop'\n{wait_exit}\n$source = {source}\n$target = {target}\n{verify_hash}\ntry {{\n  $installer = Start-Process -FilePath $source -ArgumentList '/S', '/UPDATE' -PassThru -Wait -ErrorAction Stop\n  if ($installer.ExitCode -ne 0) {{ exit $installer.ExitCode }}\n  Remove-Item -LiteralPath $source -Force -ErrorAction SilentlyContinue\n  Start-Process -FilePath $target\n  exit 0\n}} catch {{\n  Remove-Item -LiteralPath $source -Force -ErrorAction SilentlyContinue\n  exit 1\n}}"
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
fn http_get_https<F>(url: &str, max_bytes: u64, on_chunk: &mut F) -> Result<(), String>
where
    F: FnMut(&[u8]) -> Result<(), String>,
{
    use std::ffi::c_void;
    use std::ptr;
    use windows_sys::Win32::Foundation::GetLastError;
    use windows_sys::Win32::Networking::WinHttp::{
        WinHttpCloseHandle, WinHttpConnect, WinHttpOpen, WinHttpOpenRequest, WinHttpQueryHeaders,
        WinHttpReadData, WinHttpReceiveResponse, WinHttpSendRequest, WinHttpSetTimeouts,
        WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, WINHTTP_FLAG_SECURE, WINHTTP_QUERY_FLAG_NUMBER,
        WINHTTP_QUERY_STATUS_CODE,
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

    let parsed = parse_https_url(url)?;
    let agent = wide("Mdleaf-Updater/1.0");
    let host_w = wide(&parsed.host);
    let path_w = wide(&parsed.path);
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

        let connect = WinHttpConnect(session.0, host_w.as_ptr(), parsed.port, 0);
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
        let mut total: u64 = 0;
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
            total += u64::from(read);
            if total > max_bytes {
                return Err("更新文件大小超出预期".to_string());
            }
            on_chunk(&buffer[..read as usize])?;
        }
    }
    Ok(())
}

#[cfg(not(target_os = "windows"))]
fn http_get_https<F>(_url: &str, _max_bytes: u64, _on_chunk: &mut F) -> Result<(), String>
where
    F: FnMut(&[u8]) -> Result<(), String>,
{
    Err("当前系统暂不支持应用内更新".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    const FEED: &str = "https://mdleaf.xinstarky.cn/updates/latest.json";

    fn manifest_json(version: &str, portable_url: Option<&str>) -> String {
        let sha = "a".repeat(64);
        let portable = match portable_url {
            Some(url) => format!(
                r#","portable":{{"name":"mdleaf-2.0.0.exe","url":"{url}","size":90,"sha256":"{sha}"}}"#
            ),
            None => String::new(),
        };
        format!(
            r#"{{"version":"{version}","releasedAt":"2026-01-01T00:00:00Z","notes":"","installer":{{"name":"mdleaf-setup.exe","url":"https://mdleaf.xinstarky.cn/updates/files/mdleaf-setup.exe","size":100,"sha256":"{sha}"}}{portable}}}"#
        )
    }

    #[test]
    fn parse_https_url_rules() {
        let parsed = parse_https_url("https://MDLEAF.xinstarky.cn/updates/files/a.exe").unwrap();
        assert_eq!(parsed.host, "mdleaf.xinstarky.cn");
        assert_eq!(parsed.port, 443);
        assert_eq!(parsed.path, "/updates/files/a.exe");
        assert!(parse_https_url("http://mdleaf.xinstarky.cn/a.exe").is_err());
        assert!(parse_https_url("https://user@mdleaf.xinstarky.cn/a.exe").is_err());
        assert!(parse_https_url("https://mdleaf.xinstarky.cn/a b.exe").is_err());
        assert!(parse_https_url("https://mdleaf.xinstarky.cn/../secret").is_err());
        assert!(parse_https_url("https://mdleaf.xinstarky.cn/a.exe#frag").is_err());
        assert!(parse_https_url("https://mdleaf.xinstarky.cn:0/a.exe").is_err());
        assert!(parse_https_url("https://mdleaf.xinstarky.cn:8443/a.exe")
            .map(|url| url.port == 8443)
            .unwrap_or(false));
    }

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
    fn version_comparison_rules() {
        assert!(version_is_newer("1.2.2", "1.2.1"));
        assert!(version_is_newer("v1.3.0", "1.2.9"));
        assert!(version_is_newer("2.0.0", "1.99.99"));
        assert!(version_is_newer("1.2.1", "1.2.1-beta.1"));
        assert!(!version_is_newer("1.2.1-beta.2", "1.2.1-beta.10"));
        assert!(version_is_newer("1.2.1-beta.10", "1.2.1-beta.2"));
        assert!(!version_is_newer("1.2.1", "1.2.1"));
        assert!(!version_is_newer("1.2.0", "1.2.1"));
        assert!(!version_is_newer("not-a-version", "1.2.1"));
        assert!(parse_version("v1.2.3+build.5").is_some());
    }

    #[test]
    fn resolves_only_manifest_declared_assets() {
        let sha = "A".repeat(64);
        let bytes = manifest_json(
            "2.0.0",
            Some("https://mdleaf.xinstarky.cn/updates/files/mdleaf-2.0.0.exe"),
        );
        let (asset, kind) = resolve_verified_asset(
            FEED,
            bytes.as_bytes(),
            "1.2.1",
            "portable",
            "https://mdleaf.xinstarky.cn/updates/files/mdleaf-2.0.0.exe",
            90,
            &sha,
        )
        .expect("portable asset");
        assert_eq!(kind, "portable");
        assert_eq!(asset.size, 90);

        let (asset, kind) = resolve_verified_asset(
            FEED,
            bytes.as_bytes(),
            "1.2.1",
            "installed",
            "https://mdleaf.xinstarky.cn/updates/files/mdleaf-setup.exe",
            100,
            &sha,
        )
        .expect("installer asset");
        assert_eq!(kind, "installer");
        assert_eq!(asset.size, 100);

        // 便携模式但清单没有 portable：回退到安装包。
        let no_portable = manifest_json("2.0.0", None);
        let (_, kind) = resolve_verified_asset(
            FEED,
            no_portable.as_bytes(),
            "1.2.1",
            "portable",
            "https://mdleaf.xinstarky.cn/updates/files/mdleaf-setup.exe",
            100,
            &sha,
        )
        .expect("fallback installer");
        assert_eq!(kind, "installer");
    }

    #[test]
    fn rejects_untrusted_or_mismatched_update_requests() {
        let sha = "A".repeat(64);
        let portable_url = "https://mdleaf.xinstarky.cn/updates/files/mdleaf-2.0.0.exe";
        let bytes = manifest_json("2.0.0", Some(portable_url));
        let cases = [
            // 页面请求任意第三方地址
            (
                "https://evil.example/mdleaf.exe",
                90u64,
                sha.clone(),
                "1.2.1",
                "portable",
            ),
            // 同源但不在清单内
            (
                "https://mdleaf.xinstarky.cn/updates/files/other.exe",
                90,
                sha.clone(),
                "1.2.1",
                "portable",
            ),
            // 大小被篡改
            (portable_url, 91, sha.clone(), "1.2.1", "portable"),
            // 哈希被篡改
            (portable_url, 90, "b".repeat(64), "1.2.1", "portable"),
            // 不是更高版本
            (portable_url, 90, sha.clone(), "2.0.0", "portable"),
            (portable_url, 90, sha.clone(), "2.1.0", "portable"),
            // 便携模式不能要求安装包（清单里是 portable 资产）
            (
                "https://mdleaf.xinstarky.cn/updates/files/mdleaf-setup.exe",
                100,
                sha.clone(),
                "1.2.1",
                "portable",
            ),
            // HTTP 地址
            (
                "http://mdleaf.xinstarky.cn/updates/files/mdleaf-2.0.0.exe",
                90,
                sha.clone(),
                "1.2.1",
                "portable",
            ),
            // 不同源端口
            (
                "https://mdleaf.xinstarky.cn:8443/updates/files/mdleaf-2.0.0.exe",
                90,
                sha.clone(),
                "1.2.1",
                "portable",
            ),
        ];
        for (url, size, hash, current, mode) in cases {
            assert!(
                resolve_verified_asset(FEED, bytes.as_bytes(), current, mode, url, size, &hash)
                    .is_err(),
                "应拒绝未通过校验的更新请求: {url}"
            );
        }
    }

    #[test]
    fn rejects_external_asset_in_manifest() {
        let sha = "A".repeat(64);
        let bytes = format!(
            r#"{{"version":"2.0.0","installer":{{"name":"setup.exe","url":"https://evil.example/setup.exe","size":100,"sha256":"{sha}"}}}}"#
        );
        assert!(parse_update_manifest(bytes.as_bytes(), FEED).is_err());
        let bad_portable = manifest_json("2.0.0", Some("https://evil.example/mdleaf.exe"));
        let parsed = parse_update_manifest(bad_portable.as_bytes(), FEED).expect("installer valid");
        assert!(parsed.portable.is_none());
    }

    #[test]
    fn apply_script_quotes_and_modes() {
        let script = build_apply_script(
            42,
            "portable",
            Path::new("C:\\tmp\\a'b.exe"),
            Path::new("D:\\mdleaf.exe"),
            "ABCDEF",
        );
        assert!(script.contains("$procId = 42"));
        assert!(script.contains("'C:\\tmp\\a''b.exe'"));
        assert!(script.contains("'D:\\mdleaf.exe'"));
        assert!(script.contains("Copy-Item"));
        assert!(script.contains("Get-FileHash -Algorithm SHA256"));
        assert!(script.contains("'abcdef'"));
        let installer = build_apply_script(
            7,
            "installer",
            Path::new("C:\\tmp\\setup.exe"),
            Path::new("D:\\mdleaf.exe"),
            "ABCDEF",
        );
        assert!(installer.contains("'/S', '/UPDATE'"));
        assert!(installer.contains("Start-Process -FilePath $source"));
        assert!(installer.contains("Get-FileHash -Algorithm SHA256"));
    }

    #[test]
    #[ignore = "需要访问更新服务器"]
    fn winhttp_download_smoke() {
        let bytes = fetch_feed_manifest("https://mdleaf.xinstarky.cn/updates/latest.json")
            .expect("download latest.json");
        assert!(!bytes.is_empty());
    }

    #[test]
    fn hex_lower_outputs_lowercase() {
        assert_eq!(hex_lower(&[0, 15, 16, 255]), "000f10ff");
    }
}
