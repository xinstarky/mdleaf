use serde::Serialize;
use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;

use crate::atomic_file;
use crate::constants::*;
use crate::file_io::{ensure_extension, is_workspace_markdown};
use crate::grants::*;
use crate::path_security::{ensure_readable_file, is_remote_or_device_path};

/// 工作区扫描状态。展示型目录树可以截断，但调用方必须能区分“没有更多文件”和“没有继续扫描”。
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub(crate) struct WorkspaceScanInfo {
    pub(crate) included_files: usize,
    pub(crate) included_dirs: usize,
    pub(crate) truncated: bool,
    pub(crate) depth_limit_reached: bool,
    pub(crate) file_limit_reached: bool,
    pub(crate) dir_limit_reached: bool,
    pub(crate) skipped_hidden: usize,
    pub(crate) skipped_ignored_dirs: usize,
    pub(crate) skipped_symlinks: usize,
    pub(crate) unreadable_entries: usize,
}

#[derive(Debug, Serialize)]
pub(crate) struct WorkspaceTreeScan {
    pub(crate) files: Vec<String>,
    pub(crate) dirs: Vec<String>,
    pub(crate) scan: WorkspaceScanInfo,
}

#[derive(Debug, Serialize)]
pub(crate) struct WorkspaceFileScan {
    pub(crate) files: Vec<String>,
    pub(crate) scan: WorkspaceScanInfo,
}

#[derive(Debug)]
pub(crate) struct WorkspacePathScan {
    pub(crate) files: Vec<PathBuf>,
    pub(crate) scan: WorkspaceScanInfo,
}

#[derive(Debug, Clone, Copy, Default)]
struct WorkspaceScanLimits {
    max_depth: Option<usize>,
    max_files: Option<usize>,
    max_dirs: Option<usize>,
}

struct CollectedWorkspace {
    files: Vec<PathBuf>,
    dirs: Vec<PathBuf>,
    scan: WorkspaceScanInfo,
}

fn limit_reached(current: usize, limit: Option<usize>) -> bool {
    limit.is_some_and(|limit| current >= limit)
}

fn collect_workspace(
    root: &Path,
    limits: WorkspaceScanLimits,
    collect_dirs: bool,
) -> CollectedWorkspace {
    let mut collected = CollectedWorkspace {
        files: Vec::new(),
        dirs: Vec::new(),
        scan: WorkspaceScanInfo::default(),
    };
    let mut stack: Vec<(PathBuf, usize)> = vec![(root.to_path_buf(), 0)];
    'walk: while let Some((dir, depth)) = stack.pop() {
        let raw_entries = match fs::read_dir(&dir) {
            Ok(entries) => entries,
            Err(_) => {
                collected.scan.unreadable_entries += 1;
                continue;
            }
        };
        let mut entries: Vec<fs::DirEntry> = Vec::new();
        for entry in raw_entries {
            match entry {
                Ok(entry) => entries.push(entry),
                Err(_) => collected.scan.unreadable_entries += 1,
            }
        }
        entries.sort_by_key(|entry| entry.file_name());

        let mut child_dirs = Vec::new();
        for entry in entries {
            let name = entry.file_name();
            let name_text = name.to_string_lossy();
            if name_text.starts_with('.') {
                collected.scan.skipped_hidden += 1;
                continue;
            }
            let path = entry.path();
            let metadata = match fs::symlink_metadata(&path) {
                Ok(metadata) => metadata,
                Err(_) => {
                    collected.scan.unreadable_entries += 1;
                    continue;
                }
            };
            let file_type = metadata.file_type();
            if file_type.is_symlink() {
                collected.scan.skipped_symlinks += 1;
                continue;
            }
            if file_type.is_dir() {
                if is_workspace_skipped_dir(&name_text) {
                    collected.scan.skipped_ignored_dirs += 1;
                    continue;
                }
                if collect_dirs {
                    if limit_reached(collected.dirs.len(), limits.max_dirs) {
                        collected.scan.dir_limit_reached = true;
                        break 'walk;
                    }
                    collected.dirs.push(path.clone());
                }
                if limits
                    .max_depth
                    .is_some_and(|max_depth| depth + 1 >= max_depth)
                {
                    collected.scan.depth_limit_reached = true;
                    continue;
                }
                child_dirs.push(path);
            } else if file_type.is_file() && is_workspace_markdown(&path) {
                if limit_reached(collected.files.len(), limits.max_files) {
                    collected.scan.file_limit_reached = true;
                    break 'walk;
                }
                collected.files.push(path);
            }
        }
        for child in child_dirs.into_iter().rev() {
            stack.push((child, depth + 1));
        }
    }

    collected.files.sort_by(|left, right| {
        workspace_sort_key(root, left)
            .cmp(&workspace_sort_key(root, right))
            .then_with(|| left.cmp(right))
    });
    collected.dirs.sort_by(|left, right| {
        workspace_sort_key(root, left)
            .cmp(&workspace_sort_key(root, right))
            .then_with(|| left.cmp(right))
    });
    collected.scan.included_files = collected.files.len();
    collected.scan.included_dirs = collected.dirs.len();
    collected.scan.truncated = collected.scan.depth_limit_reached
        || collected.scan.file_limit_reached
        || collected.scan.dir_limit_reached;
    collected
}

