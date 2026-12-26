use std::fs;
use std::path::{Path, PathBuf};

use crate::atomic_file;
use crate::constants::*;
use crate::grants::Grants;
use crate::path_security::is_remote_or_device_path;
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
#[derive(Debug, Default, serde::Serialize)]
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
