//! 工作区批量替换的持久化任务日志与崩溃恢复。
//!
//! 日志和备份都放在应用数据目录的私有子目录。每个原文件被修改前，先同步备份并把
//! 路径条目原子写入日志；整批成功后再写 `completed`，因此启动时看到 `active`
//! 就知道上次事务没有完整提交，可以按备份还原。

use std::fs;
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use crate::atomic_file;
use crate::grants::persisted_entry_is_link;
use crate::temp::create_private_temp_file;

const JOURNAL_VERSION: u32 = 1;
const JOURNAL_FILE: &str = "journal.json";
const BACKUP_DIR: &str = "backups";
const MAX_JOURNAL_BYTES: u64 = 16 * 1024 * 1024;
const MAX_ENTRIES: usize = 100_000;

#[derive(Debug, Clone, Serialize, Deserialize)]
struct ReplaceRecoveryEntry {
    original: String,
    backup: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct ReplaceRecoveryJournal {
    version: u32,
    task_id: String,
    created_at: u64,
    state: String,
    entries: Vec<ReplaceRecoveryEntry>,
}

#[derive(Debug, Clone, Serialize)]
pub(crate) struct WorkspaceReplaceRecovery {
    pub(crate) task_id: String,
    pub(crate) created_at: u64,
    pub(crate) files: usize,
    pub(crate) problem: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub(crate) struct WorkspaceReplaceRecoveryResult {
    pub(crate) restored_files: usize,
}

pub(crate) struct ReplaceRecoveryState {
    root: Option<PathBuf>,
}

pub(crate) struct ReplaceRecoveryTask {
    directory: PathBuf,
    journal_path: PathBuf,
    journal: ReplaceRecoveryJournal,
}

impl ReplaceRecoveryState {
    pub(crate) fn new(root: Option<PathBuf>) -> Self {
        let root = root.and_then(|root| prepare_root(&root).ok());
        Self { root }
    }

