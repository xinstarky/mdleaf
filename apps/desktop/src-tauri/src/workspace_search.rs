use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use base64::Engine as _;
use tauri::Manager;

use crate::atomic_file;
use crate::constants::*;
use crate::grants::Grants;
use crate::path_security::is_remote_or_device_path;
use crate::replace_recovery::{ReplaceRecoveryState, ReplaceRecoveryTask};
use crate::temp::create_unique_temp_file;
use crate::workspace_fs::{collect_workspace_files_exhaustive, WorkspaceScanInfo};

/// 工作区搜索命中：`line` 为 1 起始行号，`preview` 为该行去首尾空白后的片段。
#[derive(Debug, serde::Serialize)]
pub(crate) struct WorkspaceMatch {
    pub(crate) path: String,
    pub(crate) line: usize,
    pub(crate) preview: String,
}

#[derive(Debug, serde::Serialize)]
pub(crate) struct WorkspaceSearchResult {
    pub(crate) matches: Vec<WorkspaceMatch>,
    pub(crate) files_scanned: usize,
    pub(crate) skipped_large_files: usize,
    pub(crate) skipped_unreadable_files: usize,
    pub(crate) match_limit_reached: bool,
    pub(crate) scan: WorkspaceScanInfo,
}

/// 批量替换结果：改动文件数、替换次数与涉及的绝对路径。
#[derive(Debug, Clone, Default, serde::Serialize)]
pub(crate) struct WorkspaceReplaceResult {
    pub(crate) files_changed: usize,
    pub(crate) replacements: usize,
    pub(crate) files: Vec<String>,
    pub(crate) failed_files: Vec<String>,
    pub(crate) scanned_files: usize,
    pub(crate) skipped_large_files: usize,
    pub(crate) skipped_unreadable_files: usize,
    pub(crate) scan: WorkspaceScanInfo,
}

#[derive(Debug, serde::Serialize)]
pub(crate) struct WorkspaceReplacePreview {
    pub(crate) files_matched: usize,
    pub(crate) replacements: usize,
    pub(crate) files: Vec<String>,
    pub(crate) scanned_files: usize,
    pub(crate) skipped_large_files: usize,
    pub(crate) skipped_unreadable_files: usize,
    pub(crate) scan: WorkspaceScanInfo,
}

#[derive(Debug, Clone, Default, serde::Serialize)]
pub(crate) struct WorkspaceReplaceProgress {
    pub(crate) phase: String,
    pub(crate) processed: usize,
    pub(crate) total: usize,
    pub(crate) files_changed: usize,
    pub(crate) replacements: usize,
}

#[derive(Debug, Clone, serde::Serialize)]
pub(crate) struct WorkspaceReplaceJobStatus {
    pub(crate) job_id: String,
    pub(crate) state: String,
    pub(crate) progress: WorkspaceReplaceProgress,
    pub(crate) result: Option<WorkspaceReplaceResult>,
    pub(crate) error: Option<String>,
    pub(crate) rollback_failures: Vec<String>,
}

#[derive(Debug, Clone)]
struct WorkspaceReplaceJobShared(Arc<Mutex<WorkspaceReplaceJobStatus>>);

struct WorkspaceReplaceJobHandle {
    id: String,
    cancel: Arc<AtomicBool>,
    shared: WorkspaceReplaceJobShared,
}

#[derive(Default)]
pub(crate) struct WorkspaceReplaceJobs(Mutex<Option<WorkspaceReplaceJobHandle>>);

#[derive(Debug)]
pub(crate) struct WorkspaceReplaceTransaction {
    pub(crate) state: &'static str,
    pub(crate) result: WorkspaceReplaceResult,
    pub(crate) error: Option<String>,
    pub(crate) rollback_failures: Vec<String>,
}

#[derive(Debug, Clone)]
struct ReplaceBackup {
    original: PathBuf,
    backup: PathBuf,
}

fn new_replace_job_id() -> Result<String, String> {
    let mut bytes = [0u8; 18];
    getrandom::fill(&mut bytes).map_err(|error| format!("无法生成替换任务编号：{error}"))?;
    Ok(base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes))
}

fn progress_value(
    phase: &str,
    processed: usize,
    total: usize,
    result: &WorkspaceReplaceResult,
) -> WorkspaceReplaceProgress {
    WorkspaceReplaceProgress {
        phase: phase.to_string(),
        processed,
        total,
        files_changed: result.files_changed,
        replacements: result.replacements,
    }
}

