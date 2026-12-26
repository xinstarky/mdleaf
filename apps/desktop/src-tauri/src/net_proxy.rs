//! 桌面端 AI / 翻译网络代理。
//!
//! 请求由 Rust 发起，渲染进程只读取状态码、内容类型与文本分块。代理只接受 HTTPS，
//! 以及 localhost / 127.0.0.1 上的 HTTP；不跟随重定向，避免 Authorization 被带到
//! 未由用户显式配置的来源。

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};

use crate::api_vault::ApiVault;

const MAX_URL_BYTES: usize = 4096;
const MAX_BODY_BYTES: usize = 8 * 1024 * 1024;
const MAX_RESPONSE_BYTES: usize = 32 * 1024 * 1024;
const MAX_HEADER_VALUE_BYTES: usize = 16 * 1024;

#[derive(Debug, Clone, PartialEq, Eq)]
struct ProxyUrl {
    secure: bool,
    host: String,
    port: u16,
    path: String,
}

#[derive(Debug, Deserialize)]
pub(crate) struct NativeHttpHeader {
    pub(crate) name: String,
    pub(crate) value: String,
}

#[derive(Debug, Serialize)]
pub(crate) struct NativeHttpPoll {
    pub(crate) state: String,
    pub(crate) status: Option<u16>,
    pub(crate) content_type: String,
    pub(crate) chunk: String,
    pub(crate) error: Option<String>,
}

struct NativeHttpJob {
    state: String,
    status: Option<u16>,
    content_type: String,
    pending: Vec<u8>,
    text: String,
    sent_bytes: usize,
    error: Option<String>,
    cancel: Arc<AtomicBool>,
}

#[derive(Default)]
pub(crate) struct NativeHttpJobs(Mutex<HashMap<String, Arc<Mutex<NativeHttpJob>>>>);

fn parse_proxy_url(raw: &str) -> Result<ProxyUrl, String> {
    let trimmed = raw.trim();
    if trimmed.len() > MAX_URL_BYTES
        || trimmed
            .chars()
            .any(|ch| ch.is_whitespace() || ch.is_control())
        || trimmed.contains('#')
    {
        return Err("网络请求地址格式无效".to_string());
    }
    let (secure, rest) = if let Some(rest) = trimmed.strip_prefix("https://") {
        (true, rest)
    } else if let Some(rest) = trimmed.strip_prefix("http://") {
        (false, rest)
    } else {
        return Err("网络请求地址仅支持 HTTPS 或本机 HTTP".to_string());
    };
    let (hostport, path) = rest
        .find('/')
        .map_or((rest, "/"), |index| (&rest[..index], &rest[index..]));
    if hostport.is_empty() || hostport.contains('@') || hostport.contains('[') {
        return Err("网络请求主机无效".to_string());
    }
    let (host, port) = match hostport.rsplit_once(':') {
        Some((host, port)) => (
            host,
            port.parse::<u16>()
                .map_err(|_| "网络请求端口无效".to_string())?,
        ),
        None => (hostport, if secure { 443 } else { 80 }),
    };
    let host = host.to_ascii_lowercase();
    if host.is_empty()
        || port == 0
        || !host
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || ch == '.' || ch == '-')
    {
        return Err("网络请求主机无效".to_string());
    }
    if !secure && host != "localhost" && host != "127.0.0.1" {
        return Err("桌面端 HTTP 请求仅允许 localhost 或 127.0.0.1".to_string());
    }
    if !path.starts_with('/')
        || !path.chars().all(|ch| ch.is_ascii_graphic())
        || path
            .split('?')
            .next()
            .unwrap_or("")
            .split('/')
            .any(|segment| segment == "." || segment == "..")
    {
        return Err("网络请求路径无效".to_string());
    }
    Ok(ProxyUrl {
        secure,
        host,
        port,
        path: path.to_string(),
    })
}

pub(crate) fn proxy_url_origin(raw: &str) -> Result<String, String> {
    let url = parse_proxy_url(raw)?;
    let scheme = if url.secure { "https" } else { "http" };
    let default_port = if url.secure { 443 } else { 80 };
    Ok(if url.port == default_port {
        format!("{scheme}://{}", url.host)
    } else {
        format!("{scheme}://{}:{}", url.host, url.port)
    })
}

