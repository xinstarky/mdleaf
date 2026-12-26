use std::collections::HashSet;
use std::fs;
use std::sync::LazyLock;

use crate::constants::MAX_TEXT_BYTES;
use crate::grants::Grants;
use crate::workspace_fs::{
    authorized_workspace_root, collect_workspace_files_exhaustive, WorkspaceScanInfo,
};

/// 与 `@mdleaf/core` 的 `KNOWLEDGE_CONTRACT_VERSION` 保持一致。
///
/// TypeScript 端是规范实现；这里只作为工作区批量扫描的性能执行器。语义变更必须先
/// 更新 `packages/core/test/fixtures/knowledge-conformance.json` 并递增契约版本。
pub(crate) const KNOWLEDGE_CONTRACT_VERSION: u32 = 1;

/// 工作区知识索引条目：标题、标签与双链目标。
#[derive(Debug, serde::Serialize)]
pub(crate) struct KnowledgeEntry {
    pub(crate) path: String,
    pub(crate) title: String,
    pub(crate) tags: Vec<String>,
    pub(crate) links: Vec<String>,
}

#[derive(Debug, serde::Serialize)]
pub(crate) struct WorkspaceKnowledgeResult {
    pub(crate) contract_version: u32,
    pub(crate) entries: Vec<KnowledgeEntry>,
    pub(crate) skipped_large_files: usize,
    pub(crate) skipped_unreadable_files: usize,
    pub(crate) scan: WorkspaceScanInfo,
}

pub(crate) static INLINE_TAG_REGEX: LazyLock<regex::Regex> = LazyLock::new(|| {
    regex::Regex::new(r"(?:^|[\s(（,，;；])#([\p{L}\p{N}_/-]+)").expect("inline tag regex")
});

pub(crate) static WIKI_LINK_REGEX: LazyLock<regex::Regex> =
    LazyLock::new(|| regex::Regex::new(r"\[\[([^\[\]]+)\]\]").expect("wiki link regex"));

#[derive(Clone, Copy, PartialEq, Eq)]
struct KnowledgeFence {
    marker: char,
    length: usize,
}

fn knowledge_fence_change(
    line: &str,
    fence: Option<KnowledgeFence>,
) -> (Option<KnowledgeFence>, bool) {
    let trimmed = line.trim_start();
    let marker = if trimmed.starts_with("```") {
        Some('`')
    } else if trimmed.starts_with("~~~") {
        Some('~')
    } else {
        None
    };
    let Some(marker) = marker else {
        return (fence, false);
    };
    let length = trimmed.chars().take_while(|ch| *ch == marker).count();
    let rest: String = trimmed.chars().skip(length).collect();
    if let Some(open) = fence {
        if open.marker == marker && length >= open.length && rest.trim().is_empty() {
            return (None, true);
        }
        return (Some(open), false);
    }
    if marker == '`' && rest.contains('`') {
        return (None, false);
    }
    (Some(KnowledgeFence { marker, length }), true)
}

fn knowledge_mask_inline_code_lines(lines: &[&str]) -> Vec<String> {
    let joined = lines.join("\n");
    let chars: Vec<char> = joined.chars().collect();
    let mut masked = chars.clone();
    let mut index = 0;
    while index < chars.len() {
        let ch = chars[index];
        if ch == '\\' && index + 1 < chars.len() {
            index += 2;
            continue;
        }
        if ch != '`' {
            index += 1;
            continue;
        }
        let mut run = 1;
        while chars.get(index + run) == Some(&'`') {
            run += 1;
        }
        let mut cursor = index + run;
        let mut close = None;
        while cursor < chars.len() {
            if chars[cursor] != '`' {
                cursor += 1;
                continue;
            }
            let mut candidate = 1;
            while chars.get(cursor + candidate) == Some(&'`') {
                candidate += 1;
            }
            if candidate == run {
                close = Some(cursor);
                break;
            }
            cursor += candidate;
        }
        let Some(close) = close else {
            index += run;
            continue;
        };
        for value in masked.iter_mut().take(close + run).skip(index) {
            if *value != '\n' {
                *value = ' ';
            }
        }
        index = close + run;
    }
    let mut result: Vec<String> = Vec::with_capacity(lines.len());
    let mut line = String::new();
    for ch in masked {
        if ch == '\n' {
            result.push(line);
            line = String::new();
        } else {
            line.push(ch);
        }
    }
    result.push(line);
    result
}