/// 递归收集展示用工作区文件；深度或数量超过上限时停止。
pub(crate) fn collect_workspace_files(root: &Path) -> Vec<PathBuf> {
    collect_workspace_files_with_limits(root, WORKSPACE_MAX_DEPTH, WORKSPACE_MAX_FILES)
}

pub(crate) fn workspace_sort_key(root: &Path, path: &Path) -> String {
    path.strip_prefix(root)
        .unwrap_or(path)
        .to_string_lossy()
        .replace('\\', "/")
        .to_lowercase()
}

pub(crate) fn collect_workspace_files_with_limits(
    root: &Path,
    max_depth: usize,
    max_files: usize,
) -> Vec<PathBuf> {
    collect_workspace(
        root,
        WorkspaceScanLimits {
            max_depth: Some(max_depth),
            max_files: Some(max_files),
            ..WorkspaceScanLimits::default()
        },
        false,
    )
    .files
}

/// 完整遍历工作区 Markdown 文件，不按展示深度或文件数截断。
pub(crate) fn collect_workspace_files_exhaustive(root: &Path) -> WorkspacePathScan {
    let collected = collect_workspace(root, WorkspaceScanLimits::default(), false);
    WorkspacePathScan {
        files: collected.files,
        scan: collected.scan,
    }
}

/// 解析工作区根目录：必须真实存在、是文件夹，并经过调用方指定的授权检查。
pub(crate) fn canonical_workspace_root(root: &str) -> Result<PathBuf, String> {
    let raw = PathBuf::from(root);
    if is_remote_or_device_path(&raw) {
        return Err(format!("{}: 不支持网络或设备路径", raw.display()));
    }
    let canonical = raw
        .canonicalize()
        .map_err(|error| format!("{}: {error}", raw.display()))?;
    if !canonical.is_dir() {
        return Err(format!("{}: 不是文件夹", canonical.display()));
    }
    Ok(canonical)
}

/// 工作区命令的统一入口：canonicalize 根目录并确认它已获得目录级写授权。
pub(crate) fn authorized_workspace_root(root: &str, grants: &Grants) -> Result<PathBuf, String> {
    let canonical = canonical_workspace_root(root)?;
    grants.ensure_allowed_dir(&canonical)?;
    Ok(canonical)
}

/// 前端传来的路径相对 root 展开为绝对路径，并拒绝包含 `..` 的写法。
pub(crate) fn workspace_target_path(root: &Path, path: &str) -> Result<PathBuf, String> {
    if path.trim().is_empty() {
        return Err("路径为空".to_string());
    }
    let raw = PathBuf::from(path);
    let target = if raw.is_absolute() {
        raw
    } else {
        root.join(raw)
    };
    if target
        .components()
        .any(|component| matches!(component, std::path::Component::ParentDir))
    {
        return Err(format!("{}: 路径不能包含 ..", target.display()));
    }
    Ok(target)
}

/// candidate 是否等于 root 或位于 root 子树内（Windows 大小写不敏感，统一分隔符）。
pub(crate) fn is_within_root(root: &Path, candidate: &Path) -> bool {
    let root_key = comparable(root);
    let candidate_key = comparable(candidate);
    if candidate_key == root_key {
        return true;
    }
    let prefix = if root_key.ends_with('/') {
        root_key
    } else {
        format!("{root_key}/")
    };
    candidate_key.starts_with(&prefix)
}

