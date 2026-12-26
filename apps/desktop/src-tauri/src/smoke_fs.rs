//! Windows 文件系统异常的端到端测试探针。
//!
//! 由 `--smoke-fs` 命令行参数显式启用，正常启动不会进入；执行结果写入测试脚本
//! 指定的临时标记文件，用于验证只读、占用和 ACL 拒绝场景下的真实原子写行为。

use std::fs;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

use crate::atomic_file;
use crate::temp::create_private_temp_dir;
use crate::workspace_search::replace_workspace_transaction_with_recovery;

#[derive(Debug, Clone)]
pub(crate) struct SmokeFilesystemSpec {
    pub(crate) case: String,
    pub(crate) marker: PathBuf,
    pub(crate) first: PathBuf,
    pub(crate) second: PathBuf,
}

fn smoke_recovery_root() -> Result<PathBuf, String> {
    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or(0);
    let path = std::env::temp_dir().join(format!(
        "mdleaf-smoke-fs-recovery-{}-{nonce:x}",
        std::process::id()
    ));
    create_private_temp_dir(&path).map_err(|error| format!("创建测试恢复目录失败：{error}"))?;
    Ok(path)
}

fn verify_rollback(spec: &SmokeFilesystemSpec) -> Result<(), String> {
    let first_original =
        fs::read(&spec.first).map_err(|error| format!("读取第一个测试文件失败：{error}"))?;
    let second_original =
        fs::read(&spec.second).map_err(|error| format!("读取第二个测试文件失败：{error}"))?;
    let recovery_root = smoke_recovery_root()?;
    let both = [spec.first.clone(), spec.second.clone()];
    let transaction = replace_workspace_transaction_with_recovery(
        spec.first
            .parent()
            .ok_or_else(|| "第一个测试文件没有父目录".to_string())?,
        &both,
        "x",
        "y",
        true,
        false,
        false,
        "",
        u64::MAX,
        &recovery_root,
        "filesystem-rollback",
        |_| Ok(()),
        || false,
        |_| {},
    )
    .map_err(|error| format!("执行替换回滚探针失败：{error}"))?;
    let _ = fs::remove_dir_all(&recovery_root);

    if transaction.state != "rolled-back" {
        return Err(format!(
            "期望状态 rolled-back，实际为 {}（{}）",
            transaction.state,
            transaction.error.unwrap_or_default()
        ));
    }
    if fs::read(&spec.first).map_err(|error| error.to_string())? != first_original {
        return Err("回滚后第一个文件内容发生变化".to_string());
    }
    if fs::read(&spec.second).map_err(|error| error.to_string())? != second_original {
        return Err("失败目标文件内容发生变化".to_string());
    }
    Ok(())
}

fn verify_denied_write(spec: &SmokeFilesystemSpec) -> Result<(), String> {
    let original =
        fs::read(&spec.first).map_err(|error| format!("读取 ACL 测试文件失败：{error}"))?;
    if atomic_file::atomic_write(&spec.first, b"changed\n").is_ok() {
        return Err("ACL 拒绝写入的目录仍被原子写入成功".to_string());
    }
    if fs::read(&spec.first).map_err(|error| error.to_string())? != original {
        return Err("ACL 拒绝写入后原文件内容发生变化".to_string());
    }
    Ok(())
}

pub(crate) fn run_smoke_filesystem_case(spec: &SmokeFilesystemSpec) -> bool {
    let outcome = match spec.case.as_str() {
        "read-only" | "locked" => verify_rollback(spec),
        "denied" => verify_denied_write(spec),
        other => Err(format!("未知文件系统冒烟场景：{other}")),
    };
    let (passed, body) = match outcome {
        Ok(()) => (true, "pass\n".to_string()),
        Err(error) => (false, format!("fail: {error}\n")),
    };
    let _ = fs::write(&spec.marker, body.as_bytes());
    passed
}
