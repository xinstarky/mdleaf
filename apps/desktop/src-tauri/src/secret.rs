//! 本机敏感设置（例如 AI / 翻译 API Key）的系统级加密存储。
//!
//! Windows 下使用 DPAPI（`CryptProtectData` / `CryptUnprotectData`，当前用户作用域）：
//! 密文只在本机同一 Windows 账户下可解密，复制 `mdleaf-data` 或读取 localStorage 无法还原明文。
//! 其它平台暂不支持（返回错误，由前端决定是否回退为不落盘明文）。

use base64::Engine as _;

const MAX_SECRET_BYTES: usize = 1024 * 1024;
/// Base64 编码后的长度上限（含 3 字节取整与填充），解码前先挡掉异常大的密文输入
const MAX_SECRET_BASE64_BYTES: usize = (MAX_SECRET_BYTES / 3 + 1) * 4;
const BASE64: base64::engine::general_purpose::GeneralPurpose =
    base64::engine::general_purpose::STANDARD;

#[cfg(target_os = "windows")]
fn crypt_bytes(input: &[u8], protect: bool) -> Result<Vec<u8>, String> {
    use std::ptr;
    use windows_sys::Win32::Foundation::{GetLastError, LocalFree};
    use windows_sys::Win32::Security::Cryptography::{
        CryptProtectData, CryptUnprotectData, CRYPT_INTEGER_BLOB,
    };

    const CRYPTPROTECT_UI_FORBIDDEN: u32 = 0x1;
    if input.is_empty() || input.len() > MAX_SECRET_BYTES {
        return Err("密钥内容长度无效".to_string());
    }
    let input_blob = CRYPT_INTEGER_BLOB {
        cbData: input.len() as u32,
        pbData: input.as_ptr().cast_mut(),
    };
    let mut output_blob = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: ptr::null_mut(),
    };
    let ok = unsafe {
        if protect {
            CryptProtectData(
                &input_blob,
                ptr::null(),
                ptr::null(),
                ptr::null(),
                ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output_blob,
            )
        } else {
            CryptUnprotectData(
                &input_blob,
                ptr::null_mut(),
                ptr::null(),
                ptr::null(),
                ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output_blob,
            )
        }
    };
    if ok == 0 {
        let code = unsafe { GetLastError() };
        return Err(format!("系统密钥保护失败（错误码 {code}）"));
    }
    let result =
        unsafe { std::slice::from_raw_parts(output_blob.pbData, output_blob.cbData as usize) }
            .to_vec();
    unsafe {
        LocalFree(output_blob.pbData as _);
    }
    Ok(result)
}

#[cfg(not(target_os = "windows"))]
fn crypt_bytes(_input: &[u8], _protect: bool) -> Result<Vec<u8>, String> {
    Err("当前系统暂不支持系统级密钥加密存储".to_string())
}

/// 用系统凭据保护一段 UTF-8 文本，返回 Base64 密文（Windows 为 DPAPI）。
#[tauri::command]
pub(crate) fn secret_protect(plaintext: String) -> Result<String, String> {
    if plaintext.len() > MAX_SECRET_BYTES {
        return Err("密钥内容过长".to_string());
    }
    if plaintext.is_empty() {
        return Ok(String::new());
    }
    let encrypted = crypt_bytes(plaintext.as_bytes(), true)?;
    Ok(BASE64.encode(encrypted))
}

/// 还原 `secret_protect` 生成的 Base64 密文；密文损坏或来自其他用户/机器时失败。
#[tauri::command]
pub(crate) fn secret_unprotect(ciphertext: String) -> Result<String, String> {
    let trimmed = ciphertext.trim();
    if trimmed.is_empty() {
        return Ok(String::new());
    }
    if trimmed.len() > MAX_SECRET_BASE64_BYTES {
        return Err("密钥密文过长".to_string());
    }
    let bytes = BASE64
        .decode(trimmed)
        .map_err(|_| "密钥密文格式无效".to_string())?;
    let plain = crypt_bytes(&bytes, false)?;
    String::from_utf8(plain).map_err(|_| "解密后的密钥不是有效文本".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(target_os = "windows")]
    #[test]
    fn dpapi_roundtrip_and_tamper_rejected() {
        let encrypted = secret_protect("sk-test-secret-123".to_string()).expect("protect");
        assert_ne!(encrypted, "sk-test-secret-123");
        assert_eq!(
            secret_unprotect(encrypted.clone()).expect("unprotect"),
            "sk-test-secret-123"
        );
        assert!(secret_unprotect("not-base64!!".to_string()).is_err());
        let mut bytes = BASE64.decode(&encrypted).expect("decode");
        let last = bytes.len() - 1;
        bytes[last] ^= 0xff;
        let tampered = BASE64.encode(bytes);
        assert!(secret_unprotect(tampered).is_err());
    }

    #[test]
    fn empty_secret_is_empty_string() {
        assert_eq!(secret_protect(String::new()).expect("empty protect"), "");
        assert_eq!(
            secret_unprotect(String::new()).expect("empty unprotect"),
            ""
        );
    }

    #[test]
    fn oversized_ciphertext_is_rejected_before_decode() {
        let huge = "A".repeat(MAX_SECRET_BASE64_BYTES + 4);
        assert!(secret_unprotect(huge).is_err());
        assert!(secret_unprotect("not-base64!!".to_string()).is_err());
    }
}