fn knowledge_collect_block(
    lines: &[&str],
    title: &mut Option<String>,
    tags: &mut Vec<String>,
    links: &mut Vec<String>,
) {
    let masked_lines = knowledge_mask_inline_code_lines(lines);
    for (line, masked) in lines.iter().zip(masked_lines) {
        if title.is_none() && masked.trim_start().starts_with('#') {
            *title = knowledge_parse_heading(line);
        }
        for captures in INLINE_TAG_REGEX.captures_iter(&masked) {
            if let Some(matched) = captures.get(1) {
                let tag = knowledge_clean_inline_tag(matched.as_str());
                if !tag.is_empty() {
                    tags.push(tag);
                }
            }
        }
        for captures in WIKI_LINK_REGEX.captures_iter(&masked) {
            if let Some(matched) = captures.get(1) {
                let raw = matched.as_str();
                let before_pipe = raw.split('|').next().unwrap_or("");
                let target = before_pipe.split('#').next().unwrap_or("").trim();
                if !target.is_empty() {
                    links.push(target.to_string());
                }
            }
        }
    }
}

pub(crate) fn knowledge_strip_tag(raw: &str) -> String {
    let trimmed = raw.trim();
    let unquoted = if trimmed.len() >= 2 {
        let first = trimmed.as_bytes()[0];
        let last = trimmed.as_bytes()[trimmed.len() - 1];
        if (first == b'"' && last == b'"') || (first == b'\'' && last == b'\'') {
            &trimmed[1..trimmed.len() - 1]
        } else {
            trimmed
        }
    } else {
        trimmed
    };
    let without_hash = unquoted.trim().trim_start_matches('#').trim();
    without_hash
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

pub(crate) fn knowledge_split_tags(value: &str) -> Vec<String> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }
    let stripped = if trimmed.len() >= 2
        && ((trimmed.starts_with('"') && trimmed.ends_with('"'))
            || (trimmed.starts_with('\'') && trimmed.ends_with('\'')))
    {
        &trimmed[1..trimmed.len() - 1]
    } else {
        trimmed
    };
    let parts: Vec<&str> =
        if trimmed.starts_with('[') && trimmed.ends_with(']') && trimmed.len() >= 2 {
            trimmed[1..trimmed.len() - 1].split([',', '，']).collect()
        } else {
            stripped
                .split(|ch: char| ch == ',' || ch == '，' || ch.is_whitespace())
                .collect()
        };
    parts
        .into_iter()
        .map(knowledge_strip_tag)
        .filter(|tag| !tag.is_empty())
        .collect()
}

pub(crate) fn knowledge_clean_inline_tag(raw: &str) -> String {
    raw.trim_end_matches(['-', '/']).to_string()
}

/// frontmatter 的正文起止行号（`start` 为正文第一行，`end` 为闭合分隔行）。
pub(crate) fn knowledge_frontmatter_range(lines: &[&str]) -> Option<(usize, usize)> {
    let first = lines.first()?.trim();
    if first != "---" && first != "+++" {
        return None;
    }
    for (index, line) in lines.iter().enumerate().skip(1) {
        if line.trim() == first {
            return Some((1, index));
        }
    }
    None
}

pub(crate) fn knowledge_parse_heading(line: &str) -> Option<String> {
    let trimmed = line.trim_start();
    let rest = trimmed.strip_prefix('#')?;
    if !rest.chars().next().is_some_and(char::is_whitespace) {
        return None;
    }
    let text = rest.trim().trim_end_matches('#').trim_end();
    if text.is_empty() {
        None
    } else {
        Some(text.to_string())
    }
}

fn knowledge_normalize_path(path: &str) -> String {
    let mut slashes = path.replace('\\', "/");
    let lower = slashes.to_ascii_lowercase();
    if lower.starts_with("//?/unc/") {
        slashes = format!("//{}", &slashes[8..]);
    } else if slashes.starts_with("//?/") {
        slashes = slashes[4..].to_string();
    }
    let unc = slashes.starts_with("//") && !slashes.starts_with("///");
    let mut normalized = String::with_capacity(slashes.len() + 1);
    let mut previous_slash = false;
    for ch in slashes.chars() {
        if ch == '/' {
            if previous_slash {
                continue;
            }
            previous_slash = true;
        } else {
            previous_slash = false;
        }
        normalized.push(ch);
    }
    if unc {
        normalized.insert(0, '/');
    }
    if normalized.is_empty() {
        return normalized;
    }
    let bytes = normalized.as_bytes();
    if bytes.len() == 3 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' && bytes[2] == b'/' {
        return normalized;
    }
    if normalized.len() > 1 && normalized.ends_with('/') {
        while normalized.len() > 1 && normalized.ends_with('/') {
            normalized.pop();
        }
    }
    normalized
}

fn knowledge_base_name(path: &str) -> String {
    let normalized = knowledge_normalize_path(path);
    let name = normalized.rsplit('/').next().unwrap_or(&normalized);
    if name.is_empty() || name == normalized {
        path.to_string()
    } else {
        name.to_string()
    }
}