    pub(crate) fn root(&self) -> Result<PathBuf, String> {
        self.root
            .clone()
            .ok_or_else(|| "无法使用应用数据目录保存批量替换恢复日志".to_string())
    }
}

fn prepare_root(root: &Path) -> Result<PathBuf, String> {
    if let Some(parent) = root.parent() {
        fs::create_dir_all(parent).map_err(|error| format!("无法创建替换恢复目录：{error}"))?;
    }
    match fs::symlink_metadata(root) {
        Ok(metadata) => {
            if !metadata.is_dir() {
                return Err("批量替换恢复路径不是文件夹".to_string());
            }
            let canonical = root
                .canonicalize()
                .map_err(|error| format!("无法校验替换恢复目录：{error}"))?;
            if persisted_entry_is_link(root, &canonical) {
                return Err("批量替换恢复目录不能是符号链接或目录联接".to_string());
            }
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            crate::create_private_temp_dir(root)
                .map_err(|error| format!("无法创建替换恢复目录：{error}"))?;
        }
        Err(error) => return Err(format!("无法读取替换恢复目录：{error}")),
    }
    Ok(root.to_path_buf())
}

fn valid_task_id(task_id: &str) -> bool {
    !task_id.is_empty()
        && task_id.len() <= 64
        && task_id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
}

fn task_directory(root: &Path, task_id: &str) -> Result<PathBuf, String> {
    if !valid_task_id(task_id) {
        return Err("批量替换恢复任务编号无效".to_string());
    }
    Ok(root.join(task_id))
}

fn valid_backup_name(name: &str) -> bool {
    let mut components = Path::new(name).components();
    matches!(components.next(), Some(Component::Normal(_))) && components.next().is_none()
}

fn read_journal(task_directory: &Path, task_id: &str) -> Result<ReplaceRecoveryJournal, String> {
    let metadata = fs::symlink_metadata(task_directory)
        .map_err(|error| format!("无法读取替换恢复任务：{error}"))?;
    if !metadata.is_dir() {
        return Err("替换恢复任务不是文件夹".to_string());
    }
    let canonical = task_directory
        .canonicalize()
        .map_err(|error| format!("无法校验替换恢复任务：{error}"))?;
    if persisted_entry_is_link(task_directory, &canonical) {
        return Err("替换恢复任务不能是符号链接或目录联接".to_string());
    }
    let path = task_directory.join(JOURNAL_FILE);
    let metadata =
        fs::symlink_metadata(&path).map_err(|error| format!("无法读取恢复日志：{error}"))?;
    if !metadata.is_file() || metadata.file_type().is_symlink() {
        return Err("恢复日志不是普通文件".to_string());
    }
    if metadata.len() > MAX_JOURNAL_BYTES {
        return Err("恢复日志超过大小上限".to_string());
    }
    let bytes = fs::read(&path).map_err(|error| format!("无法读取恢复日志：{error}"))?;
    let journal: ReplaceRecoveryJournal =
        serde_json::from_slice(&bytes).map_err(|error| format!("恢复日志格式损坏：{error}"))?;
    if journal.version != JOURNAL_VERSION {
        return Err("恢复日志版本不受支持".to_string());
    }
    if journal.task_id != task_id {
        return Err("恢复日志任务编号不匹配".to_string());
    }
    if journal.state != "active" && journal.state != "completed" {
        return Err("恢复日志状态无效".to_string());
    }
    if journal.entries.len() > MAX_ENTRIES {
        return Err("恢复日志条目超过上限".to_string());
    }
    for entry in &journal.entries {
        if !valid_backup_name(&entry.backup) {
            return Err("恢复日志包含非法备份文件名".to_string());
        }
        if !Path::new(&entry.original).is_absolute() {
            return Err("恢复日志包含非绝对原文件路径".to_string());
        }
    }
    Ok(journal)
}

#[cfg(unix)]
fn sync_directory(path: &Path) {
    if let Ok(directory) = fs::File::open(path) {
        let _ = directory.sync_all();
    }
}

#[cfg(not(unix))]
fn sync_directory(_path: &Path) {}

impl ReplaceRecoveryTask {
    pub(crate) fn create(root: &Path, task_id: &str) -> Result<Self, String> {
        let root = prepare_root(root)?;
        let directory = task_directory(&root, task_id)?;
        crate::create_private_temp_dir(&directory)
            .map_err(|error| format!("无法创建批量替换恢复任务：{error}"))?;
        if let Err(error) = crate::create_private_temp_dir(&directory.join(BACKUP_DIR)) {
            let _ = fs::remove_dir_all(&directory);
            return Err(format!("无法创建批量替换备份目录：{error}"));
        }
        let created_at = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|duration| duration.as_millis() as u64)
            .unwrap_or(0);
        let journal = ReplaceRecoveryJournal {
            version: JOURNAL_VERSION,
            task_id: task_id.to_string(),
            created_at,
            state: "active".to_string(),
            entries: Vec::new(),
        };
        let task = Self {
            journal_path: directory.join(JOURNAL_FILE),
            directory,
            journal,
        };
        if let Err(error) = task.persist() {
            let _ = fs::remove_dir_all(&task.directory);
            return Err(error);
        }
        Ok(task)
    }

    fn persist(&self) -> Result<(), String> {
        let bytes = serde_json::to_vec_pretty(&self.journal)
            .map_err(|error| format!("无法序列化批量替换恢复日志：{error}"))?;
        atomic_file::atomic_write(&self.journal_path, &bytes)
            .map_err(|error| format!("无法保存批量替换恢复日志：{error}"))?;
        sync_directory(&self.directory);
        Ok(())
    }