fn update_replace_job(
    shared: &WorkspaceReplaceJobShared,
    update: impl FnOnce(&mut WorkspaceReplaceJobStatus),
) {
    if let Ok(mut status) = shared.0.lock() {
        update(&mut status);
    }
}

fn replace_job_snapshot(
    shared: &WorkspaceReplaceJobShared,
) -> Result<WorkspaceReplaceJobStatus, String> {
    shared
        .0
        .lock()
        .map(|status| status.clone())
        .map_err(|error| error.to_string())
}

fn create_system_replace_backup(contents: &str) -> Result<PathBuf, String> {
    let (path, mut file) = create_unique_temp_file("mdleaf-replace-backup", ".txt")?;
    let written = file
        .write_all(contents.as_bytes())
        .and_then(|()| file.flush())
        .and_then(|()| file.sync_all());
    if let Err(error) = written {
        drop(file);
        let _ = fs::remove_file(&path);
        return Err(format!("无法创建替换回滚备份：{error}"));
    }
    Ok(path)
}

fn create_replace_backup(
    contents: &str,
    original: &Path,
    task: &mut Option<ReplaceRecoveryTask>,
    recovery: Option<(&Path, &str)>,
) -> Result<PathBuf, String> {
    let Some((root, task_id)) = recovery else {
        return create_system_replace_backup(contents);
    };
    if task.is_none() {
        *task = Some(ReplaceRecoveryTask::create(root, task_id)?);
    }
    task.as_mut()
        .ok_or_else(|| "无法创建替换恢复任务".to_string())?
        .record_backup(original, contents)
}

fn rollback_replacements<F>(
    backups: &[ReplaceBackup],
    ensure_write: &mut F,
    progress: &mut impl FnMut(WorkspaceReplaceProgress),
) -> Vec<String>
where
    F: FnMut(&Path) -> Result<(), String>,
{
    let mut failures = Vec::new();
    let total = backups.len();
    for (index, backup) in backups.iter().rev().enumerate() {
        progress(WorkspaceReplaceProgress {
            phase: "rolling-back".to_string(),
            processed: index,
            total,
            files_changed: 0,
            replacements: 0,
        });
        let restored = ensure_write(&backup.original)
            .and_then(|()| {
                fs::read(&backup.backup)
                    .map_err(|error| format!("{}: {error}", backup.backup.display()))
            })
            .and_then(|bytes| {
                atomic_file::atomic_write(&backup.original, &bytes)
                    .map_err(|error| format!("{}: {error}", backup.original.display()))
            });
        if let Err(error) = restored {
            failures.push(format!(
                "{}（备份保留于 {}）：{error}",
                backup.original.display(),
                backup.backup.display()
            ))
        }
    }
    progress(WorkspaceReplaceProgress {
        phase: "rolling-back".to_string(),
        processed: total,
        total,
        files_changed: 0,
        replacements: 0,
    });
    failures
}

fn cleanup_replace_backups(backups: Vec<ReplaceBackup>) -> Vec<String> {
    let mut failures = Vec::new();
    for backup in backups {
        if let Err(error) = fs::remove_file(&backup.backup) {
            failures.push(format!("{}: {error}", backup.backup.to_string_lossy()));
        }
    }
    failures
}

fn cleanup_after_rollback(
    task: &mut Option<ReplaceRecoveryTask>,
    backups: &[ReplaceBackup],
    rollback_failures: &[String],
) -> Vec<String> {
    if !rollback_failures.is_empty() {
        return Vec::new();
    }
    if let Some(task) = task.take() {
        return task.remove().err().into_iter().collect();
    }
    cleanup_replace_backups(backups.to_vec())
}

fn rollback_and_cleanup<F, P>(
    rollback_backups: &[ReplaceBackup],
    cleanup_backups: &[ReplaceBackup],
    ensure_write: &mut F,
    progress: &mut P,
    task: &mut Option<ReplaceRecoveryTask>,
) -> Vec<String>
where
    F: FnMut(&Path) -> Result<(), String>,
    P: FnMut(WorkspaceReplaceProgress),
{
    let rollback_failures = rollback_replacements(rollback_backups, ensure_write, progress);
    let mut failures = rollback_failures.clone();
    failures.extend(cleanup_after_rollback(
        task,
        cleanup_backups,
        &rollback_failures,
    ));
    failures
}