/// child 是否等于 parent 或严格位于 parent 内部。
pub(crate) fn is_inside_path(parent: &Path, child: &Path) -> bool {
    let parent_key = comparable(parent);
    let child_key = comparable(child);
    if child_key == parent_key {
        return true;
    }
    let prefix = if parent_key.ends_with('/') {
        parent_key
    } else {
        format!("{parent_key}/")
    };
    child_key.starts_with(&prefix)
}

/// 对尚不存在的目标路径做「最近存在祖先 canonical + 剩余相对段」解析。
/// 父目录不存在时不会创建任何东西，供授权预检用。
pub(crate) fn resolve_workspace_target(root: &Path, target: &Path) -> Result<PathBuf, String> {
    let mut tail: Vec<OsString> = Vec::new();
    let mut cursor = target.to_path_buf();
    loop {
        if cursor.symlink_metadata().is_ok() {
            let canonical_ancestor = cursor
                .canonicalize()
                .map_err(|error| format!("{}: {error}", cursor.display()))?;
            if !tail.is_empty() && !canonical_ancestor.is_dir() {
                return Err(format!("{}: 父路径不是文件夹", cursor.display()));
            }
            let mut resolved = canonical_ancestor;
            for segment in tail.iter().rev() {
                resolved.push(segment);
            }
            return Ok(resolved);
        }
        let Some(name) = cursor.file_name() else {
            return Err(format!("{}: 找不到已存在的父目录", target.display()));
        };
        tail.push(name.to_os_string());
        let Some(parent) = cursor.parent() else {
            return Err(format!("{}: 找不到已存在的父目录", target.display()));
        };
        cursor = parent.to_path_buf();
        if !is_within_root(root, &cursor) {
            return Err(format!("{}: 路径不在工作区内", target.display()));
        }
    }
}

/// 预检通过后创建父目录，并按 canonical 父目录复核最终路径仍在 root 内且已授权。
pub(crate) fn create_workspace_parent(
    root: &Path,
    resolved: &Path,
    grants: &Grants,
) -> Result<PathBuf, String> {
    let Some(parent) = resolved.parent() else {
        return Err(format!("{}: 无法解析父目录", resolved.display()));
    };
    let Some(name) = resolved.file_name() else {
        return Err(format!("{}: 没有名称", resolved.display()));
    };
    fs::create_dir_all(parent).map_err(|error| format!("{}: {error}", parent.display()))?;
    let canonical_parent = parent
        .canonicalize()
        .map_err(|error| format!("{}: {error}", parent.display()))?;
    let final_path = canonical_parent.join(name);
    if !is_within_root(root, &final_path) {
        return Err(format!("{}: 路径不在工作区内", final_path.display()));
    }
    grants.ensure_allowed(&final_path)?;
    Ok(final_path)
}

/// Windows 保留设备名（大小写不敏感；`con.md` 这类带扩展名的基名同样视为保留名）。
pub(crate) fn is_reserved_windows_name(name: &str) -> bool {
    let base = name.split('.').next().unwrap_or(name).trim_end();
    let upper = base.to_ascii_uppercase();
    matches!(upper.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || (upper.len() == 4
            && (upper.starts_with("COM") || upper.starts_with("LPT"))
            && matches!(upper.as_bytes()[3], b'1'..=b'9'))
}

/// 校验并规范化工作区条目（文件 / 文件夹）名称，规则与前端 `validateWorkspaceEntryName` 对齐：
/// 拒绝空名、`.`/`..`、路径分隔符、控制字符、Windows 非法字符、尾部空格 / 点与保留设备名；
/// 文件必须带白名单内的 Markdown 相关扩展名。
pub(crate) fn validate_workspace_entry_name(name: &str, is_dir: bool) -> Result<String, String> {
    if name.is_empty() || name == "." || name == ".." {
        return Err("名称不能为空或为 . / ..".into());
    }
    if name.ends_with(' ') || name.ends_with('.') {
        return Err("名称不能以空格或 . 结尾".into());
    }
    if name.chars().any(|ch| {
        ch.is_control() || matches!(ch, '/' | '\\' | '<' | '>' | ':' | '"' | '|' | '?' | '*')
    }) {
        return Err("名称包含非法字符".into());
    }
    if is_reserved_windows_name(name) {
        return Err("名称使用了系统保留名称".into());
    }
    if !is_dir {
        ensure_extension(Path::new(name), &MARKDOWN_EXTENSIONS)?;
    }
    Ok(name.to_string())
}

pub(crate) fn validate_workspace_target_name(target: &Path, is_dir: bool) -> Result<(), String> {
    let name = target
        .file_name()
        .and_then(|value| value.to_str())
        .ok_or_else(|| format!("{}: 名称无效", target.display()))?;
    validate_workspace_entry_name(name, is_dir).map(|_| ())
}

/// 校验「新建工作区」的文件夹名称。
///
/// 返回 trim 后的名称；空名称、`.`/`..`、Windows 非法字符与控制字符、
/// 尾部空格 / 点以及 Windows 保留设备名都会被拒绝。
pub(crate) fn validate_workspace_folder_name(name: &str) -> Result<String, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("请输入工作区名称".into());
    }
    if trimmed == "." || trimmed == ".." {
        return Err("工作区名称无效".into());
    }
    // trim 会去掉尾部空格，所以这里看原始输入，确保落盘的名称不以空格结尾
    if name.ends_with(' ') || trimmed.ends_with('.') {
        return Err("工作区名称不能以空格或 . 结尾".into());
    }
    if trimmed.chars().any(|ch| {
        ch.is_control() || matches!(ch, '/' | '\\' | '<' | '>' | ':' | '"' | '|' | '?' | '*')
    }) {
        return Err("工作区名称包含非法字符".into());
    }
    if is_reserved_windows_name(trimmed) {
        return Err("工作区名称使用了系统保留名称".into());
    }
    Ok(trimmed.to_string())
}