    pub(crate) fn record_backup(
        &mut self,
        original: &Path,
        contents: &str,
    ) -> Result<PathBuf, String> {
        if self.journal.entries.len() >= MAX_ENTRIES {
            return Err("批量替换文件数超过崩溃恢复日志上限".to_string());
        }
        let backup_name = format!("{:08}.bak", self.journal.entries.len());
        let backup_path = self.directory.join(BACKUP_DIR).join(&backup_name);
        let mut file = create_private_temp_file(&backup_path)
            .map_err(|error| format!("无法创建替换回滚备份：{error}"))?;
        let written = file
            .write_all(contents.as_bytes())
            .and_then(|()| file.flush())
            .and_then(|()| file.sync_all());
        drop(file);
        if let Err(error) = written {
            let _ = fs::remove_file(&backup_path);
            return Err(format!("无法创建替换回滚备份：{error}"));
        }
        self.journal.entries.push(ReplaceRecoveryEntry {
            original: original.to_string_lossy().into_owned(),
            backup: backup_name,
        });
        if let Err(error) = self.persist() {
            self.journal.entries.pop();
            let _ = fs::remove_file(&backup_path);
            return Err(error);
        }
        Ok(backup_path)
    }

    pub(crate) fn mark_completed(&mut self) -> Result<(), String> {
        self.journal.state = "completed".to_string();
        self.persist()
    }

