//! 桌面端 AI / 翻译 API Key 的 DPAPI 密钥库。
//!
//! Key 以当前 Windows 用户作用域加密并绑定到规范化来源；渲染进程只得到已配置状态，
//! 原生网络代理在发起请求时临时解密并注入 Authorization。

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

use crate::atomic_file;
use crate::net_proxy::proxy_url_origin;
use crate::secret::{secret_protect, secret_unprotect};

const MAX_API_KEY_BYTES: usize = 64 * 1024;

#[derive(Clone, Serialize, Deserialize)]
struct VaultRecord {
    origin: String,
    ciphertext: String,
}

pub(crate) struct ApiVault {
    path: Option<PathBuf>,
    record: Mutex<Option<VaultRecord>>,
}

impl ApiVault {
    pub(crate) fn new(path: Option<PathBuf>) -> Self {
        let record = path.as_deref().and_then(load_record);
        Self {
            path,
            record: Mutex::new(record),
        }
    }

    fn store(&self, origin: String, plaintext: &str) -> Result<(), String> {
        validate_key(plaintext)?;
        let ciphertext = secret_protect(plaintext.to_string())?;
        let record = VaultRecord { origin, ciphertext };
        if let Some(path) = &self.path {
            if let Some(parent) = path.parent() {
                fs::create_dir_all(parent).map_err(|error| error.to_string())?;
            }
            let bytes = serde_json::to_vec(&record).map_err(|error| error.to_string())?;
            atomic_file::atomic_write(path, &bytes).map_err(|error| error.to_string())?;
        }
        *self.record.lock().map_err(|error| error.to_string())? = Some(record);
        Ok(())
    }

    fn status(&self, base_url: &str) -> Result<bool, String> {
        let origin = proxy_url_origin(base_url)?;
        Ok(self
            .record
            .lock()
            .map_err(|error| error.to_string())?
            .as_ref()
            .is_some_and(|record| record.origin == origin))
    }

    pub(crate) fn authorization_for_url(&self, url: &str) -> Result<String, String> {
        let origin = proxy_url_origin(url)?;
        let record = self
            .record
            .lock()
            .map_err(|error| error.to_string())?
            .clone()
            .ok_or_else(|| "当前来源没有已保存的 API Key".to_string())?;
        if record.origin != origin {
            return Err("已保存的 API Key 不属于当前服务来源".to_string());
        }
        let key = secret_unprotect(record.ciphertext)?;
        if key.trim().is_empty() {
            return Err("已保存的 API Key 为空".to_string());
        }
        Ok(format!("Bearer {key}"))
    }

    fn clear(&self) -> Result<(), String> {
        *self.record.lock().map_err(|error| error.to_string())? = None;
        if let Some(path) = &self.path {
            if path.exists() {
                fs::remove_file(path).map_err(|error| error.to_string())?;
            }
        }
        Ok(())
    }
}

fn validate_key(plaintext: &str) -> Result<(), String> {
    if plaintext.trim().is_empty() {
        return Err("API Key 不能为空".to_string());
    }
    if plaintext.len() > MAX_API_KEY_BYTES
        || plaintext
            .chars()
            .any(|ch| ch == '\r' || ch == '\n' || ch == '\0')
    {
        return Err("API Key 内容无效".to_string());
    }
    Ok(())
}

fn load_record(path: &Path) -> Option<VaultRecord> {
    let bytes = fs::read(path).ok()?;
    let record: VaultRecord = serde_json::from_slice(&bytes).ok()?;
    if record.ciphertext.is_empty() {
        return None;
    }
    Some(record)
}

#[tauri::command]
pub(crate) fn api_key_status(
    base_url: String,
    vault: tauri::State<'_, ApiVault>,
) -> Result<bool, String> {
    vault.status(&base_url)
}

#[tauri::command]
pub(crate) fn api_key_store(
    base_url: String,
    api_key: String,
    vault: tauri::State<'_, ApiVault>,
) -> Result<(), String> {
    let origin = proxy_url_origin(&base_url)?;
    vault.store(origin, &api_key)
}

#[tauri::command]
pub(crate) fn api_key_import_ciphertext(
    base_url: String,
    ciphertext: String,
    vault: tauri::State<'_, ApiVault>,
) -> Result<(), String> {
    let plaintext = secret_unprotect(ciphertext)?;
    let origin = proxy_url_origin(&base_url)?;
    vault.store(origin, &plaintext)
}

#[tauri::command]
pub(crate) fn api_key_clear(vault: tauri::State<'_, ApiVault>) -> Result<(), String> {
    vault.clear()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::temp::unique_temp_name;

    #[test]
    fn api_vault_roundtrips_and_binds_to_origin() {
        let path = unique_temp_name("mdleaf-api-vault", ".json");
        let vault = ApiVault::new(Some(path.clone()));
        vault
            .store(
                proxy_url_origin("https://api.example.com/v1").unwrap(),
                "sk-secret",
            )
            .unwrap();
        assert!(vault.status("https://api.example.com/v1").unwrap());
        assert!(!vault.status("https://other.example.com/v1").unwrap());
        assert_eq!(
            vault
                .authorization_for_url("https://api.example.com/v1/chat/completions")
                .unwrap(),
            "Bearer sk-secret"
        );
        assert!(vault
            .authorization_for_url("https://other.example.com/v1/chat/completions")
            .is_err());
        let persisted = fs::read_to_string(&path).unwrap();
        assert!(!persisted.contains("sk-secret"));
        vault.clear().unwrap();
        let _ = fs::remove_file(path);
    }
}