/// 让用户在原生对话框里选父目录，并在其中创建名为 `name` 的工作区文件夹。
///
/// 父目录本身不授权，只授权新建出来的子文件夹；已存在同名项时拒绝覆盖。
#[tauri::command]
pub(crate) async fn pick_new_workspace_path(
    app: AppHandle,
    name: String,
    grants: tauri::State<'_, Grants>,
) -> Result<Option<String>, String> {
    let folder_name = validate_workspace_folder_name(&name)?;
    let picked =
        tauri::async_runtime::spawn_blocking(move || app.dialog().file().blocking_pick_folder())
            .await
            .map_err(|error| error.to_string())?;
    let Some(picked) = picked else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(|error| error.to_string())?;
    let parent = path
        .canonicalize()
        .map_err(|error| format!("{}: {error}", path.display()))?;
    if !parent.is_dir() {
        return Err(format!("{}: 不是文件夹", parent.display()));
    }
    let target = parent.join(&folder_name);
    if target.symlink_metadata().is_ok() {
        return Err(format!("该位置已存在同名文件夹：{folder_name}"));
    }
    fs::create_dir(&target).map_err(|error| format!("{}: {error}", target.display()))?;
    let canonical = target
        .canonicalize()
        .map_err(|error| format!("{}: {error}", target.display()))?;
    if too_broad(&canonical) {
        let _ = fs::remove_dir(&canonical);
        return Err("不能选择磁盘根目录或用户主目录作为工作区".into());
    }
    grants.grant_dir(canonical.clone());
    Ok(Some(canonical.to_string_lossy().into_owned()))
}

/// 由 Rust 弹原生文件夹选择对话框，并把选中的文件夹授权为读写目录。
///
/// 盘根与用户主目录太宽，拒绝授权；返回值是 canonicalize 之后的绝对路径。
#[tauri::command]
pub(crate) async fn pick_folder_path(
    app: AppHandle,
    grants: tauri::State<'_, Grants>,
) -> Result<Option<String>, String> {
    let picked =
        tauri::async_runtime::spawn_blocking(move || app.dialog().file().blocking_pick_folder())
            .await
            .map_err(|error| error.to_string())?;
    let Some(picked) = picked else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(|error| error.to_string())?;
    let canonical = path
        .canonicalize()
        .map_err(|error| format!("{}: {error}", path.display()))?;
    if too_broad(&canonical) {
        return Err("不能选择磁盘根目录或用户主目录作为工作区".into());
    }
    if !canonical.is_dir() {
        return Err(format!("{}: 不是文件夹", canonical.display()));
    }
    grants.grant_dir(canonical.clone());
    Ok(Some(canonical.to_string_lossy().into_owned()))
}

/// 列出工作区内可打开的 Markdown 文件（绝对路径，按相对路径字典序）。
/// 只允许遍历已授权目录；未授权目录直接报错，不泄露目录内容。
#[tauri::command]
pub(crate) fn list_workspace_markdown(
    root: String,
    grants: tauri::State<'_, Grants>,
) -> Result<Vec<String>, String> {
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
    Ok(collect_workspace_files(&canonical)
        .into_iter()
        .map(|path| path.to_string_lossy().into_owned())
        .collect())
}