/// 按搜索选项编译工作区正则：字面查询先转义，全词时用 `\b` 包裹。
pub(crate) fn build_workspace_regex(
    query: &str,
    case_sensitive: bool,
    regex: bool,
    whole_word: bool,
) -> Result<regex::Regex, String> {
    let trimmed = query.trim();
    let mut pattern = if regex {
        trimmed.to_string()
    } else {
        regex::escape(trimmed)
    };
    if whole_word {
        pattern = format!(r"\b(?:{pattern})\b");
    }
    regex::RegexBuilder::new(&pattern)
        .case_insensitive(!case_sensitive)
        .build()
        .map_err(|error| format!("正则表达式无效：{error}"))
}

/// 文件名/路径过滤：filter 含 `/` 时匹配相对 root 的路径，否则只匹配文件名；
/// 支持 `*` / `?` 通配符，不含通配符时按子串匹配。
pub(crate) fn file_filter_matches(
    root: &Path,
    file: &Path,
    filter: &str,
    case_sensitive: bool,
) -> bool {
    let trimmed = filter.trim();
    if trimmed.is_empty() {
        return true;
    }
    let relative = file
        .strip_prefix(root)
        .unwrap_or(file)
        .to_string_lossy()
        .replace('\\', "/");
    let target = if trimmed.contains('/') {
        relative
    } else {
        file.file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or(relative)
    };
    if trimmed.contains('*') || trimmed.contains('?') {
        let pattern = regex::escape(trimmed)
            .replace(r"\*", ".*")
            .replace(r"\?", ".");
        let anchored = format!("^{pattern}$");
        return regex::RegexBuilder::new(&anchored)
            .case_insensitive(!case_sensitive)
            .build()
            .is_ok_and(|compiled| compiled.is_match(&target));
    }
    if case_sensitive {
        target.contains(trimmed)
    } else {
        target.to_lowercase().contains(&trimmed.to_lowercase())
    }
}

/// 把行内字节偏移换算成字符下标，供预览截断使用。
pub(crate) fn char_index_for_byte(line: &str, byte: usize) -> usize {
    line.char_indices()
        .take_while(|(index, _)| *index < byte)
        .count()
}

/// 生成匹配行预览：整行未超上限原样返回；超出时以匹配为中心截断并加 `…`。
pub(crate) fn build_match_preview(
    line_chars: &[char],
    match_start: usize,
    match_end: usize,
    max_chars: usize,
) -> String {
    let leading = line_chars
        .iter()
        .take_while(|ch| ch.is_whitespace())
        .count();
    let trailing = line_chars
        .iter()
        .rev()
        .take_while(|ch| ch.is_whitespace())
        .count();
    let trimmed_end = line_chars.len().saturating_sub(trailing).max(leading);
    let trimmed = &line_chars[leading..trimmed_end];
    if trimmed.len() <= max_chars {
        return trimmed.iter().collect();
    }
    let start = match_start.saturating_sub(leading).min(trimmed.len());
    let end = match_end
        .saturating_sub(leading)
        .min(trimmed.len())
        .max(start);
    let match_len = end - start;
    if max_chars <= 2 || match_len >= max_chars.saturating_sub(2) {
        let mut out = String::new();
        if start > 0 {
            out.push('…');
        }
        out.extend(&trimmed[start..end]);
        if end < trimmed.len() {
            out.push('…');
        }
        return out;
    }
    let inner = max_chars - 2;
    let pad = inner - match_len;
    let mut window_start = start.saturating_sub(pad / 2);
    let window_end = (window_start + inner).min(trimmed.len());
    if window_end - window_start < inner {
        window_start = window_end.saturating_sub(inner);
    }
    let mut out = String::new();
    if window_start > 0 {
        out.push('…');
    }
    out.extend(&trimmed[window_start..window_end]);
    if window_end < trimmed.len() {
        out.push('…');
    }
    out
}

/// 在工作区文件列表里逐行搜索 `query`。
///
/// 结果按 `files` 顺序、行号、行内匹配位置排列；超过 `max_matches` 立即停止。
/// 返回的 `path` 始终是传入文件的完整路径。
#[cfg(test)]
#[allow(clippy::too_many_arguments)]
pub(crate) fn search_workspace_files(
    root: &Path,
    files: &[PathBuf],
    query: &str,
    case_sensitive: bool,
    regex: bool,
    whole_word: bool,
    file_filter: &str,
    max_matches: usize,
    max_bytes: u64,
) -> Result<Vec<WorkspaceMatch>, String> {
    Ok(search_workspace_files_report(
        root,
        files,
        query,
        case_sensitive,
        regex,
        whole_word,
        file_filter,
        max_matches,
        max_bytes,
    )?
    .matches)
}