fn validate_headers(headers: Vec<NativeHttpHeader>) -> Result<Vec<(String, String)>, String> {
    let mut validated = Vec::with_capacity(headers.len());
    for header in headers {
        let name = header.name.trim().to_ascii_lowercase();
        if !matches!(name.as_str(), "authorization" | "content-type" | "accept") {
            return Err(format!("不允许设置请求头：{}", header.name));
        }
        if header.value.len() > MAX_HEADER_VALUE_BYTES
            || header
                .value
                .chars()
                .any(|ch| ch == '\r' || ch == '\n' || ch == '\0')
        {
            return Err(format!("请求头内容无效：{}", header.name));
        }
        validated.push((name, header.value));
    }
    Ok(validated)
}

fn append_complete_text(job: &mut NativeHttpJob, flush_incomplete: bool) {
    loop {
        match std::str::from_utf8(&job.pending) {
            Ok(text) => {
                job.text.push_str(text);
                job.pending.clear();
                break;
            }
            Err(error) if error.error_len().is_none() && !flush_incomplete => {
                let valid = error.valid_up_to();
                if valid > 0 {
                    let text =
                        std::str::from_utf8(&job.pending[..valid]).expect("valid UTF-8 prefix");
                    job.text.push_str(text);
                    job.pending.drain(..valid);
                }
                break;
            }
            Err(error) => {
                let valid = error.valid_up_to();
                if valid > 0 {
                    let text =
                        std::str::from_utf8(&job.pending[..valid]).expect("valid UTF-8 prefix");
                    job.text.push_str(text);
                }
                let invalid_length = error.error_len().unwrap_or(1);
                job.text.push('\u{fffd}');
                job.pending.drain(..valid + invalid_length);
            }
        }
    }
}

fn job_poll(job: &mut NativeHttpJob) -> NativeHttpPoll {
    append_complete_text(job, job.state != "streaming" && job.state != "starting");
    let chunk = job.text.get(job.sent_bytes..).unwrap_or("").to_string();
    job.sent_bytes = job.text.len();
    NativeHttpPoll {
        state: job.state.clone(),
        status: job.status,
        content_type: job.content_type.clone(),
        chunk,
        error: job.error.clone(),
    }
}

fn new_job_id() -> Result<String, String> {
    let mut bytes = [0u8; 18];
    getrandom::fill(&mut bytes).map_err(|error| format!("无法生成网络任务编号：{error}"))?;
    Ok(base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes))
}

use base64::Engine as _;