/// 一次扫描目录树所需的文件和目录，并返回完整性状态，避免两次扫描各自截断。
#[tauri::command]
pub(crate) fn scan_workspace_tree(
    root: String,
    grants: tauri::State<'_, Grants>,
) -> Result<WorkspaceTreeScan, String> {
    let canonical = canonical_workspace_root(&root)?;
    grants.ensure_readable_dir(&canonical)?;
    Ok(scan_workspace_tree_with_limits(
        &canonical,
        WORKSPACE_MAX_DEPTH,
        WORKSPACE_MAX_FILES,
    ))
}

pub(crate) fn scan_workspace_tree_with_limits(
    root: &Path,
    max_depth: usize,
    max_files: usize,
) -> WorkspaceTreeScan {
    let collected = collect_workspace(
        root,
        WorkspaceScanLimits {
            max_depth: Some(max_depth),
            max_files: Some(max_files),
            max_dirs: Some(max_files),
        },
        true,
    );
    WorkspaceTreeScan {
        files: collected
            .files
            .into_iter()
            .map(|path| path.to_string_lossy().into_owned())
            .collect(),
        dirs: collected
            .dirs
            .into_iter()
            .map(|path| path.to_string_lossy().into_owned())
            .collect(),
        scan: collected.scan,
    }
}

/// 完整列出工作区 Markdown 文件，供批量导出等不能被展示上限截断的操作使用。
#[tauri::command]
pub(crate) fn scan_workspace_files(
    root: String,
    grants: tauri::State<'_, Grants>,
) -> Result<WorkspaceFileScan, String> {
    let canonical = canonical_workspace_root(&root)?;
    grants.ensure_readable_dir(&canonical)?;
    let collected = collect_workspace_files_exhaustive(&canonical);
    Ok(WorkspaceFileScan {
        files: collected
            .files
            .into_iter()
            .map(|path| path.to_string_lossy().into_owned())
            .collect(),
        scan: collected.scan,
    })
}

pub(crate) fn is_workspace_skipped_dir(name: &str) -> bool {
    name.eq_ignore_ascii_case("node_modules")
        || name.eq_ignore_ascii_case("target")
        || name.eq_ignore_ascii_case("dist")
}

pub(crate) fn collect_workspace_dirs(root: &Path) -> Vec<PathBuf> {
    collect_workspace_dirs_with_limits(root, WORKSPACE_MAX_DEPTH, WORKSPACE_MAX_FILES)
}

/// 递归收集工作区目录（相对路径排序，大小写不敏感）；跳过隐藏条目、符号链接与噪声目录。
pub(crate) fn collect_workspace_dirs_with_limits(
    root: &Path,
    max_depth: usize,
    max_dirs: usize,
) -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = Vec::new();
    if max_dirs == 0 {
        return dirs;
    }
    let mut stack: Vec<(PathBuf, usize)> = vec![(root.to_path_buf(), 0)];
    while let Some((dir, depth)) = stack.pop() {
        if depth >= max_depth || dirs.len() >= max_dirs {
            continue;
        }
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        let mut entries: Vec<_> = entries.filter_map(Result::ok).collect();
        entries.sort_by_key(|entry| entry.file_name());
        for entry in entries {
            if dirs.len() >= max_dirs {
                break;
            }
            let name = entry.file_name();
            let name_text = name.to_string_lossy();
            if name_text.starts_with('.') {
                continue;
            }
            let path = entry.path();
            let Ok(metadata) = fs::symlink_metadata(&path) else {
                continue;
            };
            let file_type = metadata.file_type();
            if file_type.is_symlink() {
                continue;
            }
            if file_type.is_dir() {
                if is_workspace_skipped_dir(&name_text) {
                    continue;
                }
                dirs.push(path.clone());
                stack.push((path, depth + 1));
            }
        }
    }
    dirs.sort_by(|left, right| {
        workspace_sort_key(root, left)
            .cmp(&workspace_sort_key(root, right))
            .then_with(|| left.cmp(right))
    });
    dirs
}

/// 列出工作区内所有目录（含空目录），用于工作区文件树；只允许遍历已授权目录。
#[tauri::command]
pub(crate) fn list_workspace_dirs(
    root: String,
    grants: tauri::State<'_, Grants>,
) -> Result<Vec<String>, String> {
    let canonical = canonical_workspace_root(&root)?;
    grants.ensure_readable_dir(&canonical)?;
    Ok(collect_workspace_dirs(&canonical)
        .into_iter()
        .map(|path| path.to_string_lossy().into_owned())
        .collect())
}