#[allow(clippy::too_many_arguments)]
fn search_workspace_files_report(
    root: &Path,
    files: &[PathBuf],
    query: &str,
    case_sensitive: bool,
    regex: bool,
    whole_word: bool,
    file_filter: &str,
    max_matches: usize,
    max_bytes: u64,
) -> Result<WorkspaceSearchResult, String> {
    let mut result = WorkspaceSearchResult {
        matches: Vec::new(),
        files_scanned: 0,
        skipped_large_files: 0,
        skipped_unreadable_files: 0,
        match_limit_reached: false,
        scan: WorkspaceScanInfo::default(),
    };
    if query.trim().is_empty() || max_matches == 0 {
        return Ok(result);
    }
    let compiled = build_workspace_regex(query, case_sensitive, regex, whole_word)?;
    for file in files {
        if result.matches.len() >= max_matches {
            result.match_limit_reached = true;
            break;
        }
        if !file_filter_matches(root, file, file_filter, case_sensitive) {
            continue;
        }
        let metadata = match fs::metadata(file) {
            Ok(metadata) => metadata,
            Err(_) => {
                result.skipped_unreadable_files += 1;
                continue;
            }
        };
        if !metadata.is_file() {
            result.skipped_unreadable_files += 1;
            continue;
        }
        if metadata.len() > max_bytes {
            result.skipped_large_files += 1;
            continue;
        }
        let Ok(contents) = fs::read_to_string(file) else {
            result.skipped_unreadable_files += 1;
            continue;
        };
        result.files_scanned += 1;
        let path_text = file.to_string_lossy().into_owned();
        for (index, line) in contents.lines().enumerate() {
            if result.matches.len() >= max_matches {
                result.match_limit_reached = true;
                return Ok(result);
            }
            let line_chars: Vec<char> = line.chars().collect();
            for found in compiled.find_iter(line) {
                if result.matches.len() >= max_matches {
                    result.match_limit_reached = true;
                    return Ok(result);
                }
                let start = char_index_for_byte(line, found.start());
                let end = char_index_for_byte(line, found.end());
                result.matches.push(WorkspaceMatch {
                    path: path_text.clone(),
                    line: index + 1,
                    preview: build_match_preview(
                        &line_chars,
                        start,
                        end,
                        WORKSPACE_PREVIEW_MAX_CHARS,
                    ),
                });
            }
        }
    }
    result.match_limit_reached = result.matches.len() >= max_matches;
    Ok(result)
}

/// 在给定文件列表里批量替换匹配内容，只写回发生变化的文件。
#[cfg(test)]
#[allow(clippy::too_many_arguments)]
pub(crate) fn replace_in_workspace_files<F>(
    root: &Path,
    files: &[PathBuf],
    query: &str,
    replacement: &str,
    case_sensitive: bool,
    regex: bool,
    whole_word: bool,
    file_filter: &str,
    max_bytes: u64,
    ensure_write: F,
) -> Result<WorkspaceReplaceResult, String>
where
    F: FnMut(&Path) -> Result<(), String>,
{
    process_workspace_replacements(
        root,
        files,
        query,
        replacement,
        case_sensitive,
        regex,
        whole_word,
        file_filter,
        max_bytes,
        true,
        ensure_write,
    )
}

#[allow(clippy::too_many_arguments)]
fn process_workspace_replacements<F>(
    root: &Path,
    files: &[PathBuf],
    query: &str,
    replacement: &str,
    case_sensitive: bool,
    regex: bool,
    whole_word: bool,
    file_filter: &str,
    max_bytes: u64,
    write: bool,
    mut ensure_write: F,
) -> Result<WorkspaceReplaceResult, String>
where
    F: FnMut(&Path) -> Result<(), String>,
{
    let mut result = WorkspaceReplaceResult::default();
    if query.trim().is_empty() {
        return Ok(result);
    }
    let compiled = build_workspace_regex(query, case_sensitive, regex, whole_word)?;
    for file in files {
        if !file_filter_matches(root, file, file_filter, case_sensitive) {
            continue;
        }
        let metadata = match fs::metadata(file) {
            Ok(metadata) => metadata,
            Err(_) => {
                result.skipped_unreadable_files += 1;
                continue;
            }
        };
        if !metadata.is_file() {
            result.skipped_unreadable_files += 1;
            continue;
        }
        if metadata.len() > max_bytes {
            result.skipped_large_files += 1;
            continue;
        }
        let Ok(contents) = fs::read_to_string(file) else {
            result.skipped_unreadable_files += 1;
            continue;
        };
        result.scanned_files += 1;
        let count = compiled.find_iter(&contents).count();
        if count == 0 {
            continue;
        }
        let replaced = if regex {
            compiled.replace_all(&contents, replacement)
        } else {
            compiled.replace_all(&contents, regex::NoExpand(replacement))
        };
        if replaced.as_ref() == contents {
            continue;
        }
        if write {
            let written = ensure_write(file).and_then(|_| {
                atomic_file::atomic_write(file, replaced.as_ref().as_bytes())
                    .map_err(|error| format!("{}: {error}", file.display()))
            });
            if written.is_err() {
                result
                    .failed_files
                    .push(file.to_string_lossy().into_owned());
                continue;
            }
        }
        result.files_changed += 1;
        result.replacements += count;
        result.files.push(file.to_string_lossy().into_owned());
    }
    Ok(result)
}