pub(crate) fn knowledge_title_from_path(path: &str) -> String {
    if path.trim().is_empty() {
        return String::new();
    }
    let name = knowledge_base_name(path);
    match name.rsplit_once('.') {
        Some((stem, _extension)) if !stem.is_empty() => stem.to_string(),
        _ => name,
    }
}

pub(crate) fn knowledge_dedup(items: Vec<String>) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut out = Vec::with_capacity(items.len());
    for item in items {
        if seen.insert(item.clone()) {
            out.push(item);
        }
    }
    out
}

/// 解析单个 Markdown 文件的知识索引：标题、标签与双链目标。
pub(crate) fn parse_knowledge_entry(path: &str, contents: &str) -> KnowledgeEntry {
    let lines: Vec<&str> = contents
        .split('\n')
        .map(|line| line.strip_suffix('\r').unwrap_or(line))
        .collect();
    let frontmatter = knowledge_frontmatter_range(&lines);
    let body_start = frontmatter.map_or(0, |(_start, end)| end + 1);

    let mut tags: Vec<String> = Vec::new();
    if let Some((start, end)) = frontmatter {
        let mut list_mode = false;
        for line in &lines[start..end] {
            let trimmed = line.trim();
            if trimmed.is_empty() || trimmed.starts_with('#') {
                continue;
            }
            if let Some(item) = trimmed.strip_prefix('-') {
                if list_mode {
                    let tag = knowledge_strip_tag(item);
                    if !tag.is_empty() {
                        tags.push(tag);
                    }
                }
                continue;
            }
            if let Some(colon) = trimmed.find(':') {
                let key = trimmed[..colon].trim().to_ascii_lowercase();
                if key == "tags" || key == "tag" {
                    let value = trimmed[colon + 1..].trim();
                    if value.is_empty() {
                        list_mode = true;
                    } else {
                        list_mode = false;
                        tags.extend(knowledge_split_tags(value));
                    }
                    continue;
                }
            }
            list_mode = false;
        }
    }

    let mut links: Vec<String> = Vec::new();
    let mut title: Option<String> = None;
    let mut fence: Option<KnowledgeFence> = None;
    let mut block: Vec<&str> = Vec::new();
    for line in lines.iter().skip(body_start) {
        let (next_fence, fence_line) = knowledge_fence_change(line, fence);
        fence = next_fence;
        if fence_line || fence.is_some() {
            if !block.is_empty() {
                knowledge_collect_block(&block, &mut title, &mut tags, &mut links);
                block.clear();
            }
            continue;
        }
        if line.trim().is_empty() {
            if !block.is_empty() {
                knowledge_collect_block(&block, &mut title, &mut tags, &mut links);
                block.clear();
            }
            continue;
        }
        block.push(line);
    }
    if !block.is_empty() {
        knowledge_collect_block(&block, &mut title, &mut tags, &mut links);
    }

    KnowledgeEntry {
        path: path.to_string(),
        title: title.unwrap_or_else(|| knowledge_title_from_path(path)),
        tags: knowledge_dedup(tags),
        links: knowledge_dedup(links),
    }
}

/// 扫描工作区 Markdown 文件的标题、标签与双链，供知识卡片与关系图使用。
#[tauri::command]
pub(crate) fn workspace_knowledge(
    root: String,
    grants: tauri::State<'_, Grants>,
) -> Result<WorkspaceKnowledgeResult, String> {
    let canonical = authorized_workspace_root(&root, &grants)?;
    let collected = collect_workspace_files_exhaustive(&canonical);
    let mut entries = Vec::new();
    let mut skipped_large_files = 0;
    let mut skipped_unreadable_files = 0;
    for file in collected.files {
        let metadata = match fs::metadata(&file) {
            Ok(metadata) => metadata,
            Err(_) => {
                skipped_unreadable_files += 1;
                continue;
            }
        };
        if !metadata.is_file() {
            skipped_unreadable_files += 1;
            continue;
        }
        if metadata.len() > MAX_TEXT_BYTES {
            skipped_large_files += 1;
            continue;
        }
        let Ok(contents) = fs::read_to_string(&file) else {
            skipped_unreadable_files += 1;
            continue;
        };
        entries.push(parse_knowledge_entry(&file.to_string_lossy(), &contents));
    }
    entries.sort_by(|left, right| left.path.cmp(&right.path));
    Ok(WorkspaceKnowledgeResult {
        contract_version: KNOWLEDGE_CONTRACT_VERSION,
        entries,
        skipped_large_files,
        skipped_unreadable_files,
        scan: collected.scan,
    })
}