pub(crate) fn names_equal_ignore_case(left: &std::ffi::OsStr, right: &std::ffi::OsStr) -> bool {
    match (left.to_str(), right.to_str()) {
        (Some(left), Some(right)) => left.to_lowercase() == right.to_lowercase(),
        _ => left == right,
    }
}

/// 源与目标位于同一个已存在目录、名称仅大小写不同时，返回按目标大小写拼出的目标路径。
/// 大小写敏感文件系统上只要目标不存在，正常 rename 路径即可处理；这里只用于
/// 大小写不敏感文件系统（Windows / macOS）上目标会命中源文件本身的情况。
pub(crate) fn case_only_rename_target(source: &Path, target: &Path) -> Option<PathBuf> {
    let source_name = source.file_name()?;
    let target_name = target.file_name()?;
    if source_name == target_name || !names_equal_ignore_case(source_name, target_name) {
        return None;
    }
    let source_parent = source.parent()?.canonicalize().ok()?;
    let target_parent = target.parent()?.canonicalize().ok()?;
    if source_parent != target_parent {
        return None;
    }
    Some(target_parent.join(target_name))
}

#[cfg(unix)]
pub(crate) fn same_file_identity(left: &Path, right: &Path) -> bool {
    use std::os::unix::fs::MetadataExt;
    match (fs::metadata(left), fs::metadata(right)) {
        (Ok(left), Ok(right)) => left.dev() == right.dev() && left.ino() == right.ino(),
        _ => false,
    }
}

#[cfg(not(unix))]
pub(crate) fn same_file_identity(_left: &Path, _right: &Path) -> bool {
    false
}

pub(crate) fn unique_rename_temp_path(parent: &Path) -> PathBuf {
    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or(0);
    let mut attempt = 0u32;
    loop {
        let candidate = parent.join(format!(
            ".mdleaf-rename-{}-{}-{}.tmp",
            std::process::id(),
            nonce,
            attempt
        ));
        if candidate.symlink_metadata().is_err() {
            return candidate;
        }
        attempt += 1;
    }
}

/// 执行仅大小写不同的重命名；Windows 下用临时中间名两步 rename，
/// 避免 `fs::rename` 把同文件的大小写变化当成无操作。
pub(crate) fn rename_case_only(source: &Path, target: &Path) -> Result<(), String> {
    if cfg!(windows) {
        let parent = target
            .parent()
            .ok_or_else(|| format!("{}: 无法解析父目录", target.display()))?;
        let temp = unique_rename_temp_path(parent);
        fs::rename(source, &temp).map_err(|error| format!("{}: {error}", source.display()))?;
        if let Err(error) = fs::rename(&temp, target) {
            let _ = fs::rename(&temp, source);
            return Err(format!("{}: {error}", target.display()));
        }
        Ok(())
    } else {
        fs::rename(source, target).map_err(|error| format!("{}: {error}", source.display()))
    }
}

pub(crate) fn create_workspace_file_impl(
    root: &str,
    path: &str,
    contents: &str,
    grants: &Grants,
) -> Result<(), String> {
    let canonical_root = authorized_workspace_root(root, grants)?;
    if contents.len() as u64 > MAX_TEXT_BYTES {
        return Err("文本超过 32 MB 上限".to_string());
    }
    let target = workspace_target_path(&canonical_root, path)?;
    if !is_within_root(&canonical_root, &target) {
        return Err(format!("{}: 路径不在工作区内", target.display()));
    }
    validate_workspace_target_name(&target, false)?;
    ensure_extension(&target, &MARKDOWN_EXTENSIONS)?;
    let resolved = resolve_workspace_target(&canonical_root, &target)?;
    if !is_within_root(&canonical_root, &resolved) {
        return Err(format!("{}: 路径不在工作区内", target.display()));
    }
    grants.ensure_allowed(&resolved)?;
    if resolved.symlink_metadata().is_ok() {
        return Err("文件已存在".to_string());
    }
    let final_path = create_workspace_parent(&canonical_root, &resolved, grants)?;
    if final_path.symlink_metadata().is_ok() {
        return Err("文件已存在".to_string());
    }
    ensure_extension(&final_path, &MARKDOWN_EXTENSIONS)?;
    atomic_file::atomic_write(&final_path, contents.as_bytes())
        .map_err(|error| format!("{}: {error}", final_path.display()))
}