#[allow(clippy::too_many_arguments)]
fn replace_workspace_transaction_inner<F, C, P>(
    root: &Path,
    files: &[PathBuf],
    query: &str,
    replacement: &str,
    case_sensitive: bool,
    regex: bool,
    whole_word: bool,
    file_filter: &str,
    max_bytes: u64,
    recovery: Option<(&Path, &str)>,
    mut ensure_write: F,
    should_cancel: C,
    mut progress: P,
) -> Result<WorkspaceReplaceTransaction, String>
where
    F: FnMut(&Path) -> Result<(), String>,
    C: Fn() -> bool,
    P: FnMut(WorkspaceReplaceProgress),
{
    let compiled = build_workspace_regex(query, case_sensitive, regex, whole_word)?;
    let candidates: Vec<&PathBuf> = files
        .iter()
        .filter(|file| file_filter_matches(root, file, file_filter, case_sensitive))
        .collect();
    let total = candidates.len();
    let mut result = WorkspaceReplaceResult::default();
    let mut backups: Vec<ReplaceBackup> = Vec::new();
    let mut recovery_task: Option<ReplaceRecoveryTask> = None;
    progress(progress_value("replacing", 0, total, &result));

    for (index, file) in candidates.iter().enumerate() {
        if should_cancel() {
            let rollback_failures = rollback_and_cleanup(
                &backups,
                &backups,
                &mut ensure_write,
                &mut progress,
                &mut recovery_task,
            );
            result.files_changed = 0;
            result.replacements = 0;
            result.files.clear();
            return Ok(WorkspaceReplaceTransaction {
                state: if rollback_failures.is_empty() {
                    "cancelled"
                } else {
                    "failed"
                },
                result,
                error: (!rollback_failures.is_empty())
                    .then_some("取消时部分文件恢复失败".to_string()),
                rollback_failures,
            });
        }

        'file: {
            let metadata = match fs::metadata(file) {
                Ok(metadata) => metadata,
                Err(_) => {
                    result.skipped_unreadable_files += 1;
                    break 'file;
                }
            };
            if !metadata.is_file() {
                result.skipped_unreadable_files += 1;
                break 'file;
            }
            if metadata.len() > max_bytes {
                result.skipped_large_files += 1;
                break 'file;
            }
            let Ok(contents) = fs::read_to_string(file) else {
                result.skipped_unreadable_files += 1;
                break 'file;
            };
            result.scanned_files += 1;
            let count = compiled.find_iter(&contents).count();
            if count == 0 {
                break 'file;
            }
            let replaced = if regex {
                compiled.replace_all(&contents, replacement)
            } else {
                compiled.replace_all(&contents, regex::NoExpand(replacement))
            };
            if replaced.as_ref() == contents {
                break 'file;
            }
            let backup_path =
                match create_replace_backup(&contents, file, &mut recovery_task, recovery) {
                    Ok(path) => path,
                    Err(error) => {
                        let rollback_failures = rollback_and_cleanup(
                            &backups,
                            &backups,
                            &mut ensure_write,
                            &mut progress,
                            &mut recovery_task,
                        );
                        result.files_changed = 0;
                        result.replacements = 0;
                        result.files.clear();
                        return Ok(WorkspaceReplaceTransaction {
                            state: if rollback_failures.is_empty() {
                                "rolled-back"
                            } else {
                                "failed"
                            },
                            result,
                            error: Some(error),
                            rollback_failures,
                        });
                    }
                };
            backups.push(ReplaceBackup {
                original: (*file).clone(),
                backup: backup_path,
            });
            let written = ensure_write(file).and_then(|()| {
                atomic_file::atomic_write(file, replaced.as_ref().as_bytes())
                    .map_err(|error| format!("{}: {error}", file.display()))
            });
            if let Err(error) = written {
                result
                    .failed_files
                    .push(file.to_string_lossy().into_owned());
                // atomic_write 失败保证当前目标未被替换，只回滚此前已修改的文件；
                // 当前备份仍参与统一清理，避免留下临时文件。
                let rollback_backups = &backups[..backups.len().saturating_sub(1)];
                let rollback_failures = rollback_and_cleanup(
                    rollback_backups,
                    &backups,
                    &mut ensure_write,
                    &mut progress,
                    &mut recovery_task,
                );
                result.files_changed = 0;
                result.replacements = 0;
                result.files.clear();
                return Ok(WorkspaceReplaceTransaction {
                    state: if rollback_failures.is_empty() {
                        "rolled-back"
                    } else {
                        "failed"
                    },
                    result,
                    error: Some(error),
                    rollback_failures,
                });
            }
            result.files_changed += 1;
            result.replacements += count;
            result.files.push(file.to_string_lossy().into_owned());
        }
        progress(progress_value("replacing", index + 1, total, &result));
    }

    if should_cancel() {
        let rollback_failures = rollback_and_cleanup(
            &backups,
            &backups,
            &mut ensure_write,
            &mut progress,
            &mut recovery_task,
        );
        result.files_changed = 0;
        result.replacements = 0;
        result.files.clear();
        return Ok(WorkspaceReplaceTransaction {
            state: if rollback_failures.is_empty() {
                "cancelled"
            } else {
                "failed"
            },
            result,
            error: (!rollback_failures.is_empty()).then_some("取消时部分文件恢复失败".to_string()),
            rollback_failures,
        });
    }

    let rollback_failures = if let Some(mut task) = recovery_task.take() {
        match task.mark_completed() {
            Ok(()) => task.remove().err().into_iter().collect(),
            Err(error) => {
                let rollback_failures =
                    rollback_replacements(&backups, &mut ensure_write, &mut progress);
                let mut failures = rollback_failures.clone();
                if rollback_failures.is_empty() {
                    if let Err(cleanup_error) = task.remove() {
                        failures.push(format!(
                            "完成标记保存失败后无法清理恢复目录：{cleanup_error}"
                        ));
                    }
                }
                result.files_changed = 0;
                result.replacements = 0;
                result.files.clear();
                return Ok(WorkspaceReplaceTransaction {
                    state: if failures.is_empty() {
                        "rolled-back"
                    } else {
                        "failed"
                    },
                    result,
                    error: Some(format!("无法保存批量替换完成标记：{error}")),
                    rollback_failures: failures,
                });
            }
        }
    } else {
        cleanup_replace_backups(backups)
    };
    progress(progress_value("completed", total, total, &result));
    Ok(WorkspaceReplaceTransaction {
        state: "completed",
        result,
        error: None,
        rollback_failures,
    })
}

