//! 局域网静态文件分享：仅允许分享应用自己创建的临时目录，按请求路径做目录逃逸校验。

use std::fs;
use std::io::{ErrorKind, Read, Write};
use std::net::{TcpListener, TcpStream, UdpSocket};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use base64::Engine as _;

use crate::{comparable, create_private_temp_dir, too_broad, unique_temp_name, Grants};

/* ---------------- 局域网静态分享 ---------------- */

const SHARE_ACCESS_TOKEN_BYTES: usize = 32;
pub(crate) const SHARE_MAX_CONNECTIONS: usize = 8;
const SHARE_READ_TIMEOUT_MS: u64 = 750;
const SHARE_REQUEST_TOTAL_MS: u64 = 2000;
const SHARE_MAX_REQUEST_BYTES: usize = 16 * 1024;

pub(crate) struct ShareState {
    stop: Arc<AtomicBool>,
    port: u16,
}

pub(crate) struct ShareServer(pub(crate) Mutex<Option<ShareState>>);

pub(crate) fn generate_share_access_token() -> Result<String, String> {
    let mut bytes = [0u8; SHARE_ACCESS_TOKEN_BYTES];
    getrandom::fill(&mut bytes).map_err(|error| format!("无法生成分享访问令牌：{error}"))?;
    Ok(base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes))
}

fn constant_time_token_eq(candidate: &str, expected: &str) -> bool {
    let candidate_bytes = candidate.as_bytes();
    let expected_bytes = expected.as_bytes();
    if candidate_bytes.len() != expected_bytes.len() {
        return false;
    }
    candidate_bytes
        .iter()
        .zip(expected_bytes)
        .fold(0u8, |difference, (left, right)| difference | (left ^ right))
        == 0
}

fn authorized_share_target<'a>(target: &'a str, access_token: &str) -> Option<(&'a str, bool)> {
    let path = target.split(['?', '#']).next().unwrap_or("");
    let without_leading = path.strip_prefix('/')?;
    let (candidate, suffix) = match without_leading.split_once('/') {
        Some((candidate, suffix)) => (candidate, Some(suffix)),
        None => (without_leading, None),
    };
    if !constant_time_token_eq(candidate, access_token) {
        return None;
    }
    let Some(suffix) = suffix else {
        return Some(("/", true));
    };
    Some((&path[path.len() - suffix.len() - 1..], false))
}

pub(crate) struct ShareConnectionPermit {
    active: Arc<AtomicUsize>,
}

impl Drop for ShareConnectionPermit {
    fn drop(&mut self) {
        self.active.fetch_sub(1, Ordering::AcqRel);
    }
}

pub(crate) fn acquire_share_connection(active: &Arc<AtomicUsize>) -> Option<ShareConnectionPermit> {
    active
        .fetch_update(Ordering::AcqRel, Ordering::Acquire, |current| {
            (current < SHARE_MAX_CONNECTIONS).then_some(current + 1)
        })
        .ok()
        .map(|_| ShareConnectionPermit {
            active: Arc::clone(active),
        })
}

pub(crate) fn share_mime_type(path: &Path) -> &'static str {
    let extension = path
        .extension()
        .and_then(|value| value.to_str())
        .map(str::to_ascii_lowercase)
        .unwrap_or_default();
    match extension.as_str() {
        "html" | "htm" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "js" => "application/javascript; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "ico" => "image/x-icon",
        "txt" => "text/plain; charset=utf-8",
        "woff2" => "font/woff2",
        _ => "application/octet-stream",
    }
}

pub(crate) fn decode_url_path(raw: &str) -> Option<String> {
    let bytes = raw.as_bytes();
    let mut decoded: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        let byte = bytes[index];
        if byte == b'%' && index + 2 < bytes.len() {
            let high = (bytes[index + 1] as char).to_digit(16);
            let low = (bytes[index + 2] as char).to_digit(16);
            if let (Some(high), Some(low)) = (high, low) {
                decoded.push(((high << 4) | low) as u8);
                index += 3;
                continue;
            }
        }
        decoded.push(byte);
        index += 1;
    }
    if decoded.contains(&0) {
        return None;
    }
    String::from_utf8(decoded).ok()
}