/// 在工作区内新建 Markdown 文件。
#[tauri::command]
pub(crate) fn workspace_create_file(
    root: String,
    path: String,
    contents: String,
    grants: tauri::State<'_, Grants>,
) -> Result<(), String> {
    create_workspace_file_impl(&root, &path, &contents, &grants)
}

pub(crate) fn create_workspace_dir_impl(
    root: &str,
    path: &str,
    grants: &Grants,
) -> Result<(), String> {
    let canonical_root = authorized_workspace_root(root, grants)?;
    let target = workspace_target_path(&canonical_root, path)?;
    if !is_within_root(&canonical_root, &target) {
        return Err(format!("{}: 路径不在工作区内", target.display()));
    }
    validate_workspace_target_name(&target, true)?;
    let resolved = resolve_workspace_target(&canonical_root, &target)?;
    if !is_within_root(&canonical_root, &resolved) {
        return Err(format!("{}: 路径不在工作区内", target.display()));
    }
    grants.ensure_allowed_dir(&resolved)?;
    if resolved.symlink_metadata().is_ok() {
        return Err("文件夹已存在".to_string());
    }
    let final_path = create_workspace_parent(&canonical_root, &resolved, grants)?;
    if final_path.symlink_metadata().is_ok() {
        return Err("文件夹已存在".to_string());
    }
    fs::create_dir(&final_path).map_err(|error| format!("{}: {error}", final_path.display()))?;
    let canonical_created = final_path
        .canonicalize()
        .map_err(|error| format!("{}: {error}", final_path.display()))?;
    if !is_within_root(&canonical_root, &canonical_created) {
        return Err(format!("{}: 路径不在工作区内", final_path.display()));
    }
    grants.ensure_allowed_dir(&canonical_created)?;
    Ok(())
}

/// 在工作区内新建文件夹（含缺失的父目录）。
#[tauri::command]
pub(crate) fn workspace_create_dir(
    root: String,
    path: String,
    grants: tauri::State<'_, Grants>,
) -> Result<(), String> {
    create_workspace_dir_impl(&root, &path, &grants)
}

pub(crate) fn rename_workspace_entry_impl(
    root: &str,
    from: &str,
    to: &str,
    grants: &Grants,
) -> Result<(), String> {
    let canonical_root = authorized_workspace_root(root, grants)?;
    let from_target = workspace_target_path(&canonical_root, from)?;
    if !is_within_root(&canonical_root, &from_target) {
        return Err(format!("{}: 路径不在工作区内", from_target.display()));
    }
    let from_meta = from_target
        .symlink_metadata()
        .map_err(|error| format!("{}: {error}", from_target.display()))?;
    if from_meta.file_type().is_symlink() {
        return Err(format!("{}: 不能重命名符号链接", from_target.display()));
    }
    let source = from_target
        .canonicalize()
        .map_err(|error| format!("{}: {error}", from_target.display()))?;
    if !is_within_root(&canonical_root, &source) {
        return Err(format!("{}: 路径不在工作区内", from_target.display()));
    }
    grants.ensure_allowed(&source)?;
    let source_is_dir = source.is_dir();
    let target = workspace_target_path(&canonical_root, to)?;
    if !is_within_root(&canonical_root, &target) {
        return Err(format!("{}: 路径不在工作区内", target.display()));
    }
    validate_workspace_target_name(&target, source_is_dir)?;
    if !source_is_dir {
        ensure_extension(&source, &MARKDOWN_EXTENSIONS)?;
        ensure_extension(&target, &MARKDOWN_EXTENSIONS)?;
    }
    let case_only_target = case_only_rename_target(&source, &target);
    let resolved = resolve_workspace_target(&canonical_root, &target)?;
    if !is_within_root(&canonical_root, &resolved) {
        return Err(format!("{}: 路径不在工作区内", target.display()));
    }
    let target_points_to_source = comparable(&resolved) == comparable(&source)
        || (case_only_target.is_some() && same_file_identity(&resolved, &source));
    if let Some(intended) = case_only_target.filter(|_| target_points_to_source) {
        if !is_within_root(&canonical_root, &intended) {
            return Err(format!("{}: 路径不在工作区内", intended.display()));
        }
        if source_is_dir
            && comparable(&intended) != comparable(&source)
            && is_inside_path(&source, &intended)
        {
            return Err("不能把文件夹移动到自身内部".to_string());
        }
        grants.ensure_allowed(&intended)?;
        rename_case_only(&source, &intended)?;
        return Ok(());
    }
    if comparable(&resolved) == comparable(&source) {
        return Ok(());
    }
    if source_is_dir && is_inside_path(&source, &resolved) {
        return Err("不能把文件夹移动到自身内部".to_string());
    }
    grants.ensure_allowed(&resolved)?;
    if resolved.symlink_metadata().is_ok() {
        return Err("目标已存在".to_string());
    }
    let final_path = create_workspace_parent(&canonical_root, &resolved, grants)?;
    if comparable(&final_path) == comparable(&source) {
        return Ok(());
    }
    if source_is_dir && is_inside_path(&source, &final_path) {
        return Err("不能把文件夹移动到自身内部".to_string());
    }
    if final_path.symlink_metadata().is_ok() {
        return Err("目标已存在".to_string());
    }
    if !source_is_dir {
        ensure_extension(&final_path, &MARKDOWN_EXTENSIONS)?;
    }
    fs::rename(&source, &final_path).map_err(|error| format!("{}: {error}", source.display()))
}