#[cfg(target_os = "windows")]
fn winhttp_request(
    url: &ProxyUrl,
    method: &str,
    headers: &[(String, String)],
    body: &[u8],
    on_response: &mut dyn FnMut(u16, String) -> Result<(), String>,
    on_chunk: &mut dyn FnMut(&[u8]) -> Result<(), String>,
) -> Result<(), String> {
    use std::ffi::c_void;
    use std::ptr;
    use windows_sys::Win32::Foundation::GetLastError;
    use windows_sys::Win32::Networking::WinHttp::{
        WinHttpCloseHandle, WinHttpConnect, WinHttpOpen, WinHttpOpenRequest, WinHttpQueryHeaders,
        WinHttpReadData, WinHttpReceiveResponse, WinHttpSendRequest, WinHttpSetOption,
        WinHttpSetTimeouts, WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, WINHTTP_ACCESS_TYPE_NO_PROXY,
        WINHTTP_FLAG_SECURE, WINHTTP_OPTION_REDIRECT_POLICY, WINHTTP_OPTION_REDIRECT_POLICY_NEVER,
        WINHTTP_QUERY_CONTENT_TYPE, WINHTTP_QUERY_FLAG_NUMBER, WINHTTP_QUERY_STATUS_CODE,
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

    let agent = wide("Mdleaf/1.0");
    let host = wide(&url.host);
    let path = wide(&url.path);
    let verb = wide(method);
    let access = if url.host == "localhost" || url.host == "127.0.0.1" {
        WINHTTP_ACCESS_TYPE_NO_PROXY
    } else {
        WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY
    };
    let headers_text = headers
        .iter()
        .map(|(name, value)| format!("{name}: {value}\r\n"))
        .collect::<String>();
    let headers_wide = wide(&headers_text);
    let flags = if url.secure { WINHTTP_FLAG_SECURE } else { 0 };

    unsafe {
        let session = WinHttpOpen(agent.as_ptr(), access, ptr::null(), ptr::null(), 0);
        if session.is_null() {
            return Err(last_error("无法初始化桌面网络会话"));
        }
        let session = Handle(session);
        WinHttpSetTimeouts(session.0, 10_000, 15_000, 15_000, 300_000);

        let connect = WinHttpConnect(session.0, host.as_ptr(), url.port, 0);
        if connect.is_null() {
            return Err(last_error("无法连接 AI / 翻译服务"));
        }
        let connect = Handle(connect);
        let request = WinHttpOpenRequest(
            connect.0,
            verb.as_ptr(),
            path.as_ptr(),
            ptr::null(),
            ptr::null(),
            ptr::null(),
            flags,
        );
        if request.is_null() {
            return Err(last_error("无法创建 AI / 翻译请求"));
        }
        let request = Handle(request);
        let redirect_policy = WINHTTP_OPTION_REDIRECT_POLICY_NEVER;
        let option_result = WinHttpSetOption(
            request.0,
            WINHTTP_OPTION_REDIRECT_POLICY,
            (&redirect_policy as *const u32).cast(),
            std::mem::size_of::<u32>() as u32,
        );
        if option_result == 0 {
            return Err(last_error("无法设置网络重定向策略"));
        }

        let (body_ptr, body_len) = if body.is_empty() {
            (ptr::null(), 0u32)
        } else {
            (body.as_ptr().cast::<c_void>(), body.len() as u32)
        };
        if WinHttpSendRequest(
            request.0,
            headers_wide.as_ptr(),
            u32::MAX,
            body_ptr,
            body_len,
            body_len,
            0,
        ) == 0
        {
            return Err(last_error("无法发送 AI / 翻译请求"));
        }
        if WinHttpReceiveResponse(request.0, ptr::null_mut()) == 0 {
            return Err(last_error("无法接收 AI / 翻译响应"));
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
            return Err(last_error("无法读取 AI / 翻译响应状态"));
        }
        let mut content_type_buffer = [0u16; 256];
        let mut content_type_len = std::mem::size_of_val(&content_type_buffer) as u32;
        let content_type = if WinHttpQueryHeaders(
            request.0,
            WINHTTP_QUERY_CONTENT_TYPE,
            ptr::null(),
            content_type_buffer.as_mut_ptr().cast(),
            &mut content_type_len,
            ptr::null_mut(),
        ) != 0
        {
            let units = (content_type_len as usize / 2).min(content_type_buffer.len());
            String::from_utf16_lossy(&content_type_buffer[..units])
        } else {
            String::new()
        };
        on_response(status as u16, content_type)?;

        let mut buffer = vec![0u8; 32 * 1024];
        loop {
            let mut read: u32 = 0;
            if WinHttpReadData(
                request.0,
                buffer.as_mut_ptr().cast(),
                buffer.len() as u32,
                &mut read,
            ) == 0
            {
                return Err(last_error("读取 AI / 翻译响应中断"));
            }
            if read == 0 {
                break;
            }
            on_chunk(&buffer[..read as usize])?;
        }
    }
    Ok(())
}

#[cfg(not(target_os = "windows"))]
fn winhttp_request(
    _url: &ProxyUrl,
    _method: &str,
    _headers: &[(String, String)],
    _body: &[u8],
    _on_response: &mut dyn FnMut(u16, String) -> Result<(), String>,
    _on_chunk: &mut dyn FnMut(&[u8]) -> Result<(), String>,
) -> Result<(), String> {
    Err("当前系统暂不支持桌面网络代理".to_string())
}

#[tauri::command]
pub(crate) fn start_native_http(
    method: String,
    url: String,
    headers: Vec<NativeHttpHeader>,
    body: Option<String>,
    use_stored_key: bool,
    jobs: tauri::State<'_, NativeHttpJobs>,
    vault: tauri::State<'_, ApiVault>,
) -> Result<String, String> {
    let method = method.trim().to_ascii_uppercase();
    if method != "GET" && method != "POST" {
        return Err("桌面网络代理仅支持 GET 与 POST".to_string());
    }
    let url = parse_proxy_url(&url)?;
    let mut headers = validate_headers(headers)?;
    if use_stored_key {
        headers.retain(|(name, _)| name != "authorization");
        headers.push((
            "authorization".to_string(),
            vault.authorization_for_url(&format!(
                "{}://{}:{}{}",
                if url.secure { "https" } else { "http" },
                url.host,
                url.port,
                url.path
            ))?,
        ));
    }
    let body = body.unwrap_or_default();
    if body.len() > MAX_BODY_BYTES {
        return Err("AI / 翻译请求内容过大".to_string());
    }
    let job_id = new_job_id()?;
    let cancel = Arc::new(AtomicBool::new(false));
    let job = Arc::new(Mutex::new(NativeHttpJob {
        state: "starting".to_string(),
        status: None,
        content_type: String::new(),
        pending: Vec::new(),
        text: String::new(),
        sent_bytes: 0,
        error: None,
        cancel: Arc::clone(&cancel),
    }));
    {
        let mut guard = jobs.0.lock().map_err(|error| error.to_string())?;
        if guard.len() >= 32 {
            guard.retain(|_, current| {
                current
                    .lock()
                    .map(|job| job.state == "starting" || job.state == "streaming")
                    .unwrap_or(false)
            });
        }
        guard.insert(job_id.clone(), Arc::clone(&job));
    }
    std::thread::spawn(move || {
        let worker_job = Arc::clone(&job);
        let on_response = |status: u16, content_type: String| -> Result<(), String> {
            let mut job = worker_job.lock().map_err(|error| error.to_string())?;
            job.status = Some(status);
            job.content_type = content_type;
            job.state = "streaming".to_string();
            Ok(())
        };
        let chunk_job = Arc::clone(&job);
        let mut total = 0usize;
        let mut on_chunk = |bytes: &[u8]| -> Result<(), String> {
            if cancel.load(Ordering::Acquire) {
                return Err("__cancelled__".to_string());
            }
            total = total.saturating_add(bytes.len());
            if total > MAX_RESPONSE_BYTES {
                return Err("AI / 翻译响应内容过大".to_string());
            }
            let mut job = chunk_job.lock().map_err(|error| error.to_string())?;
            job.pending.extend_from_slice(bytes);
            Ok(())
        };
        let result = winhttp_request(
            &url,
            &method,
            &headers,
            body.as_bytes(),
            &mut { on_response },
            &mut on_chunk,
        );
        if let Ok(mut job) = job.lock() {
            match result {
                Ok(()) if cancel.load(Ordering::Acquire) => job.state = "cancelled".to_string(),
                Ok(()) => job.state = "completed".to_string(),
                Err(error) if error == "__cancelled__" || cancel.load(Ordering::Acquire) => {
                    job.state = "cancelled".to_string();
                }
                Err(error) => {
                    job.state = "failed".to_string();
                    job.error = Some(error);
                }
            }
            append_complete_text(&mut job, true);
        }
    });
    Ok(job_id)
}

#[tauri::command]
pub(crate) fn poll_native_http(
    job_id: String,
    jobs: tauri::State<'_, NativeHttpJobs>,
) -> Result<NativeHttpPoll, String> {
    let job = {
        let guard = jobs.0.lock().map_err(|error| error.to_string())?;
        guard
            .get(&job_id)
            .cloned()
            .ok_or_else(|| "桌面网络任务不存在或已释放".to_string())?
    };
    let mut job = job.lock().map_err(|error| error.to_string())?;
    Ok(job_poll(&mut job))
}

#[tauri::command]
pub(crate) fn cancel_native_http(
    job_id: String,
    jobs: tauri::State<'_, NativeHttpJobs>,
) -> Result<bool, String> {
    let guard = jobs.0.lock().map_err(|error| error.to_string())?;
    let Some(job) = guard.get(&job_id) else {
        return Ok(false);
    };
    let job = job.lock().map_err(|error| error.to_string())?;
    if job.state != "starting" && job.state != "streaming" {
        return Ok(false);
    }
    job.cancel.store(true, Ordering::Release);
    Ok(true)
}

#[tauri::command]
pub(crate) fn release_native_http(
    job_id: String,
    jobs: tauri::State<'_, NativeHttpJobs>,
) -> Result<bool, String> {
    let mut guard = jobs.0.lock().map_err(|error| error.to_string())?;
    Ok(guard.remove(&job_id).is_some())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn proxy_url_allows_https_and_loopback_http_only() {
        assert!(parse_proxy_url("https://api.example.com/v1/chat/completions").is_ok());
        assert!(parse_proxy_url("https://192.168.1.20:11434/v1").is_ok());
        assert!(parse_proxy_url("http://127.0.0.1:11434/v1").is_ok());
        assert!(parse_proxy_url("http://localhost:1234/v1").is_ok());
        assert!(parse_proxy_url("http://192.168.1.20:11434/v1").is_err());
        assert!(parse_proxy_url("https://user@example.com/v1").is_err());
        assert!(parse_proxy_url("https://example.com/a/../b").is_err());
    }

    #[test]
    fn proxy_headers_are_limited_to_required_ai_headers() {
        let allowed = validate_headers(vec![
            NativeHttpHeader {
                name: "Authorization".to_string(),
                value: "Bearer test".to_string(),
            },
            NativeHttpHeader {
                name: "Content-Type".to_string(),
                value: "application/json".to_string(),
            },
        ])
        .unwrap();
        assert_eq!(allowed.len(), 2);
        assert!(validate_headers(vec![NativeHttpHeader {
            name: "Host".to_string(),
            value: "evil.example".to_string(),
        }])
        .is_err());
        assert!(validate_headers(vec![NativeHttpHeader {
            name: "Authorization".to_string(),
            value: "Bearer x\r\nX-Evil: 1".to_string(),
        }])
        .is_err());
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn winhttp_proxy_posts_and_streams_chunked_text() {
        use std::io::{Read, Write};
        use std::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut request = Vec::new();
            let mut buffer = [0u8; 1024];
            loop {
                let read = stream.read(&mut buffer).unwrap();
                request.extend_from_slice(&buffer[..read]);
                if read == 0 {
                    break;
                }
                let Some(header_end) = request
                    .windows(4)
                    .position(|window| window == b"\r\n\r\n")
                    .map(|index| index + 4)
                else {
                    continue;
                };
                let headers = String::from_utf8_lossy(&request[..header_end]);
                let length = headers
                    .lines()
                    .find_map(|line| line.strip_prefix("Content-Length: "))
                    .and_then(|value| value.trim().parse::<usize>().ok())
                    .unwrap_or(0);
                if request.len() >= header_end + length {
                    break;
                }
            }
            let text = String::from_utf8_lossy(&request);
            assert!(text.starts_with("POST /v1/chat HTTP/1.1\r\n"));
            assert!(text
                .to_ascii_lowercase()
                .contains("authorization: bearer test"));
            assert!(text.ends_with("{\"hello\":true}"));
            stream
                .write_all(
                    b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n5\r\nhello\r\n6\r\n world\r\n0\r\n\r\n",
                )
                .unwrap();
            stream.flush().unwrap();
        });

        let url = parse_proxy_url(&format!("http://127.0.0.1:{}/v1/chat", address.port())).unwrap();
        let headers = vec![
            ("authorization".to_string(), "Bearer test".to_string()),
            ("content-type".to_string(), "application/json".to_string()),
        ];
        let mut status = None;
        let mut content_type = String::new();
        let mut body = Vec::new();
        winhttp_request(
            &url,
            "POST",
            &headers,
            br#"{"hello":true}"#,
            &mut |code, kind| {
                status = Some(code);
                content_type = kind;
                Ok(())
            },
            &mut |chunk| {
                body.extend_from_slice(chunk);
                Ok(())
            },
        )
        .unwrap();
        server.join().unwrap();
        assert_eq!(status, Some(200));
        assert!(
            content_type.starts_with("text/event-stream"),
            "content-type was {content_type:?}"
        );
        assert_eq!(String::from_utf8(body).unwrap(), "hello world");
    }
}