pub(crate) fn resolve_share_file(root: &Path, raw_path: &str) -> Result<PathBuf, u16> {
    let without_query = raw_path.split(['?', '#']).next().unwrap_or("");
    let decoded = decode_url_path(without_query).ok_or(403u16)?;
    if decoded.contains('\\') {
        return Err(403);
    }
    let canonical_root = root.canonicalize().map_err(|_| 404u16)?;
    let mut candidate = canonical_root.clone();
    for segment in decoded.split('/') {
        if segment.is_empty() || segment == "." {
            continue;
        }
        if segment == ".." {
            return Err(403);
        }
        candidate.push(segment);
    }
    let canonical = candidate.canonicalize().map_err(|_| 404u16)?;
    if !canonical.starts_with(&canonical_root) {
        return Err(403);
    }
    if canonical.is_file() {
        return Ok(canonical);
    }
    if canonical.is_dir() {
        let canonical_index = canonical
            .join("index.html")
            .canonicalize()
            .map_err(|_| 404u16)?;
        if !canonical_index.starts_with(&canonical_root) {
            return Err(403);
        }
        if canonical_index.is_file() {
            return Ok(canonical_index);
        }
    }
    Err(404)
}

pub(crate) fn share_response(
    status: u16,
    reason: &str,
    content_type: &str,
    body: &[u8],
    include_body: bool,
) -> Vec<u8> {
    // 分享内容来自导出的 HTML/SVG，加上严格 CSP 与 nosniff，
    // 即使文件里混入脚本或外链也不会在查看者的浏览器里执行。
    let mut response = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\nContent-Security-Policy: default-src 'none'; img-src 'self' data: blob: https: http:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'\r\nConnection: close\r\n\r\n",
        body.len()
    )
    .into_bytes();
    if include_body {
        response.extend_from_slice(body);
    }
    response
}

fn share_directory_redirect(access_token: &str) -> Vec<u8> {
    format!(
        "HTTP/1.1 308 Permanent Redirect\r\nLocation: /{access_token}/\r\nContent-Length: 0\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n\r\n"
    )
    .into_bytes()
}

fn build_share_response_impl(root: &Path, access_token: Option<&str>, request: &[u8]) -> Vec<u8> {
    let line_end = request
        .windows(2)
        .position(|window| window == b"\r\n")
        .or_else(|| request.iter().position(|&byte| byte == b'\n'))
        .unwrap_or(request.len());
    let line = String::from_utf8_lossy(&request[..line_end]);
    let mut parts = line.split_whitespace();
    let (Some(method), Some(target)) = (parts.next(), parts.next()) else {
        return share_response(
            400,
            "Bad Request",
            "text/plain; charset=utf-8",
            b"Bad Request",
            true,
        );
    };
    let include_body = method != "HEAD";
    if method != "GET" && method != "HEAD" {
        return share_response(
            405,
            "Method Not Allowed",
            "text/plain; charset=utf-8",
            b"Method Not Allowed",
            include_body,
        );
    }
    let (resolved_target, needs_directory_slash) = match access_token {
        Some(expected) => match authorized_share_target(target, expected) {
            Some(authorized) => authorized,
            None => {
                return share_response(
                    401,
                    "Unauthorized",
                    "text/plain; charset=utf-8",
                    b"Unauthorized",
                    include_body,
                );
            }
        },
        None => (target, false),
    };
    if needs_directory_slash {
        return share_directory_redirect(access_token.unwrap_or_default());
    }
    let file = match resolve_share_file(root, resolved_target) {
        Ok(path) => path,
        Err(status) => {
            let (reason, body): (&str, &[u8]) = match status {
                403 => ("Forbidden", b"Forbidden"),
                _ => ("Not Found", b"Not Found"),
            };
            return share_response(
                status,
                reason,
                "text/plain; charset=utf-8",
                body,
                include_body,
            );
        }
    };
    let bytes = match fs::read(&file) {
        Ok(bytes) => bytes,
        Err(_) => {
            return share_response(
                404,
                "Not Found",
                "text/plain; charset=utf-8",
                b"Not Found",
                include_body,
            );
        }
    };
    share_response(200, "OK", share_mime_type(&file), &bytes, include_body)
}