#[allow(clippy::too_many_arguments)]
#[cfg(test)]
pub(crate) fn replace_workspace_transaction<F, C, P>(
    root: &Path,
    files: &[PathBuf],
    query: &str,
    replacement: &str,
    case_sensitive: bool,
    regex: bool,
    whole_word: bool,
    file_filter: &str,
    max_bytes: u64,
    ensure_write: F,
    should_cancel: C,
    progress: P,
) -> Result<WorkspaceReplaceTransaction, String>
where
    F: FnMut(&Path) -> Result<(), String>,
    C: Fn() -> bool,
    P: FnMut(WorkspaceReplaceProgress),
{
    replace_workspace_transaction_inner(
        root,
        files,
        query,
        replacement,
        case_sensitive,
        regex,
        whole_word,
        file_filter,
        max_bytes,
        None,
        ensure_write,
        should_cancel,
        progress,
    )
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn replace_workspace_transaction_with_recovery<F, C, P>(
    root: &Path,
    files: &[PathBuf],
    query: &str,
    replacement: &str,
    case_sensitive: bool,
    regex: bool,
    whole_word: bool,
    file_filter: &str,
    max_bytes: u64,
    recovery_root: &Path,
    task_id: &str,
    ensure_write: F,
    should_cancel: C,
    progress: P,
) -> Result<WorkspaceReplaceTransaction, String>
where
    F: FnMut(&Path) -> Result<(), String>,
    C: Fn() -> bool,
    P: FnMut(WorkspaceReplaceProgress),
{
    replace_workspace_transaction_inner(
        root,
        files,
        query,
        replacement,
        case_sensitive,
        regex,
        whole_word,
        file_filter,
        max_bytes,
        Some((recovery_root, task_id)),
        ensure_write,
        should_cancel,
        progress,
    )
}

/// 在工作区内全文搜索 Markdown 文件；只允许搜索已授权目录。
#[tauri::command]
pub(crate) fn search_workspace(
    root: String,
    query: String,
    case_sensitive: bool,
    regex: bool,
    whole_word: bool,
    file_filter: String,
    grants: tauri::State<'_, Grants>,
) -> Result<WorkspaceSearchResult, String> {
    let raw = PathBuf::from(&root);
    if is_remote_or_device_path(&raw) {
        return Err(format!("{}: 不支持网络或设备路径", raw.display()));
    }
    let canonical = raw
        .canonicalize()
        .map_err(|error| format!("{}: {error}", raw.display()))?;
    if !canonical.is_dir() {
        return Err(format!("{}: 不是文件夹", canonical.display()));
    }
    grants.ensure_readable_dir(&canonical)?;
    if query.trim().is_empty() {
        return Ok(WorkspaceSearchResult {
            matches: Vec::new(),
            files_scanned: 0,
            skipped_large_files: 0,
            skipped_unreadable_files: 0,
            match_limit_reached: false,
            scan: WorkspaceScanInfo::default(),
        });
    }
    let collected = collect_workspace_files_exhaustive(&canonical);
    let mut result = search_workspace_files_report(
        &canonical,
        &collected.files,
        &query,
        case_sensitive,
        regex,
        whole_word,
        &file_filter,
        WORKSPACE_SEARCH_MAX_MATCHES,
        WORKSPACE_SEARCH_MAX_BYTES,
    )?;
    result.scan = collected.scan;
    Ok(result)
}

/// 预览工作区批量替换的完整影响范围，不写入文件。
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub(crate) fn preview_workspace_replace(
    root: String,
    query: String,
    replacement: String,
    case_sensitive: bool,
    regex: bool,
    whole_word: bool,
    file_filter: String,
    grants: tauri::State<'_, Grants>,
) -> Result<WorkspaceReplacePreview, String> {
    let canonical = crate::workspace_fs::authorized_workspace_root(&root, &grants)?;
    if query.trim().is_empty() {
        return Ok(WorkspaceReplacePreview {
            files_matched: 0,
            replacements: 0,
            files: Vec::new(),
            scanned_files: 0,
            skipped_large_files: 0,
            skipped_unreadable_files: 0,
            scan: WorkspaceScanInfo::default(),
        });
    }
    let collected = collect_workspace_files_exhaustive(&canonical);
    let mut result = process_workspace_replacements(
        &canonical,
        &collected.files,
        &query,
        &replacement,
        case_sensitive,
        regex,
        whole_word,
        &file_filter,
        MAX_TEXT_BYTES,
        false,
        |_| Ok(()),
    )?;
    result.scan = collected.scan;
    Ok(WorkspaceReplacePreview {
        files_matched: result.files_changed,
        replacements: result.replacements,
        files: result.files,
        scanned_files: result.scanned_files,
        skipped_large_files: result.skipped_large_files,
        skipped_unreadable_files: result.skipped_unreadable_files,
        scan: result.scan,
    })
}

#[allow(clippy::too_many_arguments)]
fn execute_replace_job(
    app: tauri::AppHandle,
    job_id: String,
    root: String,
    query: String,
    replacement: String,
    case_sensitive: bool,
    regex: bool,
    whole_word: bool,
    file_filter: String,
    shared: WorkspaceReplaceJobShared,
    cancel: Arc<AtomicBool>,
) {
    let transaction = (|| -> Result<WorkspaceReplaceTransaction, String> {
        let grants = app.state::<Grants>();
        let canonical = crate::workspace_fs::authorized_workspace_root(&root, &grants)?;
        if query.trim().is_empty() {
            return Ok(WorkspaceReplaceTransaction {
                state: "completed",
                result: WorkspaceReplaceResult::default(),
                error: None,
                rollback_failures: Vec::new(),
            });
        }
        update_replace_job(&shared, |status| {
            status.progress.phase = "scanning".to_string();
        });
        let recovery_root = app.state::<ReplaceRecoveryState>().root()?;
        let collected = collect_workspace_files_exhaustive(&canonical);
        let mut transaction = replace_workspace_transaction_with_recovery(
            &canonical,
            &collected.files,
            &query,
            &replacement,
            case_sensitive,
            regex,
            whole_word,
            &file_filter,
            MAX_TEXT_BYTES,
            &recovery_root,
            &job_id,
            |file| grants.ensure_allowed(file),
            || cancel.load(Ordering::Acquire),
            |progress| {
                update_replace_job(&shared, |status| {
                    status.progress = progress;
                });
            },
        )?;
        transaction.result.scan = collected.scan;
        Ok(transaction)
    })();
    update_replace_job(&shared, |status| match transaction {
        Ok(transaction) => {
            status.state = transaction.state.to_string();
            status.result = Some(transaction.result);
            status.error = transaction.error;
            status.rollback_failures = transaction.rollback_failures;
        }
        Err(error) => {
            status.state = "failed".to_string();
            status.error = Some(error);
        }
    });
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub(crate) fn start_workspace_replace(
    app: tauri::AppHandle,
    root: String,
    query: String,
    replacement: String,
    case_sensitive: bool,
    regex: bool,
    whole_word: bool,
    file_filter: String,
    jobs: tauri::State<'_, WorkspaceReplaceJobs>,
) -> Result<String, String> {
    let canonical = crate::workspace_fs::authorized_workspace_root(&root, &app.state::<Grants>())?;
    let _ = canonical;
    app.state::<ReplaceRecoveryState>().root()?;
    let mut guard = jobs.0.lock().map_err(|error| error.to_string())?;
    if let Some(previous) = guard.as_ref() {
        if previous
            .shared
            .0
            .lock()
            .map(|status| status.state == "running")
            .unwrap_or(false)
        {
            return Err("已有批量替换任务正在运行".to_string());
        }
    }
    let job_id = new_replace_job_id()?;
    let shared = WorkspaceReplaceJobShared(Arc::new(Mutex::new(WorkspaceReplaceJobStatus {
        job_id: job_id.clone(),
        state: "running".to_string(),
        progress: WorkspaceReplaceProgress {
            phase: "scanning".to_string(),
            ..WorkspaceReplaceProgress::default()
        },
        result: None,
        error: None,
        rollback_failures: Vec::new(),
    })));
    let cancel = Arc::new(AtomicBool::new(false));
    *guard = Some(WorkspaceReplaceJobHandle {
        id: job_id.clone(),
        cancel: Arc::clone(&cancel),
        shared: shared.clone(),
    });
    drop(guard);
    let worker_app = app.clone();
    let worker_job_id = job_id.clone();
    std::thread::spawn(move || {
        execute_replace_job(
            worker_app,
            worker_job_id,
            root,
            query,
            replacement,
            case_sensitive,
            regex,
            whole_word,
            file_filter,
            shared,
            cancel,
        );
    });
    Ok(job_id)
}

#[tauri::command]
pub(crate) fn workspace_replace_status(
    job_id: String,
    jobs: tauri::State<'_, WorkspaceReplaceJobs>,
) -> Result<WorkspaceReplaceJobStatus, String> {
    let guard = jobs.0.lock().map_err(|error| error.to_string())?;
    let Some(job) = guard.as_ref() else {
        return Err("没有批量替换任务".to_string());
    };
    if job.id != job_id {
        return Err("批量替换任务不存在或已过期".to_string());
    }
    replace_job_snapshot(&job.shared)
}

#[tauri::command]
pub(crate) fn cancel_workspace_replace(
    job_id: String,
    jobs: tauri::State<'_, WorkspaceReplaceJobs>,
) -> Result<bool, String> {
    let guard = jobs.0.lock().map_err(|error| error.to_string())?;
    let Some(job) = guard.as_ref() else {
        return Ok(false);
    };
    if job.id != job_id {
        return Ok(false);
    }
    let running = job
        .shared
        .0
        .lock()
        .map(|status| status.state == "running")
        .unwrap_or(false);
    if running {
        job.cancel.store(true, Ordering::Release);
    }
    Ok(running)
}

/// 在工作区内批量替换 Markdown 文件中的匹配内容；完整遍历，不沿用目录树截断结果。
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub(crate) fn replace_workspace(
    root: String,
    query: String,
    replacement: String,
    case_sensitive: bool,
    regex: bool,
    whole_word: bool,
    file_filter: String,
    grants: tauri::State<'_, Grants>,
) -> Result<WorkspaceReplaceResult, String> {
    let canonical = crate::workspace_fs::authorized_workspace_root(&root, &grants)?;
    if query.trim().is_empty() {
        return Ok(WorkspaceReplaceResult::default());
    }
    let collected = collect_workspace_files_exhaustive(&canonical);
    let mut result = process_workspace_replacements(
        &canonical,
        &collected.files,
        &query,
        &replacement,
        case_sensitive,
        regex,
        whole_word,
        &file_filter,
        MAX_TEXT_BYTES,
        true,
        |file| grants.ensure_allowed(file),
    )?;
    result.scan = collected.scan;
    Ok(result)
}