    pub(crate) fn remove(self) -> Result<(), String> {
        fs::remove_dir_all(&self.directory)
            .map_err(|error| format!("无法清理批量替换恢复目录：{error}"))
    }
}

pub(crate) fn list_replace_recoveries(
    root: &Path,
) -> Result<Vec<WorkspaceReplaceRecovery>, String> {
    let root = prepare_root(root)?;
    let comments = fs::read_dir(&root).map_err(|error| format!("无法扫描替换恢复目录：{error}"))?;
    let mut recoveries = Vec::new();
    for entry in comments.flatten() {
        if !entry.file_type().map(|kind| kind.is_dir()).unwrap_or(false) {
            continue;
        }
        let Some(task_id) = entry.file_name().to_str().map(ToString::to_string) else {
            continue;
        };
        if !valid_task_id(&task_id) {
            continue;
        }
        let directory = entry.path();
        match read_journal(&directory, &task_id) {
            Ok(journal) if journal.state == "completed" => {
                let _ = fs::remove_dir_all(&directory);
            }
            Ok(journal) if journal.entries.is_empty() => {
                // 日志刚创建、尚未备份任何文件就崩溃，原文件不可能被修改。
                let _ = fs::remove_dir_all(&directory);
            }
            Ok(journal) => recoveries.push(WorkspaceReplaceRecovery {
                task_id,
                created_at: journal.created_at,
                files: journal.entries.len(),
                problem: None,
            }),
            Err(error) => recoveries.push(WorkspaceReplaceRecovery {
                task_id,
                created_at: 0,
                files: 0,
                problem: Some(error),
            }),
        }
    }
    recoveries.sort_by_key(|item| (item.created_at, item.task_id.clone()));
    Ok(recoveries)
}

pub(crate) fn recover_replace_recovery<F>(
    root: &Path,
    task_id: &str,
    mut ensure_write: F,
) -> Result<WorkspaceReplaceRecoveryResult, String>
where
    F: FnMut(&Path) -> Result<(), String>,
{
    let root = prepare_root(root)?;
    let directory = task_directory(&root, task_id)?;
    let journal = read_journal(&directory, task_id)?;
    if journal.state != "active" {
        return Err("该批量替换任务已经完整结束，无需恢复".to_string());
    }
    let backup_directory = directory.join(BACKUP_DIR);
    let backup_directory_metadata = fs::symlink_metadata(&backup_directory)
        .map_err(|error| format!("无法读取恢复备份目录：{error}"))?;
    if !backup_directory_metadata.is_dir() {
        return Err("恢复备份路径不是文件夹".to_string());
    }
    let canonical_backup_directory = backup_directory
        .canonicalize()
        .map_err(|error| format!("无法校验恢复备份目录：{error}"))?;
    if persisted_entry_is_link(&backup_directory, &canonical_backup_directory) {
        return Err("恢复备份目录不能是符号链接或目录联接".to_string());
    }
    let mut failures = Vec::new();
    let mut restored = 0usize;
    for entry in journal.entries.iter().rev() {
        let original = PathBuf::from(&entry.original);
        let backup = backup_directory.join(&entry.backup);
        let result = (|| -> Result<(), String> {
            let backup_metadata =
                fs::symlink_metadata(&backup).map_err(|error| format!("备份不存在：{error}"))?;
            if !backup_metadata.is_file() || backup_metadata.file_type().is_symlink() {
                return Err("备份不是普通文件".to_string());
            }
            let parent = original
                .parent()
                .ok_or_else(|| "原文件没有父目录".to_string())?
                .canonicalize()
                .map_err(|error| format!("原文件目录不可用：{error}"))?;
            let name = original
                .file_name()
                .ok_or_else(|| "原文件缺少文件名".to_string())?;
            let target = parent.join(name);
            if let Ok(metadata) = fs::symlink_metadata(&target) {
                if metadata.file_type().is_symlink() || !metadata.is_file() {
                    return Err("原路径已变成链接或非普通文件".to_string());
                }
            }
            ensure_write(&target)?;
            let bytes = fs::read(&backup).map_err(|error| format!("无法读取备份：{error}"))?;
            atomic_file::atomic_write(&target, &bytes)
                .map_err(|error| format!("无法还原 {}：{error}", target.display()))
        })();
        match result {
            Ok(()) => restored += 1,
            Err(error) => {
                failures.push(format!("{}：{error}", original.display()));
            }
        }
    }
    if !failures.is_empty() {
        return Err(format!(
            "已还原 {restored} 个文件，仍有 {} 个失败：{}",
            failures.len(),
            failures.join("；")
        ));
    }
    fs::remove_dir_all(&directory)
        .map_err(|error| format!("文件已还原，但无法清理恢复备份：{error}"))?;
    Ok(WorkspaceReplaceRecoveryResult {
        restored_files: restored,
    })
}

pub(crate) fn discard_replace_recovery(root: &Path, task_id: &str) -> Result<bool, String> {
    let root = prepare_root(root)?;
    let directory = task_directory(&root, task_id)?;
    let metadata = match fs::symlink_metadata(&directory) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(false),
        Err(error) => return Err(format!("无法读取替换恢复任务：{error}")),
    };
    if !metadata.is_dir() {
        return Err("替换恢复任务不是文件夹".to_string());
    }
    let canonical = directory
        .canonicalize()
        .map_err(|error| format!("无法校验替换恢复任务：{error}"))?;
    if persisted_entry_is_link(&directory, &canonical) {
        return Err("替换恢复任务不能是符号链接或目录联接".to_string());
    }
    fs::remove_dir_all(&directory).map_err(|error| format!("无法删除替换恢复备份：{error}"))?;
    Ok(true)
}

#[tauri::command]
pub(crate) fn list_workspace_replace_recoveries(
    recovery: tauri::State<'_, ReplaceRecoveryState>,
) -> Result<Vec<WorkspaceReplaceRecovery>, String> {
    let Ok(root) = recovery.root() else {
        return Ok(Vec::new());
    };
    list_replace_recoveries(&root)
}

#[tauri::command]
pub(crate) fn recover_workspace_replace(
    task_id: String,
    recovery: tauri::State<'_, ReplaceRecoveryState>,
    grants: tauri::State<'_, crate::grants::Grants>,
) -> Result<WorkspaceReplaceRecoveryResult, String> {
    let root = recovery.root()?;
    recover_replace_recovery(&root, &task_id, |target| grants.ensure_allowed(target))
}

#[tauri::command]
pub(crate) fn discard_workspace_replace(
    task_id: String,
    recovery: tauri::State<'_, ReplaceRecoveryState>,
) -> Result<bool, String> {
    let Ok(root) = recovery.root() else {
        return Ok(false);
    };
    discard_replace_recovery(&root, &task_id)
}