#[cfg(test)]
pub(crate) fn build_share_response(root: &Path, request: &[u8]) -> Vec<u8> {
    build_share_response_impl(root, None, request)
}

pub(crate) fn build_authenticated_share_response(
    root: &Path,
    access_token: &str,
    request: &[u8],
) -> Vec<u8> {
    build_share_response_impl(root, Some(access_token), request)
}

pub(crate) fn local_lan_ip() -> Option<String> {
    let socket = UdpSocket::bind("0.0.0.0:0").ok()?;
    // 使用 RFC 5737 文档保留地址做路由探测；UDP connect 不发送任何数据包
    socket.connect("192.0.2.1:80").ok()?;
    let ip = socket.local_addr().ok()?.ip();
    if ip.is_unspecified() {
        return None;
    }
    Some(ip.to_string())
}

/// 分享临时目录必须是临时目录直接子级、命名符合 `mdleaf-share-*` 且不是链接，
/// 防止渲染进程借 `start_lan_share` 把任意已授权目录（例如拖入文件的只读父目录）暴露到局域网。
pub(crate) fn is_share_temp_root(canonical_root: &Path) -> bool {
    let Ok(temp_root) = std::env::temp_dir().canonicalize() else {
        return false;
    };
    if canonical_root.parent().map(comparable) != Some(comparable(&temp_root)) {
        return false;
    }
    let Some(name) = canonical_root.file_name().and_then(|value| value.to_str()) else {
        return false;
    };
    name.starts_with("mdleaf-share-")
}

#[tauri::command]
pub(crate) fn create_share_temp_dir(grants: tauri::State<'_, Grants>) -> Result<String, String> {
    let temp_root = std::env::temp_dir()
        .canonicalize()
        .map_err(|error| error.to_string())?;
    let mut created: Option<PathBuf> = None;
    for _ in 0..32 {
        let candidate = unique_temp_name("mdleaf-share", "");
        match create_private_temp_dir(&candidate) {
            Ok(()) => {
                created = Some(candidate);
                break;
            }
            Err(error) if error.kind() == ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(error.to_string()),
        }
    }
    let dir = created.ok_or_else(|| "无法创建分享临时目录".to_string())?;
    let canonical = dir.canonicalize().map_err(|error| error.to_string())?;
    let inside_temp = canonical.parent().map(comparable) == Some(comparable(&temp_root));
    if !inside_temp || !canonical.is_dir() || too_broad(&canonical) {
        let _ = fs::remove_dir_all(&dir);
        return Err("分享临时目录路径异常".to_string());
    }
    let _ = grants.grant_dir(canonical.clone());
    Ok(canonical.to_string_lossy().into_owned())
}

#[derive(Debug, serde::Serialize)]
pub(crate) struct LanShareInfo {
    pub(crate) url: String,
    pub(crate) local_url: String,
    pub(crate) port: u16,
}

fn handle_share_connection(
    mut stream: TcpStream,
    root: PathBuf,
    access_token: String,
    stop: Arc<AtomicBool>,
) {
    let _ = stream.set_read_timeout(Some(Duration::from_millis(SHARE_READ_TIMEOUT_MS)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(SHARE_READ_TIMEOUT_MS)));
    let mut request = Vec::new();
    let mut chunk = [0u8; 2048];
    let read_deadline = Instant::now() + Duration::from_millis(SHARE_REQUEST_TOTAL_MS);
    loop {
        if Instant::now() >= read_deadline {
            break;
        }
        match stream.read(&mut chunk) {
            Ok(0) => break,
            Ok(read) => {
                request.extend_from_slice(&chunk[..read]);
                if request.len() >= SHARE_MAX_REQUEST_BYTES {
                    request.truncate(SHARE_MAX_REQUEST_BYTES);
                    break;
                }
                if request.windows(4).any(|window| window == b"\r\n\r\n") {
                    break;
                }
            }
            Err(_) => break,
        }
    }
    if !request.is_empty() && !stop.load(Ordering::Acquire) {
        let response = build_authenticated_share_response(&root, &access_token, &request);
        let _ = stream.write_all(&response);
        let _ = stream.flush();
    }
}