/// 在工作区内重命名或移动文件 / 目录。
#[tauri::command]
pub(crate) fn workspace_rename_entry(
    root: String,
    from: String,
    to: String,
    grants: tauri::State<'_, Grants>,
) -> Result<(), String> {
    rename_workspace_entry_impl(&root, &from, &to, &grants)
}

pub(crate) fn delete_workspace_entry_impl(
    root: &str,
    path: &str,
    grants: &Grants,
) -> Result<(), String> {
    let canonical_root = authorized_workspace_root(root, grants)?;
    let target = workspace_target_path(&canonical_root, path)?;
    if comparable(&target) == comparable(&canonical_root) {
        return Err("不能删除工作区根目录".to_string());
    }
    if !is_within_root(&canonical_root, &target) {
        return Err(format!("{}: 路径不在工作区内", target.display()));
    }
    let meta = target
        .symlink_metadata()
        .map_err(|error| format!("{}: {error}", target.display()))?;
    if meta.file_type().is_symlink() {
        return Err(format!("{}: 不能删除符号链接", target.display()));
    }
    let resolved = target
        .canonicalize()
        .map_err(|error| format!("{}: {error}", target.display()))?;
    if comparable(&resolved) == comparable(&canonical_root) {
        return Err("不能删除工作区根目录".to_string());
    }
    if !is_within_root(&canonical_root, &resolved) {
        return Err(format!("{}: 路径不在工作区内", target.display()));
    }
    grants.ensure_allowed(&resolved)?;
    if resolved.is_dir() {
        fs::remove_dir_all(&resolved).map_err(|error| format!("{}: {error}", resolved.display()))
    } else if resolved.is_file() {
        fs::remove_file(&resolved).map_err(|error| format!("{}: {error}", resolved.display()))
    } else {
        Err(format!("{}: 不支持删除该类型", resolved.display()))
    }
}

/// 删除工作区内的文件或目录（拒绝符号链接与工作区根目录）。
#[tauri::command]
pub(crate) fn workspace_delete_entry(
    root: String,
    path: String,
    grants: tauri::State<'_, Grants>,
) -> Result<(), String> {
    delete_workspace_entry_impl(&root, &path, &grants)
}

/// 文件戳：用于外部修改检测的修改时间（Unix 毫秒）与大小。
#[derive(Debug, Clone, serde::Serialize)]
pub(crate) struct WorkspaceStamp {
    pub(crate) modified_ms: u64,
    pub(crate) size: u64,
}

#[tauri::command]
pub(crate) fn file_stamp(
    path: String,
    grants: tauri::State<'_, Grants>,
) -> Result<WorkspaceStamp, String> {
    let raw = PathBuf::from(&path);
    ensure_extension(&raw, &MARKDOWN_EXTENSIONS)?;
    let target = ensure_readable_file(&raw, MAX_TEXT_BYTES, &grants)?;
    ensure_extension(&target, &MARKDOWN_EXTENSIONS)?;
    let metadata =
        fs::metadata(&target).map_err(|error| format!("{}: {error}", target.display()))?;
    let modified = metadata
        .modified()
        .map_err(|error| format!("{}: {error}", target.display()))?;
    let modified_ms = modified
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|error| format!("{}: {error}", target.display()))?
        .as_millis() as u64;
    Ok(WorkspaceStamp {
        modified_ms,
        size: metadata.len(),
    })
}