#[tauri::command]
pub(crate) fn start_lan_share(
    root: String,
    grants: tauri::State<'_, Grants>,
    share: tauri::State<'_, ShareServer>,
) -> Result<LanShareInfo, String> {
    let raw = PathBuf::from(&root);
    if crate::is_remote_or_device_path(&raw) {
        return Err(format!("{}: 不支持网络或设备路径", raw.display()));
    }
    let canonical_root = raw
        .canonicalize()
        .map_err(|error| format!("{}: {error}", raw.display()))?;
    if !canonical_root.is_dir() {
        return Err(format!("{}: 不是文件夹", canonical_root.display()));
    }
    if !is_share_temp_root(&canonical_root) {
        return Err(format!(
            "{}: 只允许分享由应用创建的临时导出目录",
            canonical_root.display()
        ));
    }
    grants.ensure_readable_dir(&canonical_root)?;
    {
        let mut guard = share.0.lock().map_err(|error| error.to_string())?;
        if let Some(previous) = guard.take() {
            previous.stop.store(true, Ordering::SeqCst);
            let _ = previous.port;
        }
    }
    let listener = TcpListener::bind("0.0.0.0:0").map_err(|error| error.to_string())?;
    listener
        .set_nonblocking(true)
        .map_err(|error| error.to_string())?;
    let port = listener
        .local_addr()
        .map_err(|error| error.to_string())?
        .port();
    let stop = Arc::new(AtomicBool::new(false));
    let thread_stop = Arc::clone(&stop);
    let thread_root = canonical_root.clone();
    let access_token = generate_share_access_token()?;
    let thread_token = access_token.clone();
    let active_connections = Arc::new(AtomicUsize::new(0));
    std::thread::spawn(move || {
        while !thread_stop.load(Ordering::SeqCst) {
            match listener.accept() {
                Ok((stream, _)) => {
                    let Some(permit) = acquire_share_connection(&active_connections) else {
                        continue;
                    };
                    let worker_root = thread_root.clone();
                    let worker_token = thread_token.clone();
                    let worker_stop = Arc::clone(&thread_stop);
                    std::thread::spawn(move || {
                        let _permit = permit;
                        handle_share_connection(stream, worker_root, worker_token, worker_stop);
                    });
                }
                Err(error) if error.kind() == ErrorKind::WouldBlock => {
                    std::thread::sleep(Duration::from_millis(15));
                }
                Err(_) => break,
            }
        }
    });
    {
        let mut guard = share.0.lock().map_err(|error| error.to_string())?;
        if let Some(previous) = guard.take() {
            previous.stop.store(true, Ordering::SeqCst);
            let _ = previous.port;
        }
        *guard = Some(ShareState { stop, port });
    }
    let lan_host = local_lan_ip().unwrap_or_else(|| "127.0.0.1".to_string());
    Ok(LanShareInfo {
        url: format!("http://{lan_host}:{port}/{access_token}/"),
        local_url: format!("http://127.0.0.1:{port}/{access_token}/"),
        port,
    })
}

#[tauri::command]
pub(crate) fn stop_lan_share(share: tauri::State<'_, ShareServer>) -> Result<(), String> {
    let mut guard = share.0.lock().map_err(|error| error.to_string())?;
    if let Some(state) = guard.take() {
        state.stop.store(true, Ordering::SeqCst);
        let _ = state.port;
    }
    Ok(())
}
