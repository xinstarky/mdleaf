use serde::Deserialize;
use std::collections::HashSet;
use std::ffi::OsString;
use std::fs;
use std::io::{ErrorKind, Read, Write};
use std::net::{TcpListener, UdpSocket};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, DragDropEvent, Emitter, Manager};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_window_state::StateFlags;

/// 单文件读写上限；前端插入图片另有 5MB 限制，这里只做兜底。
const MAX_TEXT_BYTES: u64 = 32 * 1024 * 1024;
const MAX_BINARY_BYTES: u64 = 20 * 1024 * 1024;

const TEXT_EXTENSIONS: [&str; 5] = ["md", "markdown", "mdx", "txt", "html"];
const BINARY_EXTENSIONS: [&str; 8] = ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "avif"];
const MARKDOWN_EXTENSIONS: [&str; 4] = ["md", "markdown", "mdx", "txt"];
const HTML_EXTENSIONS: [&str; 2] = ["html", "htm"];
const DOCUMENT_EXTENSIONS: [&str; 2] = ["docx", "epub"];
const PDF_EXTENSIONS: [&str; 1] = ["pdf"];

/// 授权条目的持久化与内存上限，避免这份清单无限增长。
const GRANT_LIMIT: usize = 64;

/// 工作区文件树的遍历限制：目录递归层数与收集到的文件数上限。
const WORKSPACE_MAX_DEPTH: usize = 8;
const WORKSPACE_MAX_FILES: usize = 2000;

/// 工作区全文搜索的上限：总匹配条数、单文件跳过阈值与预览片段最大字符数。
const WORKSPACE_SEARCH_MAX_MATCHES: usize = 500;
const WORKSPACE_SEARCH_MAX_BYTES: u64 = 2 * 1024 * 1024;
const WORKSPACE_PREVIEW_MAX_CHARS: usize = 240;

/// 路径不存在时，向上寻找真实祖先目录的最大层数。
///
/// 不设上界的后果（S3 审查 B1，审查员用独立 rustc 探针复现）：
/// `C:\definitely\not\here\a\b\c.md` 会把 `C:\` 整棵授权，
/// `C:\Windows\Nope\deep\x.md` 会授权 `C:\Windows`。今天的调用方交来的都是
/// 操作系统给的真实路径所以触不到，但这是潜伏的越权放大器，必须设界。
const GRANT_ANCESTOR_LIMIT: usize = 4;

/// 授权记录：目录级（读写）或文件级（精确一个文件）。
#[derive(Debug, Clone, PartialEq, Eq)]
enum Grant {
    /// 该目录及其子树可读写
    Dir(PathBuf),
    /// 只有这个文件可读写
    File(PathBuf),
}

/// 用户亲手交给应用的东西（系统对话框选择、拖放、命令行、文件关联）。
///
/// 为什么要在 Rust 侧自己把关：Tauri v2 的 capability 只约束**插件命令**，
/// 应用自带的 `read_text` / `write_text` 对同 origin 的任意脚本都可调用。
/// 一旦文档拿到脚本执行（历史上有过这条路），全盘任意 .md 可读、
/// 任意无扩展名文件可写（启动目录、`~/.bashrc`）就是本地文件读写 + 持久化。
/// 所以路径在 canonicalize 解析符号链接之后，还必须落在授权范围内。
///
/// 三个清单的语义差别（S3 审查 B3）：
/// - `dirs`：读写目录，**只从对话框来**（用户在系统对话框里真的选过这个目录里的文件）。
/// - `read_dirs`：只读目录，来自拖放 / 命令行 / 文件关联入口的父目录，
///   为的是「拖进来的 .md 引用同目录相对图片」还能显示；写不进去，
///   要写必须由用户走一次保存对话框。
/// - `files`：精确到文件的授权，任何入口都会带上（用户亲手给过这个文件），
///   也是目录越界时的降级形态。
#[derive(Default)]
struct Grants {
    dirs: Mutex<Vec<PathBuf>>,
    read_dirs: Mutex<Vec<PathBuf>>,
    files: Mutex<Vec<PathBuf>>,
    /// 跨重启保留清单的位置；拿不到数据目录时只在内存里生效
    store: Mutex<Option<PathBuf>>,
}

/// Windows 下 `Path::starts_with` 区分大小写：`C:\Docs` 与 `C:\docs` 判不相等。
/// 这只会**误拒**不会误放，但对用户就是「明明开过这个目录却写不进去」，
/// 而且将来若有调用方交出未经 canonicalize 的路径，问题会更隐蔽。
/// 比较一律走这个键：统一分隔符、去掉 Windows 的 `\\?\` 逐字前缀，Windows 再统一大小写。
fn comparable(path: &Path) -> String {
    let mut text = path.to_string_lossy().replace('\\', "/");
    // canonicalize 在 Windows 上会加 \\?\ 前缀，不剥掉就没法与手工拼出来的路径比较
    if let Some(rest) = text.strip_prefix("//?/") {
        text = rest.to_string();
    }
    if cfg!(windows) {
        text.to_ascii_lowercase()
    } else {
        text
    }
}

/// 清单条目是否被换成了链接（符号链接或目录 junction）。
///
/// `symlink_metadata` 能直接认出符号链接；Windows 的 junction 在部分版本上
/// 不被 `is_symlink()` 认出来，所以再加一条：canonical 结果若与「父目录 canonical + 原名」
/// 不一致，说明末段被文件系统重写成了别处。
fn persisted_entry_is_link(path: &Path, canonical: &Path) -> bool {
    if let Ok(meta) = fs::symlink_metadata(path) {
        if meta.file_type().is_symlink() {
            return true;
        }
    }
    let Some(parent) = path.parent().and_then(|parent| parent.canonicalize().ok()) else {
        return false;
    };
    let Some(name) = path.file_name() else {
        return false;
    };
    comparable(&parent.join(name)) != comparable(canonical)
}

/// 用户主目录。标准库没有跨平台的 home，只能读环境变量（与 `dirs` crate 的做法一致）。
fn home_dir() -> Option<PathBuf> {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
}

/// 不能整棵交给应用的目录：盘根（含 UNC 根）与用户主目录。
/// 编辑器需要的授权范围永远是"某个项目目录"，家目录与盘根都不是。
fn too_broad(canonical_dir: &Path) -> bool {
    if canonical_dir.parent().is_none() {
        return true;
    }
    home_dir()
        .and_then(|home| home.canonicalize().ok())
        .is_some_and(|home| comparable(&home) == comparable(canonical_dir))
}

/// canonical 后的文件是否落在给定目录集合的子树内。
/// `parent == dir` 也算命中（文件就躺在授权目录里）；按路径**组件**比较，
/// 所以 `/docs` 不会命中 `/docsearch`。
fn within_any(granted: &[PathBuf], canonical_file: &Path) -> bool {
    let Some(parent) = canonical_file.parent() else {
        return false;
    };
    let parent = comparable(parent);
    granted.iter().any(|dir| {
        let dir = comparable(dir);
        parent == dir || parent.strip_prefix(&format!("{dir}/")).is_some()
    })
}

fn includes_exact(list: &[PathBuf], canonical_file: &Path) -> bool {
    let key = comparable(canonical_file);
    list.iter().any(|item| comparable(item) == key)
}

/// 该目录是否已经落在某个授权目录的子树内（含自身）。
/// 用于约束「回溯授权」的落点：回溯只允许进入既有范围，不能凭空开出一片新地盘。
fn covered(list: &[PathBuf], dir: &Path) -> bool {
    let key = comparable(dir);
    list.iter().any(|item| {
        let grant = comparable(item);
        key == grant || key.strip_prefix(&format!("{grant}/")).is_some()
    })
}

fn lock_list(slot: &Mutex<Vec<PathBuf>>) -> std::sync::MutexGuard<'_, Vec<PathBuf>> {
    // 中毒的锁里数据仍然完整，用它继续判断比 panic 更合适
    slot.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// 追加一条授权并保持**插入顺序**，超出上限时淘汰最旧的。
///
/// 早先用 `HashSet::iter().take(64)` 截断（S3 审查 B2）：HashSet 迭代序不确定，
/// 可能把**刚授权**的目录淘汰掉，用户侧表现成随机的「明明选过这个目录却保存失败」。
/// 重复授权算「最近使用过」，移到末尾，不会被下一步的淘汰波及。
fn push_grant(slot: &Mutex<Vec<PathBuf>>, value: PathBuf) {
    let mut list = lock_list(slot);
    let key = comparable(&value);
    if let Some(at) = list.iter().position(|item| comparable(item) == key) {
        list.remove(at);
    }
    list.push(value);
    while list.len() > GRANT_LIMIT {
        list.remove(0);
    }
}

impl Grants {
    /// 载入上次会话留下的授权清单。
    ///
    /// 清单是磁盘上的普通文本，同用户的其它进程可以改写它。因此载入时：
    /// - 条目必须是**当前仍真实存在**的目录 / 文件；
    /// - 条目本身不得是符号链接或 junction（S3 审查 B10）——否则把清单里某项
    ///   换成一个指向家目录的链接，就能借"恢复上次会话"拿到越界授权；
    /// - 每类条目各自受 `GRANT_LIMIT` 限制。
    fn with_store(store: Option<PathBuf>) -> Self {
        let mut dirs: Vec<PathBuf> = Vec::new();
        let mut read_dirs: Vec<PathBuf> = Vec::new();
        let mut files: Vec<PathBuf> = Vec::new();
        if let Some(text) = store
            .as_ref()
            .and_then(|file| fs::read_to_string(file).ok())
        {
            for line in text.lines().filter(|line| !line.is_empty()) {
                // 旧格式（无前缀）整行是目录，按读写目录载入
                let (kind, raw) = match line.as_bytes().first() {
                    Some(b'd') if line.starts_with("d ") => ('d', &line[2..]),
                    Some(b'r') if line.starts_with("r ") => ('r', &line[2..]),
                    Some(b'f') if line.starts_with("f ") => ('f', &line[2..]),
                    _ => ('d', line),
                };
                let path = Path::new(raw);
                let Ok(canonical) = path.canonicalize() else {
                    continue;
                };
                // 链接条目直接丢弃：清单可被同用户进程改写，跟随链接等于把授权交给改写者
                if persisted_entry_is_link(path, &canonical) {
                    continue;
                }
                let bucket = match kind {
                    'f' => {
                        if !canonical.is_file() {
                            continue;
                        }
                        &mut files
                    }
                    'r' => {
                        if !canonical.is_dir() || too_broad(&canonical) {
                            continue;
                        }
                        &mut read_dirs
                    }
                    _ => {
                        if !canonical.is_dir() || too_broad(&canonical) {
                            continue;
                        }
                        &mut dirs
                    }
                };
                let key = comparable(&canonical);
                if !bucket.iter().any(|item| comparable(item) == key) {
                    bucket.push(canonical);
                    bucket.truncate(GRANT_LIMIT);
                }
            }
        }
        Self {
            dirs: Mutex::new(dirs),
            read_dirs: Mutex::new(read_dirs),
            files: Mutex::new(files),
            store: Mutex::new(store),
        }
    }

    /// 授权一个**读写目录**（只由对话框入口调用）。返回是否为新增。
    fn grant_dir(&self, dir: PathBuf) -> bool {
        let existed = lock_list(&self.dirs)
            .iter()
            .any(|item| comparable(item) == comparable(&dir));
        push_grant(&self.dirs, dir);
        self.persist();
        !existed
    }

    /// 授权一个精确文件（任何入口都会带上）
    fn grant_file(&self, file: &Path) {
        push_grant(&self.files, file.to_path_buf());
        self.persist();
    }

    /// 只读目录（拖放 / 命令行入口的父目录）
    fn grant_read_dir(&self, dir: &Path) {
        let Ok(canonical) = dir.canonicalize() else {
            return;
        };
        if too_broad(&canonical) {
            return;
        }
        push_grant(&self.read_dirs, canonical);
        self.persist();
    }

    /// 对话框入口：用户亲手选了这个文件 → 文件本身恒授权；
    /// 其所在目录只有在「上溯层数不越界、不是盘根/家目录，且回溯落点在既有授权范围内」
    /// 时才升级为读写目录。
    ///
    /// 三条界各自的用意（S3 审查 B1）：
    /// - 层数上界：不给任意深的路径一路爬到顶层；
    /// - 盘根 / 家目录：即便爬到顶层，那也太宽；
    /// - **回溯落点必须在既有授权内**：只靠层数界挡不住 `C:\Windows\Nope\deep\x.md`
    ///   这种「只差两层就落到系统目录」的写法，它和用户在项目里新建子目录在层数上无法区分。
    ///   区别在于：正常场景里那个项目目录早已因用户选过文件而获得授权，系统目录则从不。
    ///   落点不在既有范围时降级为「只授这一个文件」——既不开新地盘，也不破坏用户刚发起的保存。
    fn grant_path(&self, path: &Path) -> Option<Grant> {
        // 用户亲手选的文件恒有文件级授权（任何一种降级都靠它兜底）
        let existing_file = path.canonicalize().ok().filter(|file| file.is_file());
        if let Some(file) = existing_file.as_ref() {
            self.grant_file(file);
        }
        let fallback = || existing_file.clone().map(Grant::File);
        let Some(dir) = existing_ancestor_dir(path, GRANT_ANCESTOR_LIMIT) else {
            return fallback();
        };
        let Ok(canonical) = dir.canonicalize() else {
            return fallback();
        };
        // 父目录本身就存在时不算回溯：那是保存对话框的常态，可以直接授权
        let backed_off = !path.parent().is_some_and(|parent| parent.is_dir());
        let inside_existing = covered(&lock_list(&self.dirs), &canonical)
            || covered(&lock_list(&self.read_dirs), &canonical);
        if too_broad(&canonical) || (backed_off && !inside_existing) {
            return fallback();
        }
        self.grant_dir(canonical.clone());
        Some(Grant::Dir(canonical))
    }

    /// 拖放 / 命令行 / 文件关联入口：只授这个文件本身，另加**只读**父目录。
    /// 想写回别的文件，必须由用户再走一次保存对话框。
    fn grant_entry_file(&self, path: &Path) -> Option<Grant> {
        let file = path.canonicalize().ok()?;
        if !file.is_file() {
            return None;
        }
        self.grant_file(&file);
        if let Some(parent) = file.parent() {
            self.grant_read_dir(parent);
        }
        Some(Grant::File(file))
    }

    /// 读取是否被允许：读写目录、只读目录、或精确文件授权
    fn allows_read(&self, canonical_file: &Path) -> bool {
        within_any(&lock_list(&self.dirs), canonical_file)
            || within_any(&lock_list(&self.read_dirs), canonical_file)
            || includes_exact(&lock_list(&self.files), canonical_file)
    }

    /// 写入是否被允许：只有读写目录与精确文件授权，只读目录不在此列
    fn allows(&self, canonical_file: &Path) -> bool {
        within_any(&lock_list(&self.dirs), canonical_file)
            || includes_exact(&lock_list(&self.files), canonical_file)
    }

    fn ensure_readable(&self, canonical_file: &Path) -> Result<(), String> {
        if self.allows_read(canonical_file) {
            return Ok(());
        }
        Err(format!(
            "未授权访问该目录，请先用打开对话框选择它：{}",
            canonical_file.display()
        ))
    }

    /// 目录级读取授权：目录落在读写 / 只读授权子树内（含自身），
    /// 或命中精确文件授权时才允许遍历。列表命令必须先过这一关。
    fn ensure_readable_dir(&self, canonical_dir: &Path) -> Result<(), String> {
        if covered(&lock_list(&self.dirs), canonical_dir)
            || covered(&lock_list(&self.read_dirs), canonical_dir)
            || includes_exact(&lock_list(&self.files), canonical_dir)
        {
            return Ok(());
        }
        Err(format!(
            "未授权访问该目录，请先用打开文件夹对话框选择它：{}",
            canonical_dir.display()
        ))
    }

    /// 文件路径的写授权：路径的父目录落在授权读写目录内（或命中精确文件授权）。
    /// 注意它不适用于「作为工作区根目录的目录自身」——那类路径的父目录不在授权列表里，
    /// 目录自身的写授权请用 `ensure_allowed_dir`。
    fn ensure_allowed(&self, canonical_file: &Path) -> Result<(), String> {
        if self.allows(canonical_file) {
            return Ok(());
        }
        Err(format!(
            "未授权访问该目录，请先用打开或保存对话框选择它：{}",
            canonical_file.display()
        ))
    }

    /// 目录级写授权：目录自身落在某个授权读写目录的子树内（含自身）。
    /// 不能用 ensure_allowed：它按「文件的父目录在授权目录内」判定，会误拒授权目录自身；
    /// 也不看只读目录与精确文件授权，避免绕过写入限制。
    fn ensure_allowed_dir(&self, canonical_dir: &Path) -> Result<(), String> {
        if covered(&lock_list(&self.dirs), canonical_dir) {
            return Ok(());
        }
        Err(format!(
            "未授权访问该目录，请先用打开或保存对话框选择它：{}",
            canonical_dir.display()
        ))
    }

    fn snapshot(&self) -> Vec<String> {
        let mut list: Vec<String> = lock_list(&self.dirs)
            .iter()
            .map(|dir| format!("d {}", dir.to_string_lossy()))
            .chain(
                lock_list(&self.read_dirs)
                    .iter()
                    .map(|dir| format!("r {}", dir.to_string_lossy())),
            )
            .chain(
                lock_list(&self.files)
                    .iter()
                    .map(|file| format!("f {}", file.to_string_lossy())),
            )
            .collect();
        list.sort();
        list
    }

    fn persist(&self) {
        let Ok(store) = self.store.lock() else {
            return;
        };
        let Some(file) = store.as_ref() else {
            return;
        };
        let body = self.snapshot().join("\n");
        let _ = fs::write(file, format!("{body}\n"));
    }
}

/// 从文件路径往上找第一个真实存在的目录，最多上溯 `limit` 层。
/// 越界返回 None（调用方给出可读错误），不再无条件爬到盘根。
fn existing_ancestor_dir(path: &Path, limit: usize) -> Option<PathBuf> {
    let mut cursor = path.parent()?;
    for _ in 0..limit {
        if cursor.is_dir() {
            return Some(cursor.to_path_buf());
        }
        cursor = cursor.parent()?;
    }
    None
}

/// 另存为时用户可能不写扩展名（Linux 的原生对话框不会自动补），按过滤器首项补齐，
/// 这样 `write_text` 就能一律要求合法扩展名。
fn complete_extension(path: PathBuf, fallback: &str) -> PathBuf {
    if path.extension().is_some() {
        return path;
    }
    let mut completed = path;
    completed.set_extension(fallback);
    completed
}

/// 保存对话框的过滤器由 Rust 固定，前端只能选 kind，不能自定义扩展名
fn save_filter(kind: &str) -> Result<(&'static str, &'static [&'static str]), String> {
    match kind {
        "markdown" => Ok(("Markdown", &MARKDOWN_EXTENSIONS)),
        "html" => Ok(("HTML", &HTML_EXTENSIONS)),
        "docx" => Ok(("Word", &["docx"])),
        "epub" => Ok(("EPUB", &["epub"])),
        other => Err(format!("未知的保存类型: {other}")),
    }
}

fn extension_of(path: &Path) -> String {
    path.extension()
        .and_then(|extension| extension.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase()
}

fn ensure_extension(path: &Path, allowed: &[&str]) -> Result<(), String> {
    let extension = extension_of(path);
    if allowed.contains(&extension.as_str()) {
        Ok(())
    } else {
        Err(format!(
            "不允许的文件类型: {}",
            if extension.is_empty() {
                "(无扩展名)"
            } else {
                extension.as_str()
            }
        ))
    }
}

fn is_workspace_markdown(path: &Path) -> bool {
    let extension = extension_of(path);
    !extension.is_empty() && MARKDOWN_EXTENSIONS.contains(&extension.as_str())
}

/// 递归收集工作区里的 Markdown 文件（相对路径排序，大小写不敏感）。
///
/// 跳过符号链接（文件与目录都看 `symlink_metadata`，避免跟随链接越出工作区）、
/// 隐藏条目（`.` 开头）以及 `node_modules` / `target` / `dist` 目录。
/// 深度与文件数都有上限，超出即停止。
fn collect_workspace_files(root: &Path) -> Vec<PathBuf> {
    collect_workspace_files_with_limits(root, WORKSPACE_MAX_DEPTH, WORKSPACE_MAX_FILES)
}

fn workspace_sort_key(root: &Path, path: &Path) -> String {
    path.strip_prefix(root)
        .unwrap_or(path)
        .to_string_lossy()
        .replace('\\', "/")
        .to_lowercase()
}

fn collect_workspace_files_with_limits(
    root: &Path,
    max_depth: usize,
    max_files: usize,
) -> Vec<PathBuf> {
    let mut files: Vec<PathBuf> = Vec::new();
    if max_files == 0 {
        return files;
    }
    let mut stack: Vec<(PathBuf, usize)> = vec![(root.to_path_buf(), 0)];
    while let Some((dir, depth)) = stack.pop() {
        if depth >= max_depth || files.len() >= max_files {
            continue;
        }
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        let mut entries: Vec<_> = entries.filter_map(Result::ok).collect();
        entries.sort_by_key(|entry| entry.file_name());
        for entry in entries {
            if files.len() >= max_files {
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
                if name_text.eq_ignore_ascii_case("node_modules")
                    || name_text.eq_ignore_ascii_case("target")
                    || name_text.eq_ignore_ascii_case("dist")
                {
                    continue;
                }
                stack.push((path, depth + 1));
            } else if file_type.is_file() && is_workspace_markdown(&path) {
                files.push(path);
            }
        }
    }
    files.sort_by(|left, right| {
        workspace_sort_key(root, left)
            .cmp(&workspace_sort_key(root, right))
            .then_with(|| left.cmp(right))
    });
    files
}

/// 工作区搜索命中：`line` 为 1 起始行号，`preview` 为该行去首尾空白后的片段。
#[derive(Debug, serde::Serialize)]
struct WorkspaceMatch {
    path: String,
    line: usize,
    preview: String,
}

/// 批量替换结果：改动文件数、替换次数与涉及的绝对路径。
#[derive(Debug, serde::Serialize)]
struct WorkspaceReplaceResult {
    files_changed: usize,
    replacements: usize,
    files: Vec<String>,
}

/// 按搜索选项编译工作区正则：字面查询先转义，全词时用 `\b` 包裹。
fn build_workspace_regex(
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
fn file_filter_matches(root: &Path, file: &Path, filter: &str, case_sensitive: bool) -> bool {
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
fn char_index_for_byte(line: &str, byte: usize) -> usize {
    line.char_indices()
        .take_while(|(index, _)| *index < byte)
        .count()
}

/// 生成匹配行预览：整行未超上限原样返回；超出时以匹配为中心截断并加 `…`。
fn build_match_preview(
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
#[allow(clippy::too_many_arguments)]
fn search_workspace_files(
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
    let mut matches = Vec::new();
    if query.trim().is_empty() || max_matches == 0 {
        return Ok(matches);
    }
    let compiled = build_workspace_regex(query, case_sensitive, regex, whole_word)?;
    for file in files {
        if matches.len() >= max_matches {
            break;
        }
        if !file_filter_matches(root, file, file_filter, case_sensitive) {
            continue;
        }
        let Ok(metadata) = fs::metadata(file) else {
            continue;
        };
        if !metadata.is_file() || metadata.len() > max_bytes {
            continue;
        }
        let Ok(contents) = fs::read_to_string(file) else {
            continue;
        };
        let path_text = file.to_string_lossy().into_owned();
        for (index, line) in contents.lines().enumerate() {
            if matches.len() >= max_matches {
                return Ok(matches);
            }
            let line_chars: Vec<char> = line.chars().collect();
            for found in compiled.find_iter(line) {
                if matches.len() >= max_matches {
                    return Ok(matches);
                }
                let start = char_index_for_byte(line, found.start());
                let end = char_index_for_byte(line, found.end());
                matches.push(WorkspaceMatch {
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
    Ok(matches)
}

/// 在给定文件列表里批量替换匹配内容，只写回发生变化的文件。
#[allow(clippy::too_many_arguments)]
fn replace_in_workspace_files<F>(
    root: &Path,
    files: &[PathBuf],
    query: &str,
    replacement: &str,
    case_sensitive: bool,
    regex: bool,
    whole_word: bool,
    file_filter: &str,
    max_bytes: u64,
    mut ensure_write: F,
) -> Result<WorkspaceReplaceResult, String>
where
    F: FnMut(&Path) -> Result<(), String>,
{
    let mut result = WorkspaceReplaceResult {
        files_changed: 0,
        replacements: 0,
        files: Vec::new(),
    };
    if query.trim().is_empty() {
        return Ok(result);
    }
    let compiled = build_workspace_regex(query, case_sensitive, regex, whole_word)?;
    for file in files {
        if !file_filter_matches(root, file, file_filter, case_sensitive) {
            continue;
        }
        let Ok(metadata) = fs::metadata(file) else {
            continue;
        };
        if !metadata.is_file() || metadata.len() > max_bytes {
            continue;
        }
        let Ok(contents) = fs::read_to_string(file) else {
            continue;
        };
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
        ensure_write(file)?;
        fs::write(file, replaced.as_ref())
            .map_err(|error| format!("{}: {error}", file.display()))?;
        result.files_changed += 1;
        result.replacements += count;
        result.files.push(file.to_string_lossy().into_owned());
    }
    Ok(result)
}

/// 解析工作区根目录：必须真实存在、是文件夹，并经过调用方指定的授权检查。
fn canonical_workspace_root(root: &str) -> Result<PathBuf, String> {
    let raw = PathBuf::from(root);
    let canonical = raw
        .canonicalize()
        .map_err(|error| format!("{}: {error}", raw.display()))?;
    if !canonical.is_dir() {
        return Err(format!("{}: 不是文件夹", canonical.display()));
    }
    Ok(canonical)
}

/// 工作区命令的统一入口：canonicalize 根目录并确认它已获得目录级写授权。
fn authorized_workspace_root(root: &str, grants: &Grants) -> Result<PathBuf, String> {
    let canonical = canonical_workspace_root(root)?;
    grants.ensure_allowed_dir(&canonical)?;
    Ok(canonical)
}

/// 前端传来的路径相对 root 展开为绝对路径，并拒绝包含 `..` 的写法。
fn workspace_target_path(root: &Path, path: &str) -> Result<PathBuf, String> {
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
fn is_within_root(root: &Path, candidate: &Path) -> bool {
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
fn is_inside_path(parent: &Path, child: &Path) -> bool {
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
fn resolve_workspace_target(root: &Path, target: &Path) -> Result<PathBuf, String> {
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
fn create_workspace_parent(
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

/// 拒绝 UNC（`\\server\share`、`//server/share`）、设备命名空间（`\\.\`）与
/// `\\?\UNC\` 等远端/设备路径。它们在 Windows 上即使只做 canonicalize/metadata
/// 也可能触发向远端主机的出站 SMB 请求（NTLM 泄露 / 内网探测），因此必须在
/// 任何文件系统调用之前、授权判定之前拦下。本机逐字路径 `\\?\C:\...` 仍放行。
fn is_remote_or_device_path(path: &Path) -> bool {
    let text = path.to_string_lossy().replace('/', "\\");
    let lower = text.to_ascii_lowercase();
    if lower.starts_with("\\\\?\\unc\\") || lower.starts_with("\\\\.\\") {
        return true;
    }
    if let Some(rest) = text.strip_prefix("\\\\?\\") {
        let bytes = rest.as_bytes();
        return !(bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':');
    }
    lower.starts_with("\\\\")
}

/// 读取文件：先拦远端/设备路径，再解析链接、**在读取元数据之前**做授权判定，
/// 最后才检查文件类型与大小。
fn ensure_readable_file(path: &Path, max_bytes: u64, grants: &Grants) -> Result<PathBuf, String> {
    if is_remote_or_device_path(path) {
        return Err(format!("{}: 不支持网络或设备路径", path.display()));
    }
    // canonicalize 会解析符号链接，避免用 .md 链接指向任意文件
    let target = path
        .canonicalize()
        .map_err(|error| format!("{}: {error}", path.display()))?;
    grants.ensure_readable(&target)?;
    let metadata =
        fs::metadata(&target).map_err(|error| format!("{}: {error}", target.display()))?;
    if !metadata.is_file() {
        return Err(format!("{}: 不是文件", target.display()));
    }
    if metadata.len() > max_bytes {
        return Err(format!(
            "{}: 文件过大（上限 {} MB）",
            target.display(),
            max_bytes / 1024 / 1024
        ));
    }
    Ok(target)
}

/// 写文件前的顺序：**扩展名 → 授权判定 → 建目录 → 按 canonical 复核**。
///
/// 早先的实现先 `fs::create_dir_all(parent)` 再判授权（S3 审查 B4），
/// 于是任何一个未授权的 `write_text` 调用都能凭空创建任意目录树，判定失败也留下副作用。
/// 现在建目录之前先按「最近一层真实存在的祖先 + 剩余相对段」判定，
/// 建完之后再按 canonical 结果复核一次，挡住中途被符号链接换树的写法。
/// 相对路径先按当前工作目录展开：授权判定必须基于文件的真实位置。
fn prepare_write(path: &str, allowed: &[&str], grants: &Grants) -> Result<PathBuf, String> {
    let raw = PathBuf::from(path);
    let target = if raw.is_absolute() {
        raw
    } else {
        std::env::current_dir()
            .map_err(|error| error.to_string())?
            .join(raw)
    };
    ensure_extension(&target, allowed)?;
    if is_remote_or_device_path(&target) {
        return Err(format!("{}: 不支持网络或设备路径", target.display()));
    }
    let name = target
        .file_name()
        .ok_or_else(|| format!("{}: 没有文件名", target.display()))?;
    let anchor = existing_ancestor_dir(&target, GRANT_ANCESTOR_LIMIT + 1)
        .ok_or_else(|| format!("{}: 找不到已存在的父目录", target.display()))?;
    let tail = target
        .strip_prefix(&anchor)
        .unwrap_or_else(|_| Path::new(name));
    let canonical_anchor = anchor
        .canonicalize()
        .map_err(|error| format!("{}: {error}", anchor.display()))?;
    let derived = canonical_anchor.join(tail);
    grants.ensure_allowed(&derived)?;
    let Some(parent) = derived.parent() else {
        return Err(format!("{}: 无法解析父目录", derived.display()));
    };
    fs::create_dir_all(parent).map_err(|error| format!("{parent:?}: {error}"))?;
    let canonical_parent = parent
        .canonicalize()
        .map_err(|error| format!("{}: {error}", parent.display()))?;
    let resolved = canonical_parent.join(name);
    // 最后一段可能已存在且是指向授权目录之外的符号链接/联接点：必须先解析再复核，
    // 否则 fs::write / fs::rename 会跟随链接写到授权范围之外。
    match fs::symlink_metadata(&resolved) {
        Ok(meta) if meta.file_type().is_symlink() => {
            let canonical = resolved
                .canonicalize()
                .map_err(|error| format!("{}: 无效的符号链接（{error}）", resolved.display()))?;
            if !canonical.is_file() {
                return Err(format!("{}: 符号链接目标不是文件", resolved.display()));
            }
            ensure_extension(&canonical, allowed)?;
            grants.ensure_allowed(&canonical)?;
            Ok(canonical)
        }
        Ok(_) => {
            let canonical = resolved
                .canonicalize()
                .map_err(|error| format!("{}: {error}", resolved.display()))?;
            if !canonical.is_file() {
                return Err(format!("{}: 不是文件", canonical.display()));
            }
            ensure_extension(&canonical, allowed)?;
            grants.ensure_allowed(&canonical)?;
            Ok(canonical)
        }
        // 悬空符号链接：exists() 为 false，但 symlink_metadata 仍能看见；不能写到链接目标
        Err(error) if error.kind() == ErrorKind::NotFound => {
            if fs::symlink_metadata(&resolved).is_ok() {
                return Err(format!("{}: 指向不存在目标的符号链接", resolved.display()));
            }
            grants.ensure_allowed(&resolved)?;
            Ok(resolved)
        }
        Err(error) => Err(format!("{}: {error}", resolved.display())),
    }
}

/// 由 Rust 弹原生打开对话框，并把选中文件所在目录登记为授权目录。
///
/// 前端不再直接调 `plugin:dialog|open`：授权只能来自"用户在系统对话框里真的选过"，
/// 因此不能存在任何让页面脚本自行扩表的命令。对话框本身由操作系统绘制，
/// 脚本能触发的只是"再弹一次框"，拿不到用户没选过的路径。
#[tauri::command]
async fn pick_open_path(
    app: AppHandle,
    grants: tauri::State<'_, Grants>,
) -> Result<Option<String>, String> {
    let picked = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .add_filter("Markdown", &MARKDOWN_EXTENSIONS)
            .blocking_pick_file()
    })
    .await
    .map_err(|error| error.to_string())?;
    let Some(picked) = picked else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(|error| error.to_string())?;
    grants.grant_path(&path);
    Ok(Some(path.to_string_lossy().into_owned()))
}

/// Windows 保留设备名（大小写不敏感；`con.md` 这类带扩展名的基名同样视为保留名）。
fn is_reserved_windows_name(name: &str) -> bool {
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
fn validate_workspace_entry_name(name: &str, is_dir: bool) -> Result<String, String> {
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

fn validate_workspace_target_name(target: &Path, is_dir: bool) -> Result<(), String> {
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
fn validate_workspace_folder_name(name: &str) -> Result<String, String> {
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
async fn pick_new_workspace_path(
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
async fn pick_folder_path(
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
fn list_workspace_markdown(
    root: String,
    grants: tauri::State<'_, Grants>,
) -> Result<Vec<String>, String> {
    let raw = PathBuf::from(&root);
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

fn is_workspace_skipped_dir(name: &str) -> bool {
    name.eq_ignore_ascii_case("node_modules")
        || name.eq_ignore_ascii_case("target")
        || name.eq_ignore_ascii_case("dist")
}

fn collect_workspace_dirs(root: &Path) -> Vec<PathBuf> {
    collect_workspace_dirs_with_limits(root, WORKSPACE_MAX_DEPTH, WORKSPACE_MAX_FILES)
}

/// 递归收集工作区目录（相对路径排序，大小写不敏感）；跳过隐藏条目、符号链接与噪声目录。
fn collect_workspace_dirs_with_limits(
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
fn list_workspace_dirs(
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

fn names_equal_ignore_case(left: &std::ffi::OsStr, right: &std::ffi::OsStr) -> bool {
    match (left.to_str(), right.to_str()) {
        (Some(left), Some(right)) => left.to_lowercase() == right.to_lowercase(),
        _ => left == right,
    }
}

/// 源与目标位于同一个已存在目录、名称仅大小写不同时，返回按目标大小写拼出的目标路径。
/// 大小写敏感文件系统上只要目标不存在，正常 rename 路径即可处理；这里只用于
/// 大小写不敏感文件系统（Windows / macOS）上目标会命中源文件本身的情况。
fn case_only_rename_target(source: &Path, target: &Path) -> Option<PathBuf> {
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
fn same_file_identity(left: &Path, right: &Path) -> bool {
    use std::os::unix::fs::MetadataExt;
    match (fs::metadata(left), fs::metadata(right)) {
        (Ok(left), Ok(right)) => left.dev() == right.dev() && left.ino() == right.ino(),
        _ => false,
    }
}

#[cfg(not(unix))]
fn same_file_identity(_left: &Path, _right: &Path) -> bool {
    false
}

fn unique_rename_temp_path(parent: &Path) -> PathBuf {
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
fn rename_case_only(source: &Path, target: &Path) -> Result<(), String> {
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

fn create_workspace_file_impl(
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
    fs::write(&final_path, contents).map_err(|error| format!("{}: {error}", final_path.display()))
}

/// 在工作区内新建 Markdown 文件。
#[tauri::command]
fn workspace_create_file(
    root: String,
    path: String,
    contents: String,
    grants: tauri::State<'_, Grants>,
) -> Result<(), String> {
    create_workspace_file_impl(&root, &path, &contents, &grants)
}

fn create_workspace_dir_impl(root: &str, path: &str, grants: &Grants) -> Result<(), String> {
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
fn workspace_create_dir(
    root: String,
    path: String,
    grants: tauri::State<'_, Grants>,
) -> Result<(), String> {
    create_workspace_dir_impl(&root, &path, &grants)
}

fn rename_workspace_entry_impl(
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
fn workspace_rename_entry(
    root: String,
    from: String,
    to: String,
    grants: tauri::State<'_, Grants>,
) -> Result<(), String> {
    rename_workspace_entry_impl(&root, &from, &to, &grants)
}

fn delete_workspace_entry_impl(root: &str, path: &str, grants: &Grants) -> Result<(), String> {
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
fn workspace_delete_entry(
    root: String,
    path: String,
    grants: tauri::State<'_, Grants>,
) -> Result<(), String> {
    delete_workspace_entry_impl(&root, &path, &grants)
}

/// 文件戳：用于外部修改检测的修改时间（Unix 毫秒）与大小。
#[derive(Debug, Clone, serde::Serialize)]
struct WorkspaceStamp {
    modified_ms: u64,
    size: u64,
}

#[tauri::command]
fn file_stamp(path: String, grants: tauri::State<'_, Grants>) -> Result<WorkspaceStamp, String> {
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

/// 工作区知识索引条目：标题、标签与双链目标。
#[derive(Debug, serde::Serialize)]
struct KnowledgeEntry {
    path: String,
    title: String,
    tags: Vec<String>,
    links: Vec<String>,
}

static INLINE_TAG_REGEX: LazyLock<regex::Regex> = LazyLock::new(|| {
    regex::Regex::new(r"(?:^|[\s(（,，;；])#([\p{L}\p{N}_/-]+)").expect("inline tag regex")
});

static WIKI_LINK_REGEX: LazyLock<regex::Regex> =
    LazyLock::new(|| regex::Regex::new(r"\[\[([^\[\]]+)\]\]").expect("wiki link regex"));

fn knowledge_strip_tag(raw: &str) -> String {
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

fn knowledge_split_tags(value: &str) -> Vec<String> {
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
            trimmed[1..trimmed.len() - 1].split(',').collect()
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

fn knowledge_clean_inline_tag(raw: &str) -> String {
    raw.trim_end_matches(['-', '/']).to_string()
}

/// frontmatter 的正文起止行号（`start` 为正文第一行，`end` 为闭合分隔行）。
fn knowledge_frontmatter_range(lines: &[&str]) -> Option<(usize, usize)> {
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

fn knowledge_parse_heading(line: &str) -> Option<String> {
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

fn knowledge_title_from_path(path: &str) -> String {
    let name = path.rsplit(['/', '\\']).next().unwrap_or(path);
    match name.rsplit_once('.') {
        Some((stem, _extension)) if !stem.is_empty() => stem.to_string(),
        _ => name.to_string(),
    }
}

fn knowledge_dedup(items: Vec<String>) -> Vec<String> {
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
fn parse_knowledge_entry(path: &str, contents: &str) -> KnowledgeEntry {
    let lines: Vec<&str> = contents
        .split('\n')
        .map(|line| line.trim_end_matches('\r'))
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
    let mut fence: Option<char> = None;
    for line in lines.iter().skip(body_start) {
        let trimmed_start = line.trim_start();
        let fence_char = if trimmed_start.starts_with("```") {
            Some('`')
        } else if trimmed_start.starts_with("~~~") {
            Some('~')
        } else {
            None
        };
        if let Some(ch) = fence_char {
            if fence == Some(ch) {
                fence = None;
            } else if fence.is_none() {
                fence = Some(ch);
            }
            continue;
        }
        if fence.is_some() {
            continue;
        }
        if title.is_none() {
            title = knowledge_parse_heading(line);
        }
        for captures in INLINE_TAG_REGEX.captures_iter(line) {
            if let Some(matched) = captures.get(1) {
                let tag = knowledge_clean_inline_tag(matched.as_str());
                if !tag.is_empty() {
                    tags.push(tag);
                }
            }
        }
        for captures in WIKI_LINK_REGEX.captures_iter(line) {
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

    KnowledgeEntry {
        path: path.to_string(),
        title: title.unwrap_or_else(|| knowledge_title_from_path(path)),
        tags: knowledge_dedup(tags),
        links: knowledge_dedup(links),
    }
}

/// 扫描工作区 Markdown 文件的标题、标签与双链，供知识卡片与关系图使用。
#[tauri::command]
fn workspace_knowledge(
    root: String,
    grants: tauri::State<'_, Grants>,
) -> Result<Vec<KnowledgeEntry>, String> {
    let raw = PathBuf::from(&root);
    let canonical = raw
        .canonicalize()
        .map_err(|error| format!("{}: {error}", raw.display()))?;
    if !canonical.is_dir() {
        return Err(format!("{}: 不是文件夹", canonical.display()));
    }
    grants.ensure_readable_dir(&canonical)?;
    let mut entries = Vec::new();
    for file in collect_workspace_files(&canonical) {
        let Ok(metadata) = fs::metadata(&file) else {
            continue;
        };
        if !metadata.is_file() || metadata.len() > WORKSPACE_SEARCH_MAX_BYTES {
            continue;
        }
        let Ok(contents) = fs::read_to_string(&file) else {
            continue;
        };
        entries.push(parse_knowledge_entry(&file.to_string_lossy(), &contents));
    }
    entries.sort_by(|left, right| left.path.cmp(&right.path));
    Ok(entries)
}

/// 在工作区内全文搜索 Markdown 文件；只允许搜索已授权目录。
#[tauri::command]
fn search_workspace(
    root: String,
    query: String,
    case_sensitive: bool,
    regex: bool,
    whole_word: bool,
    file_filter: String,
    grants: tauri::State<'_, Grants>,
) -> Result<Vec<WorkspaceMatch>, String> {
    let raw = PathBuf::from(&root);
    let canonical = raw
        .canonicalize()
        .map_err(|error| format!("{}: {error}", raw.display()))?;
    if !canonical.is_dir() {
        return Err(format!("{}: 不是文件夹", canonical.display()));
    }
    grants.ensure_readable_dir(&canonical)?;
    if query.trim().is_empty() {
        return Ok(Vec::new());
    }
    let files = collect_workspace_files(&canonical);
    search_workspace_files(
        &canonical,
        &files,
        &query,
        case_sensitive,
        regex,
        whole_word,
        &file_filter,
        WORKSPACE_SEARCH_MAX_MATCHES,
        WORKSPACE_SEARCH_MAX_BYTES,
    )
}

/// 在工作区内批量替换 Markdown 文件中的匹配内容；只允许改动已授权目录。
#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn replace_workspace(
    root: String,
    query: String,
    replacement: String,
    case_sensitive: bool,
    regex: bool,
    whole_word: bool,
    file_filter: String,
    grants: tauri::State<'_, Grants>,
) -> Result<WorkspaceReplaceResult, String> {
    let raw = PathBuf::from(&root);
    let canonical = raw
        .canonicalize()
        .map_err(|error| format!("{}: {error}", raw.display()))?;
    if !canonical.is_dir() {
        return Err(format!("{}: 不是文件夹", canonical.display()));
    }
    grants.ensure_allowed_dir(&canonical)?;
    if query.trim().is_empty() {
        return Ok(WorkspaceReplaceResult {
            files_changed: 0,
            replacements: 0,
            files: Vec::new(),
        });
    }
    let files = collect_workspace_files(&canonical);
    replace_in_workspace_files(
        &canonical,
        &files,
        &query,
        &replacement,
        case_sensitive,
        regex,
        whole_word,
        &file_filter,
        WORKSPACE_SEARCH_MAX_BYTES,
        |file| grants.ensure_allowed(file),
    )
}

/// 由 Rust 弹原生保存对话框并授权目标目录；用户没写扩展名时按过滤器补齐，
/// 这样 `write_text` 就能一律要求合法扩展名（不再放行无扩展名路径）。
#[tauri::command]
async fn pick_save_path(
    app: AppHandle,
    grants: tauri::State<'_, Grants>,
    kind: String,
    default_name: String,
) -> Result<Option<String>, String> {
    let (label, extensions) = save_filter(&kind)?;
    let fallback =
        extensions
            .first()
            .copied()
            .unwrap_or(if label == "HTML" { "html" } else { "md" });
    let picked = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .add_filter(label, extensions)
            .set_file_name(&default_name)
            .blocking_save_file()
    })
    .await
    .map_err(|error| error.to_string())?;
    let Some(picked) = picked else {
        return Ok(None);
    };
    let path = complete_extension(
        picked.into_path().map_err(|error| error.to_string())?,
        fallback,
    );
    grants.grant_path(&path);
    Ok(Some(path.to_string_lossy().into_owned()))
}

/// 读文本文件。前端拿到的是 UTF-8 字符串，编辑器直接载入。
/// 读允许落在读写目录、只读目录或精确文件授权内（见 `Grants`）。
#[tauri::command]
fn read_text(path: String, grants: tauri::State<'_, Grants>) -> Result<String, String> {
    let path = PathBuf::from(&path);
    ensure_extension(&path, &TEXT_EXTENSIONS)?;
    let target = ensure_readable_file(&path, MAX_TEXT_BYTES, &grants)?;
    ensure_extension(&target, &TEXT_EXTENSIONS)?;
    fs::read_to_string(&target).map_err(|error| format!("{}: {error}", target.display()))
}

/// 读二进制文件（图片预览时按需读取字节，转成 Blob URL）。
#[tauri::command]
fn read_binary(path: String, grants: tauri::State<'_, Grants>) -> Result<Vec<u8>, String> {
    let path = PathBuf::from(&path);
    ensure_extension(&path, &BINARY_EXTENSIONS)?;
    let target = ensure_readable_file(&path, MAX_BINARY_BYTES, &grants)?;
    ensure_extension(&target, &BINARY_EXTENSIONS)?;
    fs::read(&target).map_err(|error| format!("{}: {error}", target.display()))
}

/// 写文本文件（Markdown 与导出 HTML）。必须带白名单扩展名，且落在授权目录内。
#[tauri::command]
fn write_text(
    path: String,
    contents: String,
    grants: tauri::State<'_, Grants>,
) -> Result<(), String> {
    if contents.len() as u64 > MAX_TEXT_BYTES {
        return Err("文本超过 32 MB 上限".to_string());
    }
    let target = prepare_write(&path, &TEXT_EXTENSIONS, &grants)?;
    fs::write(&target, contents).map_err(|error| format!("{}: {error}", target.display()))
}

/// 写二进制文件（粘贴图片时保存到文档旁的 assets 目录）。
#[tauri::command]
fn write_binary(
    path: String,
    bytes: Vec<u8>,
    grants: tauri::State<'_, Grants>,
) -> Result<(), String> {
    if bytes.len() as u64 > MAX_BINARY_BYTES {
        return Err("图片超过 20 MB 上限".to_string());
    }
    let target = prepare_write(&path, &BINARY_EXTENSIONS, &grants)?;
    fs::write(&target, bytes).map_err(|error| format!("{}: {error}", target.display()))
}

/// 写导出的 DOCX / EPUB 二进制文档。
#[tauri::command]
fn write_document_binary(
    path: String,
    bytes: Vec<u8>,
    grants: tauri::State<'_, Grants>,
) -> Result<(), String> {
    if bytes.len() as u64 > 100 * 1024 * 1024 {
        return Err("导出文件超过 100 MB 上限".to_string());
    }
    let target = prepare_write(&path, &DOCUMENT_EXTENSIONS, &grants)?;
    fs::write(&target, bytes).map_err(|error| format!("{}: {error}", target.display()))
}

/// 无头浏览器候选路径：依次检查 Edge 与 Chrome 的常见安装位置。
fn headless_browser_candidates() -> Vec<PathBuf> {
    let mut candidates = Vec::new();
    for variable in ["PROGRAMFILES(X86)", "PROGRAMFILES", "LOCALAPPDATA"] {
        let Some(base) = std::env::var_os(variable) else {
            continue;
        };
        let base = PathBuf::from(base);
        candidates.push(
            base.join("Microsoft")
                .join("Edge")
                .join("Application")
                .join("msedge.exe"),
        );
        candidates.push(
            base.join("Google")
                .join("Chrome")
                .join("Application")
                .join("chrome.exe"),
        );
    }
    candidates
}

fn find_headless_browser() -> Option<PathBuf> {
    headless_browser_candidates()
        .into_iter()
        .find(|path| path.is_file())
}

/// 把本地路径转成 file URL，对空格、`#`、`?`、`%` 与非 ASCII 做百分号编码。
fn file_url(path: &Path) -> String {
    let raw = path.to_string_lossy().replace('\\', "/");
    let mut encoded = String::new();
    for byte in raw.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' | b'/' | b':' => {
                encoded.push(byte as char)
            }
            _ => encoded.push_str(&format!("%{byte:02X}")),
        }
    }
    if raw.starts_with('/') {
        format!("file://{encoded}")
    } else {
        format!("file:///{encoded}")
    }
}

/// 用本机 Edge / Chrome 无头模式把 HTML 字符串打印成 PDF。
#[tauri::command]
fn html_to_pdf(
    html: String,
    pdf_path: String,
    grants: tauri::State<'_, Grants>,
) -> Result<(), String> {
    let pdf = prepare_write(&pdf_path, &PDF_EXTENSIONS, &grants)?;
    let Some(browser) = find_headless_browser() else {
        return Err("未找到可用的 Edge 或 Chrome 浏览器，无法生成 PDF".to_string());
    };
    let (temp_html, mut temp_file) = create_unique_temp_file("mdleaf-pdf", ".html")
        .map_err(|error| format!("无头浏览器生成 PDF 失败: {error}"))?;
    temp_file
        .write_all(html.as_bytes())
        .map_err(|error| format!("无头浏览器生成 PDF 失败: {error}"))?;
    drop(temp_file);
    let url = file_url(&temp_html);
    let status = Command::new(&browser)
        .arg("--headless=new")
        .arg("--disable-gpu")
        .arg("--no-pdf-header-footer")
        .arg("--print-to-pdf")
        .arg(&pdf)
        .arg(&url)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
    let succeeded = matches!(status, Ok(result) if result.success())
        && pdf.metadata().map(|meta| meta.len() > 0).unwrap_or(false);
    let _ = fs::remove_file(&temp_html);
    if !succeeded {
        let _ = fs::remove_file(&pdf);
        return Err("无头浏览器生成 PDF 失败".to_string());
    }
    Ok(())
}

/// 判断二进制文件是否存在且位于可读授权范围内（用于图片资产重名检测）。
#[tauri::command]
fn binary_exists(path: String, grants: tauri::State<'_, Grants>) -> Result<bool, String> {
    let path = PathBuf::from(&path);
    ensure_extension(&path, &BINARY_EXTENSIONS)?;
    let Ok(target) = path.canonicalize() else {
        return Ok(false);
    };
    if !target.is_file() {
        return Ok(false);
    }
    Ok(grants.allows_read(&target))
}

/// 重命名图片资产：源与目标扩展名都必须在图片白名单内，源必须在可写授权目录内，目标不得已存在。
#[tauri::command]
fn rename_binary(from: String, to: String, grants: tauri::State<'_, Grants>) -> Result<(), String> {
    let source_raw = PathBuf::from(&from);
    ensure_extension(&source_raw, &BINARY_EXTENSIONS)?;
    let source = source_raw
        .canonicalize()
        .map_err(|error| format!("{}: {error}", source_raw.display()))?;
    if !source.is_file() {
        return Err(format!("{}: 不是文件", source.display()));
    }
    grants.ensure_allowed(&source)?;
    let target = prepare_write(&to, &BINARY_EXTENSIONS, &grants)?;
    if target == source {
        return Ok(());
    }
    if target.exists() {
        return Err("目标文件已存在".to_string());
    }
    fs::rename(&source, &target).map_err(|error| format!("{}: {error}", source.display()))
}

/// 校验外链并统一大小写判断（前端允许 `HTTPS://`，Rust 侧不能只认小写）。
fn validated_external_url(url: &str) -> Result<String, String> {
    let trimmed = url.trim();
    if trimmed.is_empty() {
        return Err("链接为空".to_string());
    }
    if trimmed.chars().any(char::is_whitespace) || trimmed.chars().any(char::is_control) {
        return Err("链接包含空白或控制字符".to_string());
    }
    let lower = trimmed.to_ascii_lowercase();
    if !(lower.starts_with("http://")
        || lower.starts_with("https://")
        || lower.starts_with("mailto:"))
    {
        return Err("只允许打开 http(s) / mailto 链接".to_string());
    }
    Ok(trimmed.to_string())
}

/// 用系统默认浏览器打开链接；拒绝非 http(s)/mailto，且不经过 shell，避免命令注入。
#[tauri::command]
fn open_external(url: String) -> Result<(), String> {
    let url = validated_external_url(&url)?;

    #[cfg(target_os = "windows")]
    let mut command = {
        let mut command = std::process::Command::new("rundll32");
        command.args(["url.dll,FileProtocolHandler", url.as_str()]);
        command
    };
    #[cfg(target_os = "macos")]
    let mut command = {
        let mut command = std::process::Command::new("open");
        command.arg(url.as_str());
        command
    };
    #[cfg(all(unix, not(target_os = "macos")))]
    let mut command = {
        let mut command = std::process::Command::new("xdg-open");
        command.arg(url.as_str());
        command
    };

    command
        .spawn()
        .map(|_| ())
        .map_err(|error| format!("无法打开链接: {error}"))
}

/// 退出由前端触发：它要先确认没有未保存的改动
#[tauri::command]
fn quit_app(app: AppHandle) {
    app.exit(0);
}

/// 显示、取消最小化并聚焦主窗口（托盘图标、托盘菜单与单实例唤回共用）
fn show_main_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// 前端在「关闭时最小化到托盘」开启时调用：隐藏主窗口但不退出应用
#[tauri::command]
fn hide_main_window(window: tauri::WebviewWindow) -> Result<(), String> {
    window.hide().map_err(|error| error.to_string())
}

/* ---------------- 局域网静态分享 ---------------- */

struct ShareState {
    stop: Arc<AtomicBool>,
    port: u16,
}

struct ShareServer(Mutex<Option<ShareState>>);

fn share_mime_type(path: &Path) -> &'static str {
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

fn decode_url_path(raw: &str) -> Option<String> {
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

fn resolve_share_file(root: &Path, raw_path: &str) -> Result<PathBuf, u16> {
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

fn share_response(
    status: u16,
    reason: &str,
    content_type: &str,
    body: &[u8],
    include_body: bool,
) -> Vec<u8> {
    let mut response = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n",
        body.len()
    )
    .into_bytes();
    if include_body {
        response.extend_from_slice(body);
    }
    response
}

fn build_share_response(root: &Path, request: &[u8]) -> Vec<u8> {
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
    let file = match resolve_share_file(root, target) {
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

fn local_lan_ip() -> Option<String> {
    let socket = UdpSocket::bind("0.0.0.0:0").ok()?;
    socket.connect("8.8.8.8:80").ok()?;
    let ip = socket.local_addr().ok()?.ip();
    if ip.is_unspecified() {
        return None;
    }
    Some(ip.to_string())
}

static TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);

/// 可预测的临时路径会被预先埋下的符号链接劫持：每次都带纳秒时间戳与进程内计数器，
/// 并用 `create_new` / `create_dir` 原子占位（已存在即换名重试，绝不跟随链接）。
fn unique_temp_name(prefix: &str, suffix: &str) -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or(0);
    let counter = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    std::env::temp_dir().join(format!(
        "{prefix}-{}-{nanos:x}-{counter:x}{suffix}",
        std::process::id()
    ))
}

fn create_private_temp_file(path: &Path) -> std::io::Result<fs::File> {
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    // 临时 PDF 的 HTML 可能包含未公开文档内容，Unix 下只让当前用户读写
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(path)
}

fn create_private_temp_dir(path: &Path) -> std::io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        let mut builder = fs::DirBuilder::new();
        builder.mode(0o700);
        return builder.create(path);
    }
    #[cfg(not(unix))]
    {
        fs::create_dir(path)
    }
}

fn create_unique_temp_file(prefix: &str, suffix: &str) -> Result<(PathBuf, fs::File), String> {
    for _ in 0..32 {
        let path = unique_temp_name(prefix, suffix);
        match create_private_temp_file(&path) {
            Ok(file) => return Ok((path, file)),
            Err(error) if error.kind() == ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(error.to_string()),
        }
    }
    Err("无法创建临时文件".to_string())
}

/// 分享临时目录必须是临时目录直接子级、命名符合 `mdleaf-share-*` 且不是链接，
/// 防止渲染进程借 `start_lan_share` 把任意已授权目录（例如拖入文件的只读父目录）暴露到局域网。
fn is_share_temp_root(canonical_root: &Path) -> bool {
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
fn create_share_temp_dir(grants: tauri::State<'_, Grants>) -> Result<String, String> {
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
struct LanShareInfo {
    url: String,
    local_url: String,
    port: u16,
}

#[tauri::command]
fn start_lan_share(
    root: String,
    grants: tauri::State<'_, Grants>,
    share: tauri::State<'_, ShareServer>,
) -> Result<LanShareInfo, String> {
    let raw = PathBuf::from(&root);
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
    std::thread::spawn(move || {
        while !thread_stop.load(Ordering::SeqCst) {
            match listener.accept() {
                Ok((mut stream, _)) => {
                    let _ = stream.set_read_timeout(Some(Duration::from_millis(1500)));
                    let _ = stream.set_write_timeout(Some(Duration::from_millis(1500)));
                    let mut request = Vec::new();
                    let mut chunk = [0u8; 2048];
                    loop {
                        match stream.read(&mut chunk) {
                            Ok(0) => break,
                            Ok(read) => {
                                request.extend_from_slice(&chunk[..read]);
                                if request.len() >= 16 * 1024 {
                                    request.truncate(16 * 1024);
                                    break;
                                }
                                if request.windows(4).any(|window| window == b"\r\n\r\n") {
                                    break;
                                }
                            }
                            Err(_) => break,
                        }
                    }
                    if !request.is_empty() {
                        let response = build_share_response(&thread_root, &request);
                        let _ = stream.write_all(&response);
                        let _ = stream.flush();
                    }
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
        url: format!("http://{lan_host}:{port}/"),
        local_url: format!("http://127.0.0.1:{port}/"),
        port,
    })
}

#[tauri::command]
fn stop_lan_share(share: tauri::State<'_, ShareServer>) -> Result<(), String> {
    let mut guard = share.0.lock().map_err(|error| error.to_string())?;
    if let Some(state) = guard.take() {
        state.stop.store(true, Ordering::SeqCst);
        let _ = state.port;
    }
    Ok(())
}

/// 创建系统托盘图标与菜单：左键点击恢复窗口，右键菜单可显示窗口或退出
fn setup_tray(app: &tauri::AppHandle) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "tray-show", "显示 Mdleaf", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "tray-quit", "退出", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &quit])?;
    let mut builder = TrayIconBuilder::with_id("main-tray")
        .tooltip("Mdleaf")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        })
        .on_menu_event(|app, event| match event.id().as_ref() {
            "tray-show" => show_main_window(app),
            "tray-quit" => {
                // 先显示窗口，保证前端可能弹出的未保存确认框可见；再由前端走退出确认与 quit_app
                show_main_window(app);
                let _ = app.emit("tray-quit", ());
            }
            _ => {}
        });
    if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }
    builder.build(app)?;
    Ok(())
}

fn markdown_path(path: &Path) -> Option<String> {
    ensure_extension(path, &MARKDOWN_EXTENSIONS).ok()?;
    path.is_file().then(|| path.to_string_lossy().into_owned())
}

fn markdown_path_from_args(args: impl IntoIterator<Item = OsString>) -> Option<String> {
    args.into_iter()
        .skip(1)
        .find_map(|arg| markdown_path(&PathBuf::from(arg)))
}

fn markdown_path_from_strings(args: &[String]) -> Option<String> {
    args.iter()
        .find_map(|arg| markdown_path(&PathBuf::from(arg)))
}

/// 首次启动时命令行里带的 Markdown 文件（Windows 文件关联会以参数形式启动）
#[tauri::command]
fn initial_file(grants: tauri::State<'_, Grants>) -> Option<String> {
    let path = markdown_path_from_args(std::env::args_os())?;
    // 命令行与文件关联由操作系统转交，等同于用户亲手把**这一个文件**交给了应用；
    // 只授该文件读写 + 父目录只读，不再顺手把整棵目录变成可写（S3 审查 B3）
    grants.grant_entry_file(Path::new(&path));
    Some(path)
}

/// 便携模式：WebView2 的用户数据目录放在 exe 同级的 mdleaf-data。
/// 安装到 Program Files 等只读位置时创建失败，返回 None 让 Tauri 用系统默认目录。
#[cfg(any(target_os = "windows", target_os = "linux"))]
fn portable_data_dir() -> Option<PathBuf> {
    let dir = std::env::current_exe().ok()?.parent()?.join("mdleaf-data");
    fs::create_dir_all(&dir).ok()?;
    // 目录存在不代表可写，实际写一个探针文件确认
    let probe = dir.join(".write-probe");
    fs::write(&probe, b"").ok()?;
    let _ = fs::remove_file(&probe);
    Some(dir)
}

/// 首次迁移：把旧版留在 %LOCALAPPDATA% 的 WebView2 配置复制到便携目录，
/// 保留主题、草稿与最近文件。缓存目录不迁移，否则首启可能复制几百 MB。
#[cfg(any(target_os = "windows", target_os = "linux"))]
fn migrate_legacy_profile(app: &AppHandle, target: &Path) {
    let marker = target.join(".migrated");
    if marker.exists() {
        return;
    }
    let Ok(legacy) = app.path().app_local_data_dir() else {
        return;
    };
    if legacy.as_path() != target && legacy.join("EBWebView").is_dir() {
        // 先清掉上次可能中断的半成品，保证复制结果完整
        if target.join("EBWebView").exists() {
            let _ = fs::remove_dir_all(target.join("EBWebView"));
        }
        if copy_dir(&legacy, target).is_err() {
            return;
        }
    }
    let _ = fs::write(marker, b"portable");
}

#[cfg(any(target_os = "windows", target_os = "linux"))]
fn is_cache_dir(name: &str) -> bool {
    matches!(
        name,
        "Cache" | "Code Cache" | "GPUCache" | "DawnCache" | "ShaderCache" | "GrShaderCache"
    ) || name.eq_ignore_ascii_case("CacheStorage")
}

#[cfg(any(target_os = "windows", target_os = "linux"))]
fn copy_dir(from: &Path, to: &Path) -> std::io::Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let file_type = entry.file_type()?;
        let name = entry.file_name();
        if file_type.is_dir() && is_cache_dir(&name.to_string_lossy()) {
            continue;
        }
        let dest = to.join(&name);
        if file_type.is_dir() {
            copy_dir(&entry.path(), &dest)?;
        } else if file_type.is_file() {
            fs::copy(entry.path(), &dest)?;
        }
    }
    Ok(())
}

/// 显示器工作区（物理像素）与缩放因子。
#[derive(Clone, Copy, Debug, PartialEq)]
struct WorkArea {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    scale_factor: f64,
}

/// 计算得到的窗口几何信息（物理像素）。
#[derive(Clone, Copy, Debug, PartialEq)]
struct WindowGeometry {
    width: u32,
    height: u32,
    x: i32,
    y: i32,
    maximized: bool,
}

/// 插件 `.window-state.json` 中 `main` 条目里窗口尺寸/位置相关的字段。
/// 其它字段（visible/decorated/fullscreen 等）由 serde 默认忽略。
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
#[serde(default)]
struct SavedWindowState {
    width: u32,
    height: u32,
    x: i32,
    y: i32,
    prev_x: i32,
    prev_y: i32,
    maximized: bool,
}

#[derive(Debug, Default, Deserialize)]
struct WindowStateFile {
    #[serde(default)]
    main: Option<SavedWindowState>,
}

/// 首次打开时的默认逻辑尺寸与最小逻辑尺寸。
const DEFAULT_WINDOW_LOGICAL_WIDTH: f64 = 1360.0;
const DEFAULT_WINDOW_LOGICAL_HEIGHT: f64 = 860.0;
const MIN_WINDOW_LOGICAL_WIDTH: f64 = 760.0;
const MIN_WINDOW_LOGICAL_HEIGHT: f64 = 480.0;
/// 首次打开最多占主显示器工作区的比例。
const INITIAL_WINDOW_WORK_AREA_RATIO: f64 = 0.9;
const FALLBACK_WINDOW_WIDTH: u32 = 1280;
const FALLBACK_WINDOW_HEIGHT: u32 = 800;

fn load_saved_window_state(path: &Path) -> Option<SavedWindowState> {
    let text = fs::read_to_string(path).ok()?;
    let file: WindowStateFile = serde_json::from_str(&text).ok()?;
    file.main
}

fn usable_scale(scale_factor: f64) -> f64 {
    if scale_factor.is_finite() && scale_factor > 0.0 {
        scale_factor
    } else {
        1.0
    }
}

fn initial_window_geometry(area: &WorkArea) -> WindowGeometry {
    let scale = usable_scale(area.scale_factor);
    let work_width = area.width as i64;
    let work_height = area.height as i64;
    let target_width = (DEFAULT_WINDOW_LOGICAL_WIDTH * scale).round() as i64;
    let target_height = (DEFAULT_WINDOW_LOGICAL_HEIGHT * scale).round() as i64;
    let max_width = (work_width as f64 * INITIAL_WINDOW_WORK_AREA_RATIO).floor() as i64;
    let max_height = (work_height as f64 * INITIAL_WINDOW_WORK_AREA_RATIO).floor() as i64;
    let min_width = ((MIN_WINDOW_LOGICAL_WIDTH * scale).round() as i64).min(work_width);
    let min_height = ((MIN_WINDOW_LOGICAL_HEIGHT * scale).round() as i64).min(work_height);
    let upper_width = max_width.max(min_width).min(work_width);
    let upper_height = max_height.max(min_height).min(work_height);
    let width = target_width.clamp(min_width, upper_width);
    let height = target_height.clamp(min_height, upper_height);
    WindowGeometry {
        width: width as u32,
        height: height as u32,
        x: area.x + ((work_width - width) / 2) as i32,
        y: area.y + ((work_height - height) / 2) as i32,
        maximized: false,
    }
}

fn restore_window_geometry(
    state: &SavedWindowState,
    work_areas: &[WorkArea],
    primary_area: &WorkArea,
) -> WindowGeometry {
    let saved_width = state.width as i64;
    let saved_height = state.height as i64;
    let (candidate_x, candidate_y) = if state.maximized {
        (state.prev_x, state.prev_y)
    } else {
        (state.x, state.y)
    };
    let left = candidate_x as i64;
    let top = candidate_y as i64;
    let right = left + saved_width;
    let bottom = top + saved_height;

    let mut best_match: Option<(usize, i64)> = None;
    for (index, area) in work_areas.iter().enumerate() {
        let area_left = area.x as i64;
        let area_top = area.y as i64;
        let overlap_width = right.min(area_left + area.width as i64) - left.max(area_left);
        let overlap_height = bottom.min(area_top + area.height as i64) - top.max(area_top);
        if overlap_width <= 0 || overlap_height <= 0 {
            continue;
        }
        let overlap = overlap_width.saturating_mul(overlap_height);
        if overlap > 0 && best_match.is_none_or(|(_, best_area)| overlap > best_area) {
            best_match = Some((index, overlap));
        }
    }

    let (target_area, on_screen) = match best_match {
        Some((index, _)) => (&work_areas[index], true),
        None => (primary_area, false),
    };
    let scale = usable_scale(target_area.scale_factor);
    let work_width = target_area.width as i64;
    let work_height = target_area.height as i64;
    let min_width = ((MIN_WINDOW_LOGICAL_WIDTH * scale).round() as i64).min(work_width);
    let min_height = ((MIN_WINDOW_LOGICAL_HEIGHT * scale).round() as i64).min(work_height);
    let width = saved_width.clamp(min_width, work_width.max(min_width));
    let height = saved_height.clamp(min_height, work_height.max(min_height));

    let (x, y) = if on_screen {
        let max_x = target_area.x as i64 + (work_width - width);
        let max_y = target_area.y as i64 + (work_height - height);
        (
            left.clamp(target_area.x as i64, max_x) as i32,
            top.clamp(target_area.y as i64, max_y) as i32,
        )
    } else {
        (
            primary_area.x + ((primary_area.width as i64 - width) / 2) as i32,
            primary_area.y + ((primary_area.height as i64 - height) / 2) as i32,
        )
    };
    WindowGeometry {
        width: width as u32,
        height: height as u32,
        x,
        y,
        maximized: state.maximized,
    }
}

fn resolve_window_geometry(
    saved: Option<&SavedWindowState>,
    work_areas: &[WorkArea],
    primary: usize,
) -> WindowGeometry {
    let Some(primary_area) = work_areas.get(primary).or_else(|| work_areas.first()) else {
        return WindowGeometry {
            width: FALLBACK_WINDOW_WIDTH,
            height: FALLBACK_WINDOW_HEIGHT,
            x: 0,
            y: 0,
            maximized: saved.is_some_and(|state| state.maximized),
        };
    };
    let Some(state) = saved.filter(|state| state.width > 0 && state.height > 0) else {
        return initial_window_geometry(primary_area);
    };
    restore_window_geometry(state, work_areas, primary_area)
}

#[cfg(target_os = "windows")]
fn disable_webview2_autofill(window: &tauri::WebviewWindow) {
    use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings4;
    use windows_core::Interface;

    let _ = window.with_webview(|webview| unsafe {
        let Ok(core) = webview.controller().CoreWebView2() else {
            return;
        };
        let Ok(settings) = core.Settings() else {
            return;
        };
        let Ok(settings4) = settings.cast::<ICoreWebView2Settings4>() else {
            return;
        };
        let _ = settings4.SetIsGeneralAutofillEnabled(false);
        let _ = settings4.SetIsPasswordAutosaveEnabled(false);
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        // 单实例必须最先注册：第二次启动时把文件路径转交给已运行的窗口
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            if let Some(path) = markdown_path_from_strings(&argv) {
                // 第二次启动带来的路径同样算用户授权，否则"拖到任务栏图标上打开"会读不到
                app.state::<Grants>().grant_entry_file(Path::new(&path));
                let _ = app.emit("open-file", path);
            }
            show_main_window(app);
        }))
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED)
                .skip_initial_state("main")
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .setup(|app| {
            // 授权清单放在应用数据目录，跨重启保留：恢复上次会话后 Ctrl+S 仍要能写回原文件。
            // 清单里只会出现用户亲手给过应用的目录，不会自己长出新的条目。
            let store = app
                .path()
                .app_local_data_dir()
                .ok()
                .map(|dir| dir.join("authorized-folders.txt"));
            if let Some(file) = store.as_ref() {
                if let Some(dir) = file.parent() {
                    let _ = fs::create_dir_all(dir);
                }
            }
            app.manage(Grants::with_store(store));
            app.manage(ShareServer(Mutex::new(None)));
            let saved_window = app
                .path()
                .app_config_dir()
                .ok()
                .map(|dir| dir.join(tauri_plugin_window_state::DEFAULT_FILENAME))
                .and_then(|file| load_saved_window_state(&file));
            let monitors = app.available_monitors().unwrap_or_default();
            let work_areas: Vec<WorkArea> = monitors
                .iter()
                .map(|monitor| {
                    let area = monitor.work_area();
                    WorkArea {
                        x: area.position.x,
                        y: area.position.y,
                        width: area.size.width,
                        height: area.size.height,
                        scale_factor: monitor.scale_factor(),
                    }
                })
                .collect();
            let primary_index = app
                .primary_monitor()
                .ok()
                .flatten()
                .and_then(|primary| {
                    let position = primary.position();
                    let size = primary.size();
                    monitors.iter().position(|monitor| {
                        monitor.position() == position && monitor.size() == size
                    })
                })
                .unwrap_or(0);
            let geometry =
                resolve_window_geometry(saved_window.as_ref(), &work_areas, primary_index);
            let builder = tauri::WebviewWindowBuilder::new(
                app,
                "main",
                tauri::WebviewUrl::App("index.html".into()),
            )
            .title("Mdleaf 编辑器")
            .inner_size(1280.0, 800.0)
            .min_inner_size(760.0, 480.0)
            .decorations(false)
            .visible(false)
            // 否则 WebView2 会吞掉 Ctrl+T / Ctrl+W / Ctrl+F 等快捷键
            .browser_accelerator_keys(false);
            // Windows / Linux 走便携数据目录；macOS 的 WKWebView 不支持自定义目录
            #[cfg(any(target_os = "windows", target_os = "linux"))]
            let builder = match portable_data_dir() {
                Some(dir) => {
                    migrate_legacy_profile(app.handle(), &dir);
                    builder.data_directory(dir)
                }
                None => builder,
            };
            let window = builder.build()?;
            #[cfg(target_os = "windows")]
            disable_webview2_autofill(&window);
            window.set_size(tauri::PhysicalSize::new(geometry.width, geometry.height))?;
            window.set_position(tauri::PhysicalPosition::new(geometry.x, geometry.y))?;
            if work_areas.is_empty() {
                let _ = window.center();
            }
            if geometry.maximized {
                window.maximize()?;
            }
            window.show()?;
            window.set_focus()?;
            setup_tray(app.handle())?;
            Ok(())
        })
        .on_window_event(|window, event| {
            // 拦截系统关闭按钮，让前端先确认未保存的修改；确认后由 quit_app 退出
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.emit("close-requested", ());
            }
            // 拖放进来的路径只有这里能拿到：tauri-runtime-wry 先把 wry 的拖放事件合成
            // WindowEvent::DragDrop，前端监听的 tauri://drag-drop 正是由它转发出来的，
            // 因此 Rust 侧与 JS 侧看到的拖放一致，不存在"JS 收到而 Rust 收不到"的情况。
            if let tauri::WindowEvent::DragDrop(DragDropEvent::Drop { paths, .. }) = event {
                let grants = window.state::<Grants>();
                for path in paths {
                    // 拖放给的是文件，授权也止于文件（父目录只读，见 grant_entry_file）
                    grants.grant_entry_file(path);
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            pick_open_path,
            pick_folder_path,
            pick_new_workspace_path,
            pick_save_path,
            list_workspace_markdown,
            list_workspace_dirs,
            workspace_create_file,
            workspace_create_dir,
            workspace_rename_entry,
            workspace_delete_entry,
            file_stamp,
            search_workspace,
            replace_workspace,
            workspace_knowledge,
            read_text,
            read_binary,
            write_text,
            write_binary,
            write_document_binary,
            html_to_pdf,
            binary_exists,
            rename_binary,
            open_external,
            quit_app,
            hide_main_window,
            create_share_temp_dir,
            start_lan_share,
            stop_lan_share,
            initial_file
        ])
        .build(tauri::generate_context!())
        .expect("Mdleaf 启动失败");

    app.run(|app_handle, event| {
        // macOS 的 Finder 双击通过 RunEvent::Opened 传入文件，而不是 argv
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Opened { urls } = event {
            for url in urls {
                if let Ok(path) = url.to_file_path() {
                    if let Some(path) = markdown_path(&path) {
                        app_handle
                            .state::<Grants>()
                            .grant_entry_file(Path::new(&path));
                        let _ = app_handle.emit("open-file", path);
                    }
                }
            }
        }
        #[cfg(not(target_os = "macos"))]
        {
            let _ = (app_handle, event);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extensions_are_checked_case_insensitively() {
        assert!(ensure_extension(Path::new("a.MD"), &MARKDOWN_EXTENSIONS).is_ok());
        assert!(ensure_extension(Path::new("a.exe"), &MARKDOWN_EXTENSIONS).is_err());
        assert!(ensure_extension(Path::new("no-extension"), &MARKDOWN_EXTENSIONS).is_err());
    }

    #[test]
    fn workspace_folder_name_is_validated() {
        assert_eq!(
            validate_workspace_folder_name("  我的工作区").unwrap(),
            "我的工作区"
        );
        assert_eq!(
            validate_workspace_folder_name("My Notes").unwrap(),
            "My Notes"
        );
        assert!(validate_workspace_folder_name("").is_err());
        assert!(validate_workspace_folder_name("   ").is_err());
        assert!(validate_workspace_folder_name(".").is_err());
        assert!(validate_workspace_folder_name("..").is_err());
        assert!(validate_workspace_folder_name("name.").is_err());
        assert!(validate_workspace_folder_name("name ").is_err());
        for bad in [
            "a/b", "a\\b", "a:b", "a*b", "a?b", "a<b", "a>b", "a|b", "a\"b", "a\0b", "a\nb",
        ] {
            assert!(
                validate_workspace_folder_name(bad).is_err(),
                "应拒绝非法名称：{bad:?}"
            );
        }
        for reserved in ["CON", "con.md", "prn", "AUX.txt", "NUL", "COM1", "lpt9"] {
            assert!(
                validate_workspace_folder_name(reserved).is_err(),
                "应拒绝 Windows 保留名称：{reserved:?}"
            );
        }
        assert!(validate_workspace_folder_name("console").is_ok());
    }

    #[test]
    fn workspace_entry_names_share_validation_rules() {
        assert_eq!(
            validate_workspace_entry_name("notes.md", false).unwrap(),
            "notes.md"
        );
        assert_eq!(
            validate_workspace_entry_name("Notes.MD", false).unwrap(),
            "Notes.MD"
        );
        assert_eq!(
            validate_workspace_entry_name("我的文件夹", true).unwrap(),
            "我的文件夹"
        );
        assert!(validate_workspace_entry_name("folder.name", true).is_ok());
        assert!(validate_workspace_entry_name("folder.md", true).is_ok());
        assert!(validate_workspace_entry_name("console.md", false).is_ok());
        assert!(validate_workspace_entry_name("com10.md", false).is_ok());
        assert!(validate_workspace_entry_name("notes-com1.md", false).is_ok());
        assert!(validate_workspace_entry_name(" leading", true).is_ok());

        for bad_file in [
            "",
            ".",
            "..",
            "notes",
            "notes.exe",
            "a/b.md",
            "a\\b.md",
            "a:b.md",
            "a*b.md",
            "a?b.md",
            "a<b.md",
            "a>b.md",
            "a|b.md",
            "a\"b.md",
            "a\0b.md",
            "a\nb.md",
            "trailing.md ",
            "trailing.md.",
            "CON.md",
            "con.md",
            "Prn.txt",
            "aux.md",
            "NUL.md",
            "COM1.md",
            "com9.txt",
            "LPT1.markdown",
            "lpt9.mdx",
        ] {
            assert!(
                validate_workspace_entry_name(bad_file, false).is_err(),
                "应拒绝非法文件名：{bad_file:?}"
            );
        }
        for bad_dir in [
            "", ".", "..", "a/b", "a\\b", "a*b", "name ", "name.", "con", "NUL.txt", "COM1", "lpt9",
        ] {
            assert!(
                validate_workspace_entry_name(bad_dir, true).is_err(),
                "应拒绝非法文件夹名：{bad_dir:?}"
            );
        }
    }

    #[test]
    fn authorized_workspace_root_requires_dir_grant_and_blocks_others() {
        let root = temp_tree("workspace-authorized-root");
        let other = temp_tree("workspace-authorized-other");
        let canonical_root = root.canonicalize().unwrap();
        let root_text = root.to_string_lossy().into_owned();

        let grants = Grants::default();
        assert!(
            authorized_workspace_root(&root_text, &grants).is_err(),
            "未授权目录必须被拒绝"
        );

        grants.grant_dir(canonical_root.clone());
        assert_eq!(
            authorized_workspace_root(&root_text, &grants).unwrap(),
            canonical_root
        );
        assert!(
            authorized_workspace_root(&other.to_string_lossy(), &grants).is_err(),
            "不能借已授权目录访问其它根目录"
        );

        let read_only = Grants::default();
        read_only.grant_read_dir(&canonical_root);
        assert!(
            authorized_workspace_root(&root_text, &read_only).is_err(),
            "只读目录授权不能用于工作区写命令"
        );

        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&other);
    }

    #[test]
    fn workspace_commands_require_grant_and_validate_target_names() {
        let root = temp_tree("workspace-commands");
        let canonical_root = root.canonicalize().unwrap();
        let root_text = canonical_root.to_string_lossy().into_owned();
        let grants = Grants::default();

        let file = canonical_root.join("notes.md");
        let file_text = file.to_string_lossy().into_owned();
        assert!(
            create_workspace_file_impl(&root_text, &file_text, "# hi", &grants).is_err(),
            "未授权根目录不能创建文件"
        );
        assert!(!file.exists());

        grants.grant_dir(canonical_root.clone());
        create_workspace_file_impl(&root_text, &file_text, "# hi", &grants).unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap(), "# hi");

        for bad in ["CON.md", "con.md", "bad.exe", "bad:name.md", "trailing.md."] {
            let target = canonical_root.join(bad);
            assert!(
                create_workspace_file_impl(&root_text, &target.to_string_lossy(), "x", &grants)
                    .is_err(),
                "应拒绝非法目标名称：{bad}"
            );
            assert!(!target.exists());
        }

        let reserved_dir = canonical_root.join("NUL");
        assert!(
            create_workspace_dir_impl(&root_text, &reserved_dir.to_string_lossy(), &grants)
                .is_err()
        );
        assert!(!reserved_dir.exists());
        let dir = canonical_root.join("docs");
        create_workspace_dir_impl(&root_text, &dir.to_string_lossy(), &grants).unwrap();
        assert!(dir.is_dir());

        let other = temp_tree("workspace-commands-other");
        let other_root = other.canonicalize().unwrap();
        let other_file = other_root.join("x.md");
        assert!(
            create_workspace_file_impl(
                &other_root.to_string_lossy(),
                &other_file.to_string_lossy(),
                "x",
                &grants
            )
            .is_err(),
            "其它工作区根目录未授权"
        );
        assert!(!other_file.exists());

        assert!(rename_workspace_entry_impl(
            &root_text,
            &file_text,
            &canonical_root.join("CON.md").to_string_lossy(),
            &grants
        )
        .is_err());
        assert!(file.is_file());

        delete_workspace_entry_impl(&root_text, &file_text, &grants).unwrap();
        assert!(!file.exists());

        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&other);
    }

    #[test]
    fn workspace_rename_supports_case_only_renames() {
        let root = temp_tree("workspace-case-rename");
        let canonical_root = root.canonicalize().unwrap();
        let root_text = canonical_root.to_string_lossy().into_owned();
        let grants = Grants::default();
        grants.grant_dir(canonical_root.clone());

        let file = canonical_root.join("note.md");
        fs::write(&file, "hello").unwrap();
        let renamed_file = canonical_root.join("Note.md");
        rename_workspace_entry_impl(
            &root_text,
            &file.to_string_lossy(),
            &renamed_file.to_string_lossy(),
            &grants,
        )
        .unwrap();
        assert_eq!(fs::read_to_string(&renamed_file).unwrap(), "hello");
        let names_after_file = entry_names(&canonical_root);
        assert!(
            names_after_file.contains(&"Note.md".to_string()),
            "文件名大小写应真正改变：{names_after_file:?}"
        );
        assert!(!names_after_file.contains(&"note.md".to_string()));

        let dir = canonical_root.join("Folder");
        fs::create_dir(&dir).unwrap();
        fs::write(dir.join("doc.md"), "doc").unwrap();
        let renamed_dir = canonical_root.join("folder");
        rename_workspace_entry_impl(
            &root_text,
            &dir.to_string_lossy(),
            &renamed_dir.to_string_lossy(),
            &grants,
        )
        .unwrap();
        assert!(renamed_dir.is_dir());
        assert_eq!(
            fs::read_to_string(renamed_dir.join("doc.md")).unwrap(),
            "doc"
        );
        let names_after_dir = entry_names(&canonical_root);
        assert!(
            names_after_dir.contains(&"folder".to_string()),
            "目录名大小写应真正改变：{names_after_dir:?}"
        );
        assert!(!names_after_dir.contains(&"Folder".to_string()));

        // 仅大小写以外的非法目标名依然被拒绝
        assert!(rename_workspace_entry_impl(
            &root_text,
            &renamed_file.to_string_lossy(),
            &canonical_root.join("bad.exe").to_string_lossy(),
            &grants
        )
        .is_err());
        assert!(renamed_file.is_file());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn document_save_filters_use_matching_extensions() {
        assert_eq!(save_filter("docx").unwrap(), ("Word", &["docx"][..]));
        assert_eq!(save_filter("epub").unwrap(), ("EPUB", &["epub"][..]));
        assert!(save_filter("pdf").is_err());
    }

    #[test]
    fn file_url_encodes_special_characters() {
        let url = file_url(Path::new(r"C:\Users\a b\笔记#1?.html"));
        assert_eq!(url, "file:///C:/Users/a%20b/%E7%AC%94%E8%AE%B0%231%3F.html");
        assert_eq!(
            file_url(Path::new("/tmp/a b.html")),
            "file:///tmp/a%20b.html"
        );
    }

    #[test]
    fn external_links_are_validated() {
        assert_eq!(
            validated_external_url(" HTTPS://Example.com/x ").unwrap(),
            "HTTPS://Example.com/x"
        );
        assert!(validated_external_url("ftp://example.com").is_err());
        assert!(validated_external_url("https://example.com/a b").is_err());
        assert!(validated_external_url("").is_err());
    }

    #[test]
    fn cache_directories_are_skipped() {
        assert!(is_cache_dir("Cache"));
        assert!(is_cache_dir("GPUCache"));
        assert!(is_cache_dir("cachestorage"));
        assert!(!is_cache_dir("Local Storage"));
    }

    #[test]
    fn command_line_markdown_path_is_detected() {
        let dir = std::env::temp_dir().join(format!("mdleaf-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let markdown = dir.join("today.md");
        let executable = dir.join("app.exe");
        fs::write(&markdown, "# 标题").unwrap();
        fs::write(&executable, "").unwrap();

        assert_eq!(
            markdown_path_from_args(vec![
                OsString::from("mdleaf.exe"),
                markdown.clone().into_os_string()
            ]),
            Some(markdown.to_string_lossy().into_owned())
        );
        assert_eq!(
            markdown_path_from_args(vec![
                OsString::from("mdleaf.exe"),
                executable.into_os_string()
            ]),
            None
        );

        let _ = fs::remove_dir_all(&dir);
    }

    /// 为单个用例建一棵独立的临时目录树
    fn temp_tree(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("mdleaf-grant-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn entry_names(dir: &Path) -> Vec<String> {
        fs::read_dir(dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect()
    }

    fn granted(dirs: &[&Path]) -> Vec<PathBuf> {
        dirs.iter().map(|dir| dir.to_path_buf()).collect()
    }

    #[test]
    fn only_the_granted_tree_is_allowed() {
        let root = temp_tree("tree");
        let docs = root.join("docs");
        let other = root.join("other");
        fs::create_dir_all(&docs).unwrap();
        fs::create_dir_all(&other).unwrap();
        let nested = docs.join("a").join("b");
        fs::create_dir_all(&nested).unwrap();
        let inside = nested.join("note.md");
        let outside = other.join("secret.md");
        fs::write(&inside, "x").unwrap();
        fs::write(&outside, "x").unwrap();

        let set = granted(&[&docs]);
        assert!(within_any(&set, &inside), "授权目录的子树应当可读");
        assert!(!within_any(&set, &outside), "未授权目录必须被拒绝");

        // 对话框入口落在文件所在的那层目录（最小范围），而不是整棵 docs
        let grants = Grants::default();
        assert_eq!(
            grants.grant_path(&inside),
            Some(Grant::Dir(fs::canonicalize(&nested).unwrap()))
        );
        assert!(grants.allows(&fs::canonicalize(&inside).unwrap()));
        assert!(!grants.allows(&fs::canonicalize(&outside).unwrap()));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn sibling_directory_sharing_a_prefix_is_not_granted() {
        //  naive 的字符串 starts_with 会把 /docs 当成 /docsearch 的前缀，必须按组件比较
        let granted_dir = Path::new("/home/u/docs");
        let set = granted(&[granted_dir]);
        assert!(!within_any(&set, Path::new("/home/u/docsearch/a.md")));
        assert!(!within_any(&set, Path::new("/home/u/a.md")));
        assert!(within_any(&set, Path::new("/home/u/docs/a.md")));
        assert!(within_any(&set, Path::new("/home/u/docs/x/y/a.md")));
    }

    #[test]
    fn extensionless_and_foreign_extensions_are_rejected_for_write() {
        // 这两个就是启动目录持久化与 shell 配置文件覆盖的写法
        assert!(ensure_extension(Path::new("/home/u/.bashrc"), &TEXT_EXTENSIONS).is_err());
        assert!(ensure_extension(Path::new("/home/u/.profile"), &TEXT_EXTENSIONS).is_err());
        assert!(ensure_extension(
            Path::new("C:\\Users\\u\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\payload"),
            &TEXT_EXTENSIONS
        )
        .is_err());
        assert!(ensure_extension(Path::new("/home/u/evil.exe"), &TEXT_EXTENSIONS).is_err());
        assert!(ensure_extension(Path::new("/home/u/note.md"), &TEXT_EXTENSIONS).is_ok());
    }

    #[test]
    fn save_dialog_completion_appends_missing_extension() {
        assert_eq!(
            complete_extension(PathBuf::from("/home/u/notes"), "md"),
            PathBuf::from("/home/u/notes.md")
        );
        assert_eq!(
            complete_extension(PathBuf::from("/home/u/page"), "html"),
            PathBuf::from("/home/u/page.html")
        );
        // 用户已经写了扩展名时不得改写
        assert_eq!(
            complete_extension(PathBuf::from("/home/u/notes.txt"), "md"),
            PathBuf::from("/home/u/notes.txt")
        );
    }

    #[test]
    fn ungranted_read_is_refused_before_the_file_is_touched() {
        let root = temp_tree("refuse");
        let docs = root.join("docs");
        let private = root.join("private");
        fs::create_dir_all(&docs).unwrap();
        fs::create_dir_all(&private).unwrap();
        let secret = private.join("secret.md");
        fs::write(&secret, "秘密").unwrap();

        let grants = Grants::default();
        grants.grant_path(&docs.join("a.md"));
        let error = grants
            .ensure_readable(&fs::canonicalize(&secret).unwrap())
            .expect_err("未授权目录必须报错");
        assert!(
            error.contains("未授权访问该目录"),
            "错误文案要能指路：{error}"
        );

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn grant_list_survives_restart_and_drops_stale_entries() {
        let root = temp_tree("persist");
        let docs = root.join("docs");
        fs::create_dir_all(&docs).unwrap();
        let store = root.join("authorized-folders.txt");

        {
            let grants = Grants::with_store(Some(store.clone()));
            grants.grant_path(&docs.join("note.md"));
            // allows 收的是命令层 canonicalize 之后的目标，与 prepare_write 的返回一致
            assert!(grants.allows(&fs::canonicalize(&docs).unwrap().join("note.md")));
        }
        // 重新载入后仍然授权，恢复上次会话后的 Ctrl+S 才不会被打断
        let reloaded = Grants::with_store(Some(store.clone()));
        assert!(reloaded.allows(&fs::canonicalize(&docs).unwrap().join("note.md")));

        // 已经不存在的目录不会进入集合
        fs::write(&store, format!("{}\n", root.join("gone").display())).unwrap();
        let stale = Grants::with_store(Some(store.clone()));
        assert_eq!(stale.snapshot().len(), 0);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn missing_directory_is_granted_at_its_existing_ancestor() {
        let root = temp_tree("ancestor");
        fs::create_dir_all(&root).unwrap();
        assert_eq!(
            existing_ancestor_dir(
                &root.join("new").join("sub").join("a.md"),
                GRANT_ANCESTOR_LIMIT
            ),
            Some(root.clone())
        );
        // 回溯落点（root）还没有任何授权时，不能凭一个不存在的路径把它开出来
        let cold = Grants::default();
        assert_eq!(
            cold.grant_path(&root.join("new").join("sub").join("a.md")),
            None
        );
        assert!(cold.snapshot().is_empty(), "越界的回溯不得产生目录授权");

        // 用户先在 root 里选过一个真实文件（root 因此已授权）之后，
        // 另存为到尚未存在的子目录才允许落在 root 上——属于既有范围
        let seed = root.join("seed.md");
        fs::write(&seed, "x").unwrap();
        let grants = Grants::default();
        assert_eq!(
            grants.grant_path(&seed),
            Some(Grant::Dir(fs::canonicalize(&root).unwrap()))
        );
        assert!(grants
            .grant_path(&root.join("new").join("sub").join("a.md"))
            .is_some());
        assert!(grants.allows(&fs::canonicalize(&root).unwrap().join("new").join("a.md")));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn backoff_never_opens_a_top_level_or_system_directory() {
        // 审查员的两个探针输入。`C:\definitely\…` 由层数上界挡住；
        // `C:\Windows\Nope\deep\…` 只差两层就落到系统目录，层数界不够用，
        // 必须靠「回溯落点要在既有授权范围内」这条挡住。
        let probes: Vec<PathBuf> = if cfg!(windows) {
            let system_root = std::env::var_os("SystemRoot")
                .map(PathBuf::from)
                .unwrap_or_else(|| PathBuf::from("C:\\Windows"));
            vec![
                PathBuf::from("C:\\definitely\\not\\here\\a\\b\\c.md"),
                system_root.join("Nope").join("deep").join("x.md"),
            ]
        } else {
            vec![
                PathBuf::from("/definitely/not/here/a/b/c.md"),
                PathBuf::from("/usr/share/not/here/deep/x.md"),
            ]
        };
        let grants = Grants::default();
        for probe in &probes {
            assert_eq!(
                grants.grant_path(probe),
                None,
                "不在既有授权内的深路径不得开出目录授权：{}",
                probe.display()
            );
            assert!(
                !grants.allows(probe),
                "探针路径仍然不可写：{}",
                probe.display()
            );
        }
        assert!(
            !grants
                .snapshot()
                .iter()
                .any(|line| line.starts_with("d ") || line.starts_with("r ")),
            "探针不得留下任何目录级授权：{:?}",
            grants.snapshot()
        );
        assert!(!grants.allows(Path::new("/etc/passwd")));
        assert!(!grants.allows_read(Path::new("/etc/passwd")));
    }

    #[test]
    fn link_inside_a_granted_directory_cannot_reach_outside() {
        let root = temp_tree("escape");
        let docs = root.join("docs");
        let private = root.join("private");
        fs::create_dir_all(&docs).unwrap();
        fs::create_dir_all(&private).unwrap();
        let secret = private.join("secret.md");
        fs::write(&secret, "秘密").unwrap();

        let link = docs.join("link");
        if let Err(error) = create_directory_link(&private, &link) {
            // 连特权受限的环境也要留下证据，而不是假装通过
            eprintln!("跳过链接用例：当前环境无法创建目录链接（{error}）");
            let _ = fs::remove_dir_all(&root);
            return;
        }

        let via_link = link.join("secret.md");
        let canonical = fs::canonicalize(&via_link).unwrap();
        assert!(
            canonical.starts_with(fs::canonicalize(&private).unwrap()),
            "canonicalize 应当把链接解析到授权目录之外"
        );

        let grants = Grants::default();
        grants.grant_path(&docs.join("real.md"));
        assert!(
            !grants.allows(&canonical),
            "经符号链接/junction 指向授权目录之外的文件必须被拒绝"
        );
        // 同一棵树里的正常文件仍然放行，说明拒绝不是因为路径整体失效
        let normal = docs.join("real.md");
        fs::write(&normal, "ok").unwrap();
        assert!(grants.allows(&fs::canonicalize(&normal).unwrap()));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn ancestor_walk_is_bounded() {
        // B1：路径不存在时不再一路爬到盘根；超过上溯层数就不授权
        let root = temp_tree("bounded");
        fs::create_dir_all(&root).unwrap();
        let deep = root.join("a").join("b").join("c").join("d").join("e.md");
        // 需要上溯 5 层才碰到存在的目录，超出 GRANT_ANCESTOR_LIMIT
        assert_eq!(existing_ancestor_dir(&deep, GRANT_ANCESTOR_LIMIT), None);
        assert_eq!(
            existing_ancestor_dir(&deep, GRANT_ANCESTOR_LIMIT + 1),
            Some(root.clone())
        );

        let grants = Grants::default();
        assert_eq!(grants.grant_path(&deep), None, "越界的祖先不能被授权");
        assert!(grants.snapshot().is_empty(), "拒绝时不得留下任何授权");
        assert!(!grants.allows(&deep));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn drive_root_and_home_are_never_granted_as_directories() {
        // B1 的第二道界：祖先存在也不够，盘根与用户主目录不能整棵交给应用
        assert!(too_broad(Path::new("/")), "文件系统根太宽");
        let root = temp_tree("notbroad");
        assert!(
            !too_broad(&fs::canonicalize(&root).unwrap()),
            "普通项目目录不该被判太宽"
        );

        if let Some(home) = home_dir().and_then(|home| home.canonicalize().ok()) {
            assert!(too_broad(&home), "用户主目录太宽：{}", home.display());
            let grants = Grants::default();
            // 主目录里一个尚未存在的文件：既不能授出目录，也没有文件可授
            assert_eq!(
                grants.grant_path(&home.join("mdleaf-不存在-的文件.md")),
                None
            );
            assert!(
                !grants
                    .snapshot()
                    .iter()
                    .any(|line| line.starts_with("d ") || line.starts_with("r ")),
                "主目录不得被升级成读写或只读目录授权"
            );
        }
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn eviction_drops_the_oldest_and_keeps_the_newest() {
        // B2：淘汰必须按插入顺序。原来的 HashSet::iter().take(64) 会把刚授权的挤掉，
        // 用户侧表现成随机的「明明选过这个目录却保存失败」
        let root = temp_tree("lru");
        let grants = Grants::default();
        fs::create_dir_all(root.join("d0")).unwrap();
        let first = fs::canonicalize(root.join("d0")).unwrap();
        grants.grant_dir(first.clone());
        for index in 1..=GRANT_LIMIT {
            let dir = root.join(format!("d{index}"));
            fs::create_dir_all(&dir).unwrap();
            grants.grant_dir(fs::canonicalize(&dir).unwrap());
        }
        assert_eq!(
            lock_list(&grants.dirs).len(),
            GRANT_LIMIT,
            "上限必须严格成立"
        );
        assert!(
            !grants.allows(&first.join("a.md")),
            "第 65 次授权后，最旧的那条必须被淘汰"
        );
        let newest = fs::canonicalize(root.join(format!("d{GRANT_LIMIT}"))).unwrap();
        assert!(
            grants.allows(&newest.join("a.md")),
            "刚授权的目录不能被随机淘汰"
        );

        // 重复授权算「最近使用」，移到末尾后不会立刻被下一轮的淘汰波及
        grants.grant_dir(first.clone());
        let extra = root.join("again");
        fs::create_dir_all(&extra).unwrap();
        grants.grant_dir(fs::canonicalize(&extra).unwrap());
        assert!(
            grants.allows(&first.join("a.md")),
            "重新授权过的目录应当排在最新一侧"
        );
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn entry_file_grant_is_file_scoped_with_read_only_parent() {
        // B3：拖放 / 命令行只交出**一个文件**，不该顺带把整棵目录变成可写
        let root = temp_tree("entry");
        let docs = root.join("docs");
        fs::create_dir_all(&docs).unwrap();
        let given = docs.join("given.md");
        let sibling = docs.join("sibling.md");
        let image = docs.join("pic.png");
        fs::write(&given, "给定的文件").unwrap();
        fs::write(&sibling, "同目录另一份").unwrap();
        fs::write(&image, "PNG").unwrap();

        let grants = Grants::default();
        assert_eq!(
            grants.grant_entry_file(&given),
            Some(Grant::File(fs::canonicalize(&given).unwrap()))
        );
        let canonical_given = fs::canonicalize(&given).unwrap();
        assert!(grants.allows_read(&canonical_given));
        assert!(
            grants.allows(&canonical_given),
            "拖进来的文件要能原地 Ctrl+S"
        );
        assert!(
            grants.allows_read(&fs::canonicalize(&image).unwrap()),
            "只读父目录是为了让 .md 里的相对图片还能显示"
        );
        assert!(
            !grants.allows(&fs::canonicalize(&sibling).unwrap()),
            "同目录的其它文件不得被顺带授出写权限"
        );
        assert!(
            !grants.allows_read(&fs::canonicalize(&root).unwrap().join("other.md")),
            "上一级目录不在授权范围内"
        );
        // 目录级授权只可能来自对话框入口
        assert!(lock_list(&grants.dirs).is_empty());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn refused_write_does_not_create_directories() {
        // B4：授权判定必须早于 create_dir_all，否则被拒的调用也留下了目录树
        let root = temp_tree("order");
        let docs = root.join("docs");
        fs::create_dir_all(&docs).unwrap();
        let grants = Grants::default();
        let fresh = docs.join("fresh").join("deep").join("note.md");
        let error = prepare_write(&fresh.to_string_lossy(), &TEXT_EXTENSIONS, &grants)
            .expect_err("未授权目录必须被拒");
        assert!(error.contains("未授权访问该目录"), "文案要指路：{error}");
        assert!(!docs.join("fresh").exists(), "被拒的写入不得创建任何目录");

        // 授权之后同一路径可以建目录，并解析成 canonical 目标
        grants.grant_dir(fs::canonicalize(&docs).unwrap());
        let resolved = prepare_write(&fresh.to_string_lossy(), &TEXT_EXTENSIONS, &grants).unwrap();
        assert!(
            resolved.ends_with("note.md"),
            "返回值仍指向该文件：{resolved:?}"
        );
        assert!(docs.join("fresh").join("deep").is_dir());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn remote_and_device_paths_are_rejected_before_fs_access() {
        for bad in [
            r"\\attacker.example\share\a.png",
            r"//attacker.example/share/a.png",
            r"\\.\pipe\x.png",
            r"\\?\UNC\server\share\a.png",
        ] {
            assert!(is_remote_or_device_path(Path::new(bad)), "应拒绝：{bad}");
        }
        assert!(!is_remote_or_device_path(Path::new(r"C:\docs\a.png")));
        assert!(!is_remote_or_device_path(Path::new(r"\\?\C:\docs\a.png")));
        let grants = Grants::default();
        let error = ensure_readable_file(
            Path::new(r"\\attacker.example\share\a.png"),
            MAX_BINARY_BYTES,
            &grants,
        )
        .expect_err("UNC 必须在任何文件访问前被拒");
        assert!(error.contains("网络或设备路径"), "{error}");
    }

    #[test]
    fn symlinked_write_target_outside_grant_is_refused() {
        let root = temp_tree("write-link");
        let docs = root.join("docs");
        let outside = root.join("outside");
        fs::create_dir_all(&docs).unwrap();
        fs::create_dir_all(&outside).unwrap();
        let secret = outside.join("secret.txt");
        fs::write(&secret, "original").unwrap();
        let link = docs.join("pwn.md");
        if let Err(error) = create_file_link(&secret, &link) {
            eprintln!("跳过文件符号链接用例：当前环境无法创建文件链接（{error}）");
            let _ = fs::remove_dir_all(&root);
            return;
        }
        let grants = Grants::default();
        grants.grant_dir(fs::canonicalize(&docs).unwrap());
        let error = prepare_write(&link.to_string_lossy(), &TEXT_EXTENSIONS, &grants)
            .expect_err("指向授权目录外的符号链接必须被拒绝");
        assert!(
            error.contains("未授权访问") || error.contains("符号链接"),
            "{error}"
        );
        assert_eq!(fs::read_to_string(&secret).unwrap(), "original");

        // 悬空符号链接同样拒绝
        let dangling = docs.join("dangling.md");
        if create_file_link(&outside.join("missing.txt"), &dangling).is_ok() {
            assert!(
                prepare_write(&dangling.to_string_lossy(), &TEXT_EXTENSIONS, &grants).is_err(),
                "悬空符号链接不得作为写入目标"
            );
        }
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn write_through_directory_link_outside_grant_is_refused() {
        let root = temp_tree("write-junction");
        let docs = root.join("docs");
        let outside = root.join("outside");
        fs::create_dir_all(&docs).unwrap();
        fs::create_dir_all(&outside).unwrap();
        let link = docs.join("link");
        if let Err(error) = create_directory_link(&outside, &link) {
            eprintln!("跳过目录链接用例：当前环境无法创建目录链接（{error}）");
            let _ = fs::remove_dir_all(&root);
            return;
        }
        let grants = Grants::default();
        grants.grant_dir(fs::canonicalize(&docs).unwrap());
        // 经目录链接写到授权目录外，必须在建目录 / 写入前拒绝
        let target = link.join("nested").join("pwn.md");
        let error = prepare_write(&target.to_string_lossy(), &TEXT_EXTENSIONS, &grants)
            .expect_err("经目录链接写到授权目录外必须被拒绝");
        assert!(error.contains("未授权访问"), "{error}");
        assert!(!outside.join("nested").exists());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn lan_share_only_accepts_app_temp_dirs() {
        let root = temp_tree("share-root");
        fs::create_dir_all(&root).unwrap();
        assert!(!is_share_temp_root(&fs::canonicalize(&root).unwrap()));
        let dir = unique_temp_name("mdleaf-share-test", "");
        fs::create_dir(&dir).unwrap();
        assert!(is_share_temp_root(&dir.canonicalize().unwrap()));
        let _ = fs::remove_dir_all(&dir);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn comparison_keys_ignore_case_and_verbatim_prefix() {
        // B9：Windows 的 starts_with 区分大小写，比较键要统一
        let list = granted(&[Path::new("/home/u/Docs")]);
        // Windows 上大小写不同也算命中；Unix 区分大小写，必须不命中
        assert_eq!(
            within_any(&list, Path::new("/home/u/docs/a.md")),
            !cfg!(unix)
        );
        // `\\?\` 逐字前缀（canonicalize 的产物）与手工拼出的同一路径必须等价
        let plain = Path::new("C:\\Users\\u\\project");
        let verbatim = Path::new("\\\\?\\C:\\Users\\u\\project");
        assert_eq!(comparable(plain), comparable(verbatim));
        let list = granted(&[verbatim]);
        assert!(within_any(&list, Path::new("C:\\Users\\u\\project\\a.md")));
    }

    #[test]
    fn persisted_list_refuses_symlinked_entries() {
        // B10：清单是磁盘上的普通文本，条目若被换成链接就必须丢弃，不能跟随
        let root = temp_tree("persist-link");
        let docs = root.join("docs");
        let private = root.join("private");
        fs::create_dir_all(&docs).unwrap();
        fs::create_dir_all(&private).unwrap();
        let link = root.join("link");
        if let Err(error) = create_directory_link(&private, &link) {
            eprintln!("跳过链接条目用例：当前环境无法创建目录链接（{error}）");
            let _ = fs::remove_dir_all(&root);
            return;
        }
        let store = root.join("authorized-folders.txt");
        fs::write(&store, format!("d {}\n", link.display())).unwrap();
        let grants = Grants::with_store(Some(store.clone()));
        assert_eq!(
            grants.snapshot(),
            Vec::<String>::new(),
            "链接目录项不得进入授权清单"
        );
        assert!(!grants.allows_read(&private.join("secret.md")));

        // 真实条目照常载入，且新格式（带前缀）与旧格式（整行目录）都能读
        let note = docs.join("note.md");
        fs::write(&note, "x").unwrap();
        fs::write(
            &store,
            format!(
                "d {}\nf {}\n",
                fs::canonicalize(&docs).unwrap().display(),
                fs::canonicalize(&note).unwrap().display()
            ),
        )
        .unwrap();
        let grants = Grants::with_store(Some(store.clone()));
        assert!(grants.allows(&fs::canonicalize(&docs).unwrap().join("a.md")));
        assert!(grants.allows_read(&fs::canonicalize(&note).unwrap()));

        fs::write(
            &store,
            format!("{}\n", fs::canonicalize(&docs).unwrap().display()),
        )
        .unwrap();
        let legacy = Grants::with_store(Some(store));
        assert!(legacy.allows(&fs::canonicalize(&docs).unwrap().join("a.md")));
        let _ = fs::remove_dir_all(&root);
    }

    fn work_area(x: i32, y: i32, width: u32, height: u32) -> WorkArea {
        WorkArea {
            x,
            y,
            width,
            height,
            scale_factor: 1.0,
        }
    }

    fn saved_state(width: u32, height: u32, x: i32, y: i32) -> SavedWindowState {
        SavedWindowState {
            width,
            height,
            x,
            y,
            ..SavedWindowState::default()
        }
    }

    #[test]
    fn first_open_centers_default_size_on_1920_work_area() {
        let areas = [work_area(0, 0, 1920, 1032)];
        let geometry = resolve_window_geometry(None, &areas, 0);
        assert_eq!(
            geometry,
            WindowGeometry {
                width: 1360,
                height: 860,
                x: 280,
                y: 86,
                maximized: false,
            }
        );
    }

    #[test]
    fn first_open_fits_small_screen_work_area() {
        let areas = [work_area(0, 0, 1366, 728)];
        let geometry = resolve_window_geometry(None, &areas, 0);
        assert_eq!(
            geometry,
            WindowGeometry {
                width: 1229,
                height: 655,
                x: 68,
                y: 36,
                maximized: false,
            }
        );
    }

    #[test]
    fn first_open_respects_scale_factor() {
        let areas = [WorkArea {
            x: 0,
            y: 0,
            width: 3840,
            height: 2080,
            scale_factor: 1.5,
        }];
        let geometry = resolve_window_geometry(None, &areas, 0);
        assert_eq!(
            geometry,
            WindowGeometry {
                width: 2040,
                height: 1290,
                x: 900,
                y: 395,
                maximized: false,
            }
        );
    }

    #[test]
    fn saved_state_is_kept_when_visible() {
        let areas = [work_area(0, 0, 1920, 1032)];
        let saved = saved_state(1359, 800, 311, 130);
        assert_eq!(
            resolve_window_geometry(Some(&saved), &areas, 0),
            WindowGeometry {
                width: 1359,
                height: 800,
                x: 311,
                y: 130,
                maximized: false,
            }
        );
    }

    #[test]
    fn oversized_saved_state_is_clamped_to_work_area() {
        let areas = [work_area(0, 0, 1920, 1032)];
        let saved = saved_state(3000, 2000, 100, 100);
        assert_eq!(
            resolve_window_geometry(Some(&saved), &areas, 0),
            WindowGeometry {
                width: 1920,
                height: 1032,
                x: 0,
                y: 0,
                maximized: false,
            }
        );
    }

    #[test]
    fn off_screen_saved_state_centers_on_primary() {
        let areas = [work_area(0, 0, 1920, 1032)];
        let saved = saved_state(1200, 800, 5000, 5000);
        assert_eq!(
            resolve_window_geometry(Some(&saved), &areas, 0),
            WindowGeometry {
                width: 1200,
                height: 800,
                x: 360,
                y: 116,
                maximized: false,
            }
        );

        let huge = saved_state(3000, 2000, 5000, 5000);
        assert_eq!(
            resolve_window_geometry(Some(&huge), &areas, 0),
            WindowGeometry {
                width: 1920,
                height: 1032,
                x: 0,
                y: 0,
                maximized: false,
            }
        );
    }

    #[test]
    fn maximized_state_restores_previous_position_and_maximized() {
        let areas = [work_area(0, 0, 1920, 1032)];
        let saved = SavedWindowState {
            width: 1200,
            height: 800,
            x: 0,
            y: 0,
            prev_x: 200,
            prev_y: 150,
            maximized: true,
        };
        assert_eq!(
            resolve_window_geometry(Some(&saved), &areas, 0),
            WindowGeometry {
                width: 1200,
                height: 800,
                x: 200,
                y: 150,
                maximized: true,
            }
        );
    }

    #[test]
    fn saved_state_on_negative_secondary_monitor_stays_there() {
        let areas = [work_area(0, 0, 1920, 1032), work_area(-1920, 0, 1920, 1040)];
        let saved = saved_state(1200, 800, -1500, 100);
        assert_eq!(
            resolve_window_geometry(Some(&saved), &areas, 0),
            WindowGeometry {
                width: 1200,
                height: 800,
                x: -1500,
                y: 100,
                maximized: false,
            }
        );

        let partially_offscreen = saved_state(1200, 800, -1500, 300);
        assert_eq!(
            resolve_window_geometry(Some(&partially_offscreen), &areas, 0),
            WindowGeometry {
                width: 1200,
                height: 800,
                x: -1500,
                y: 240,
                maximized: false,
            }
        );
    }

    #[test]
    fn zero_saved_size_falls_back_to_first_open_geometry() {
        let areas = [work_area(0, 0, 1920, 1032)];
        let zero_width = saved_state(0, 800, 10, 10);
        let expected = resolve_window_geometry(None, &areas, 0);
        assert_eq!(
            resolve_window_geometry(Some(&zero_width), &areas, 0),
            expected
        );
        let zero_height = saved_state(1200, 0, 10, 10);
        assert_eq!(
            resolve_window_geometry(Some(&zero_height), &areas, 0),
            expected
        );
    }

    #[test]
    fn saved_window_state_file_ignores_unknown_fields_and_bad_files() {
        let root = temp_tree("window-state");
        let file = root.join(".window-state.json");
        let content = r#"{
          "main": {
            "width": 1359, "height": 800, "x": 311, "y": 130,
            "prev_x": 0, "prev_y": 0, "maximized": false,
            "visible": true, "decorated": false, "fullscreen": false
          }
        }"#;
        fs::write(&file, content).unwrap();
        let parsed = load_saved_window_state(&file).unwrap();
        assert_eq!(parsed, saved_state(1359, 800, 311, 130));

        fs::write(&file, r#"{"other": {"width": 1}}"#).unwrap();
        assert_eq!(load_saved_window_state(&file), None);
        fs::write(&file, "not json").unwrap();
        assert_eq!(load_saved_window_state(&file), None);
        assert_eq!(load_saved_window_state(&root.join("missing.json")), None);
        let _ = fs::remove_dir_all(&root);
    }

    fn relative_strings(root: &Path, files: &[PathBuf]) -> Vec<String> {
        files
            .iter()
            .map(|path| {
                path.strip_prefix(root)
                    .unwrap_or(path)
                    .to_string_lossy()
                    .replace('\\', "/")
            })
            .collect()
    }

    #[test]
    fn collect_workspace_files_keeps_nested_markdown_and_skips_noise() {
        let root = temp_tree("workspace-collect");
        fs::create_dir_all(root.join("notes").join("deep")).unwrap();
        fs::create_dir_all(root.join(".hidden")).unwrap();
        fs::create_dir_all(root.join("node_modules").join("pkg")).unwrap();
        fs::create_dir_all(root.join("target")).unwrap();
        fs::create_dir_all(root.join("dist")).unwrap();
        fs::write(root.join("readme.MD"), "x").unwrap();
        fs::write(root.join(".secret.md"), "x").unwrap();
        fs::write(root.join("notes").join("a.markdown"), "x").unwrap();
        fs::write(root.join("notes").join("b.Mdx"), "x").unwrap();
        fs::write(root.join("notes").join("deep").join("c.txt"), "x").unwrap();
        fs::write(root.join("notes").join("skip.html"), "x").unwrap();
        fs::write(root.join("notes").join("noext"), "x").unwrap();
        fs::write(root.join(".hidden").join("h.md"), "x").unwrap();
        fs::write(root.join("node_modules").join("pkg").join("n.md"), "x").unwrap();
        fs::write(root.join("target").join("t.md"), "x").unwrap();
        fs::write(root.join("dist").join("d.md"), "x").unwrap();

        let canonical = root.canonicalize().unwrap();
        let files = collect_workspace_files(&canonical);
        assert_eq!(
            relative_strings(&canonical, &files),
            vec![
                "notes/a.markdown",
                "notes/b.Mdx",
                "notes/deep/c.txt",
                "readme.MD"
            ]
        );
        assert!(files.iter().all(|path| path.is_absolute()));
        assert_eq!(
            files,
            collect_workspace_files(&canonical),
            "排序必须稳定，不受目录遍历顺序影响"
        );

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn collect_workspace_files_sorts_case_insensitively() {
        let root = temp_tree("workspace-sort");
        for name in ["zeta.md", "Alpha.md", "beta.md", "GAMMA.txt"] {
            fs::write(root.join(name), "x").unwrap();
        }
        let canonical = root.canonicalize().unwrap();
        let files = collect_workspace_files(&canonical);
        assert_eq!(
            relative_strings(&canonical, &files),
            vec!["Alpha.md", "beta.md", "GAMMA.txt", "zeta.md"]
        );
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn collect_workspace_files_respects_depth_and_file_limits() {
        let root = temp_tree("workspace-limits");
        fs::write(root.join("top.md"), "x").unwrap();
        let mut dir = root.clone();
        for level in 1..=8 {
            dir = dir.join(format!("level{level}"));
            fs::create_dir_all(&dir).unwrap();
            fs::write(dir.join(format!("file{level}.md")), "x").unwrap();
        }
        let canonical = root.canonicalize().unwrap();
        let files = collect_workspace_files(&canonical);
        let relative = relative_strings(&canonical, &files);
        assert!(relative.contains(&"top.md".to_string()));
        // 第 8 层（level1..level7 下的文件）仍然收集，第 9 层被深度上限截断
        assert!(relative
            .contains(&"level1/level2/level3/level4/level5/level6/level7/file7.md".to_string()));
        assert!(!relative.iter().any(|path| path.contains("file8.md")));

        let limited = collect_workspace_files_with_limits(&canonical, WORKSPACE_MAX_DEPTH, 3);
        assert_eq!(limited.len(), 3, "超出文件上限即停止");
        assert_eq!(WORKSPACE_MAX_FILES, 2000);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn ensure_readable_dir_checks_granted_subtree_by_components() {
        let root = temp_tree("workspace-dir-auth");
        let docs = root.join("docs");
        let nested = docs.join("sub");
        let similar = root.join("docsearch");
        let other = root.join("other");
        fs::create_dir_all(&nested).unwrap();
        fs::create_dir_all(&similar).unwrap();
        fs::create_dir_all(&other).unwrap();
        let canonical_docs = docs.canonicalize().unwrap();
        let canonical_nested = nested.canonicalize().unwrap();
        let canonical_similar = similar.canonicalize().unwrap();
        let canonical_other = other.canonicalize().unwrap();

        let grants = Grants::default();
        let denied = grants
            .ensure_readable_dir(&canonical_docs)
            .expect_err("未授权目录必须报错");
        assert!(
            denied.contains("未授权访问该目录"),
            "文案要能指路：{denied}"
        );

        grants.grant_dir(canonical_docs.clone());
        assert!(grants.ensure_readable_dir(&canonical_docs).is_ok());
        assert!(grants.ensure_readable_dir(&canonical_nested).is_ok());
        assert!(
            grants.ensure_readable_dir(&canonical_similar).is_err(),
            "前缀相似但不是子目录的路径必须被拒绝"
        );
        assert!(grants.ensure_readable_dir(&canonical_other).is_err());

        let read_only = Grants::default();
        read_only.grant_read_dir(&similar);
        assert!(read_only.ensure_readable_dir(&canonical_similar).is_ok());

        let file_granted = Grants::default();
        lock_list(&file_granted.files).push(canonical_docs.clone());
        assert!(file_granted.ensure_readable_dir(&canonical_docs).is_ok());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn ensure_allowed_dir_accepts_granted_dir_itself_and_rejects_others() {
        let root = temp_tree("workspace-write-auth");
        let docs = root.join("docs");
        let nested = docs.join("sub");
        let other = root.join("other");
        fs::create_dir_all(&nested).unwrap();
        fs::create_dir_all(&other).unwrap();
        let canonical_root = root.canonicalize().unwrap();
        let canonical_docs = docs.canonicalize().unwrap();
        let canonical_nested = nested.canonicalize().unwrap();

        let grants = Grants::default();
        grants.grant_dir(canonical_docs.clone());
        assert!(
            grants.ensure_allowed_dir(&canonical_docs).is_ok(),
            "授权目录自身必须可写"
        );
        assert!(
            grants.ensure_allowed_dir(&canonical_nested).is_ok(),
            "授权目录的已存在子目录必须可写"
        );
        assert!(
            grants
                .ensure_allowed_dir(&canonical_docs.join("not-yet-created"))
                .is_ok(),
            "授权目录下尚不存在的子目录也必须可写"
        );
        let denied = grants
            .ensure_allowed_dir(&canonical_root)
            .expect_err("仅授权 docs 时其父目录必须被拒绝");
        assert!(
            denied.contains("未授权访问该目录"),
            "文案要能指路：{denied}"
        );
        assert!(grants
            .ensure_allowed_dir(&other.canonicalize().unwrap())
            .is_err());

        let read_only = Grants::default();
        read_only.grant_read_dir(&canonical_docs);
        assert!(
            read_only.ensure_allowed_dir(&canonical_docs).is_err(),
            "只读目录授权不能用于写入"
        );

        // 记录既有语义：ensure_allowed 按父目录判定，对授权目录自身必然失败，
        // 这正是工作区命令此前误报「未授权访问该目录」的根因。
        assert!(
            grants.ensure_allowed(&canonical_docs).is_err(),
            "ensure_allowed 不适用于授权目录自身"
        );

        let _ = fs::remove_dir_all(&root);
    }

    #[cfg(unix)]
    fn create_directory_link(target: &Path, link: &Path) -> std::io::Result<()> {
        std::os::unix::fs::symlink(target, link)
    }

    #[cfg(windows)]
    fn create_directory_link(target: &Path, link: &Path) -> std::io::Result<()> {
        // mklink 是 cmd 内建命令；/J 建的是目录 junction，普通用户即可创建，
        // 而 canonicalize 同样会解析它，所以能真实验证"链接逃逸"这条路被堵住。
        let output = std::process::Command::new("cmd.exe")
            .args(["/C", "mklink", "/J"])
            .arg(link)
            .arg(target)
            .output()?;
        if output.status.success() {
            Ok(())
        } else {
            Err(std::io::Error::other("mklink /J 失败"))
        }
    }

    #[cfg(unix)]
    fn create_file_link(target: &Path, link: &Path) -> std::io::Result<()> {
        std::os::unix::fs::symlink(target, link)
    }

    #[cfg(windows)]
    fn create_file_link(target: &Path, link: &Path) -> std::io::Result<()> {
        std::os::windows::fs::symlink_file(target, link)
    }

    fn write_search_fixture(root: &Path, name: &str, contents: &str) -> PathBuf {
        let path = root.join(name);
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).unwrap();
        }
        fs::write(&path, contents).unwrap();
        path
    }

    #[test]
    fn workspace_path_validation_stays_under_root() {
        assert!(is_within_root(
            Path::new("/tmp/docs"),
            Path::new("/tmp/docs/a.md")
        ));
        assert!(!is_within_root(
            Path::new("/tmp/docs"),
            Path::new("/tmp/docs-other/a.md")
        ));
        assert!(is_inside_path(
            Path::new("/tmp/docs/sub"),
            Path::new("/tmp/docs/sub/a/b.md")
        ));
        assert!(!is_inside_path(
            Path::new("/tmp/docs/sub"),
            Path::new("/tmp/docs/sub-other")
        ));

        let root = temp_tree("workspace-paths");
        let docs = root.join("docs");
        fs::create_dir_all(&docs).unwrap();
        let canonical_root = root.canonicalize().unwrap();
        let nested = canonical_root.join("docs").join("fresh").join("note.md");
        let parent_escape = docs.join("..").join("x.md");
        assert!(
            workspace_target_path(&canonical_root, &parent_escape.to_string_lossy()).is_err(),
            "带 .. 的路径必须被拒"
        );
        let resolved = resolve_workspace_target(&canonical_root, &nested).unwrap();
        assert_eq!(
            comparable(&resolved),
            comparable(&canonical_root.join("docs").join("fresh").join("note.md"))
        );
        // 预检不得创建任何目录
        assert!(!canonical_root.join("docs").join("fresh").exists());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn workspace_dir_collection_skips_hidden_and_noise() {
        let root = temp_tree("workspace-dirs");
        fs::create_dir_all(root.join("docs").join("empty")).unwrap();
        fs::create_dir_all(root.join("node_modules").join("pkg")).unwrap();
        fs::create_dir_all(root.join(".hidden")).unwrap();
        fs::write(root.join("note.md"), "x").unwrap();
        let canonical = root.canonicalize().unwrap();
        let dirs = collect_workspace_dirs(&canonical);
        let relative: Vec<String> = dirs
            .iter()
            .map(|path| workspace_sort_key(&canonical, path))
            .collect();
        assert_eq!(relative, vec!["docs".to_string(), "docs/empty".to_string()]);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn search_workspace_files_respects_case_sensitivity_and_unicode() {
        let root = temp_tree("workspace-search-case");
        let file = write_search_fixture(
            &root,
            "a.md",
            "Hello world\nhello there\nHELLO\n中文 Hello 测试\n中文 hello\nİstanbul\n",
        );
        let files = vec![file];

        let sensitive = search_workspace_files(
            &root,
            &files,
            "hello",
            true,
            false,
            false,
            "",
            100,
            u64::MAX,
        )
        .unwrap();
        assert_eq!(
            sensitive.iter().map(|item| item.line).collect::<Vec<_>>(),
            vec![2, 5]
        );

        let insensitive = search_workspace_files(
            &root,
            &files,
            "Hello",
            false,
            false,
            false,
            "",
            100,
            u64::MAX,
        )
        .unwrap();
        assert_eq!(
            insensitive.iter().map(|item| item.line).collect::<Vec<_>>(),
            vec![1, 2, 3, 4, 5]
        );

        let chinese =
            search_workspace_files(&root, &files, "测试", true, false, false, "", 100, u64::MAX)
                .unwrap();
        assert_eq!(chinese.len(), 1);
        assert_eq!(chinese[0].line, 4);
        assert!(chinese[0].preview.contains("中文 Hello 测试"));

        let chinese_mixed = search_workspace_files(
            &root,
            &files,
            "中文 hELLO",
            false,
            false,
            false,
            "",
            100,
            u64::MAX,
        )
        .unwrap();
        assert_eq!(
            chinese_mixed
                .iter()
                .map(|item| item.line)
                .collect::<Vec<_>>(),
            vec![4, 5]
        );

        // 多字节字符行的预览截断按字符下标换算，不能 panic
        let unicode = search_workspace_files(
            &root,
            &files,
            "STANBUL",
            false,
            false,
            false,
            "",
            100,
            u64::MAX,
        )
        .unwrap();
        assert_eq!(unicode.len(), 1);
        assert_eq!(unicode[0].line, 6);
        assert!(unicode[0].preview.contains("İstanbul"));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn search_workspace_files_reports_multiple_matches_and_keeps_order() {
        let root = temp_tree("workspace-search-multi");
        let first = write_search_fixture(&root, "b.md", "foo bar foo\nbaz\nfoo\n");
        let second = write_search_fixture(&root, "a.md", "foo\nfoo bar\n");
        let files = vec![first.clone(), second.clone()];

        let matches =
            search_workspace_files(&root, &files, "foo", true, false, false, "", 100, u64::MAX)
                .unwrap();
        let summary: Vec<(String, usize)> = matches
            .iter()
            .map(|item| (item.path.clone(), item.line))
            .collect();
        let first_text = first.to_string_lossy().into_owned();
        let second_text = second.to_string_lossy().into_owned();
        assert_eq!(
            summary,
            vec![
                (first_text.clone(), 1),
                (first_text.clone(), 1),
                (first_text, 3),
                (second_text.clone(), 1),
                (second_text, 2),
            ]
        );
        assert_eq!(matches[0].preview, "foo bar foo");

        let truncated =
            search_workspace_files(&root, &files, "foo", true, false, false, "", 2, u64::MAX)
                .unwrap();
        assert_eq!(truncated.len(), 2);
        assert_eq!(truncated[0].line, 1);
        assert_eq!(truncated[1].line, 1);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn search_workspace_files_skips_empty_query_large_and_invalid_files() {
        let root = temp_tree("workspace-search-skip");
        let small = write_search_fixture(&root, "small.md", "needle\n");
        let large = write_search_fixture(&root, "large.md", "needle needle needle\n");
        let invalid = root.join("invalid.md");
        fs::write(&invalid, [0xff, 0xfe, 0xfd, b'n']).unwrap();
        let html = write_search_fixture(&root, "page.html", "needle\n");

        let files = vec![small.clone(), large.clone(), invalid, html.clone()];
        assert!(search_workspace_files(
            &root,
            &files,
            "   ",
            true,
            false,
            false,
            "",
            100,
            u64::MAX
        )
        .unwrap()
        .is_empty());

        let markdown_only = vec![small.clone(), large.clone(), files[2].clone()];
        let limited = search_workspace_files(
            &root,
            &markdown_only,
            "needle",
            true,
            false,
            false,
            "",
            100,
            10,
        )
        .unwrap();
        assert_eq!(limited.len(), 1);
        assert_eq!(limited[0].path, small.to_string_lossy());

        // 调用方 collect_workspace_files 不会把 html 放进输入列表
        let collected = collect_workspace_files(&root);
        assert!(!collected.iter().any(|path| path.ends_with("page.html")));
        let matches = search_workspace_files(
            &root, &collected, "needle", true, false, false, "", 100, 1024,
        )
        .unwrap();
        assert_eq!(matches.len(), 4);
        assert!(matches
            .iter()
            .any(|item| item.path == small.to_string_lossy()));
        assert!(matches
            .iter()
            .all(|item| item.path != html.to_string_lossy()));
        assert!(html.exists());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn search_workspace_files_truncates_preview_and_trims_whitespace() {
        let root = temp_tree("workspace-search-preview");
        let long_line = format!("   {}needle{}   ", "a".repeat(200), "b".repeat(200));
        let file = write_search_fixture(&root, "long.md", &format!("  hello  \n{long_line}\n"));
        let files = vec![file];

        let hello = search_workspace_files(
            &root,
            &files,
            "hello",
            true,
            false,
            false,
            "",
            100,
            u64::MAX,
        )
        .unwrap();
        assert_eq!(hello.len(), 1);
        assert_eq!(hello[0].preview, "hello");

        let preview = &search_workspace_files(
            &root,
            &files,
            "needle",
            true,
            false,
            false,
            "",
            100,
            u64::MAX,
        )
        .unwrap()[0]
            .preview;
        assert!(preview.contains("needle"), "匹配词必须保留: {preview}");
        assert!(preview.starts_with('…'), "左侧应截断: {preview}");
        assert!(preview.ends_with('…'), "右侧应截断: {preview}");
        assert!(
            preview.chars().count() <= WORKSPACE_PREVIEW_MAX_CHARS,
            "预览长度应受限: {}",
            preview.chars().count()
        );
        assert!(
            !preview.contains("   needle"),
            "首尾空白应已去除: {preview}"
        );

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn search_workspace_files_supports_regex_whole_word_and_file_filter() {
        let root = temp_tree("workspace-search-options");
        let notes = write_search_fixture(
            &root,
            "notes/a.md",
            "cat\nconcatenate\ncat.\nhallo hxllo\nHELLO world\n",
        );
        let docs = write_search_fixture(&root, "docs/b.md", "cat\n");
        let root_txt = write_search_fixture(&root, "c.txt", "cat\n");
        let files = vec![notes.clone(), docs.clone(), root_txt.clone()];

        let regexed = search_workspace_files(
            &root,
            &files,
            "h[ae]llo",
            false,
            true,
            false,
            "",
            100,
            u64::MAX,
        )
        .unwrap();
        assert_eq!(
            regexed
                .iter()
                .map(|item| (item.path.clone(), item.line))
                .collect::<Vec<_>>(),
            vec![
                (notes.to_string_lossy().into_owned(), 4),
                (notes.to_string_lossy().into_owned(), 5),
            ]
        );

        let whole =
            search_workspace_files(&root, &files, "cat", true, false, true, "", 100, u64::MAX)
                .unwrap();
        assert_eq!(
            whole
                .iter()
                .map(|item| (item.path.clone(), item.line))
                .collect::<Vec<_>>(),
            vec![
                (notes.to_string_lossy().into_owned(), 1),
                (notes.to_string_lossy().into_owned(), 3),
                (docs.to_string_lossy().into_owned(), 1),
                (root_txt.to_string_lossy().into_owned(), 1),
            ]
        );

        let insensitive = search_workspace_files(
            &root,
            &files,
            "hello",
            false,
            false,
            false,
            "",
            100,
            u64::MAX,
        )
        .unwrap();
        assert_eq!(insensitive.len(), 1);
        assert_eq!(insensitive[0].line, 5);

        let by_name = search_workspace_files(
            &root,
            &files,
            "cat",
            true,
            false,
            false,
            "a.md",
            100,
            u64::MAX,
        )
        .unwrap();
        assert_eq!(by_name.len(), 3);
        assert!(by_name
            .iter()
            .all(|item| item.path == notes.to_string_lossy()));

        let by_glob = search_workspace_files(
            &root,
            &files,
            "cat",
            true,
            false,
            false,
            "*.md",
            100,
            u64::MAX,
        )
        .unwrap();
        assert_eq!(by_glob.len(), 4);
        assert!(by_glob
            .iter()
            .all(|item| item.path != root_txt.to_string_lossy()));

        let by_path_glob = search_workspace_files(
            &root,
            &files,
            "cat",
            true,
            false,
            false,
            "docs/*",
            100,
            u64::MAX,
        )
        .unwrap();
        assert_eq!(by_path_glob.len(), 1);
        assert_eq!(by_path_glob[0].path, docs.to_string_lossy());

        let invalid =
            search_workspace_files(&root, &files, "(", true, true, false, "", 100, u64::MAX);
        assert!(invalid.unwrap_err().starts_with("正则表达式无效："));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn replace_in_workspace_files_handles_literal_regex_and_unchanged_files() {
        let root = temp_tree("workspace-replace");
        let literal = write_search_fixture(&root, "literal.md", "a $1 a\n");
        let regex = write_search_fixture(&root, "regex.md", "foo123 foo456\n");
        let unchanged = write_search_fixture(&root, "unchanged.md", "xyz\n");
        let filtered = write_search_fixture(&root, "notes/filtered.md", "a a\n");
        let files = vec![
            literal.clone(),
            regex.clone(),
            unchanged.clone(),
            filtered.clone(),
        ];
        let allow = |_path: &Path| Ok::<(), String>(());

        let literal_result = replace_in_workspace_files(
            &root,
            &files,
            "a",
            "$1",
            true,
            false,
            false,
            "",
            u64::MAX,
            allow,
        )
        .unwrap();
        assert_eq!(literal_result.files_changed, 2);
        assert_eq!(literal_result.replacements, 4);
        assert_eq!(fs::read_to_string(&literal).unwrap(), "$1 $1 $1\n");
        assert_eq!(fs::read_to_string(&filtered).unwrap(), "$1 $1\n");
        assert_eq!(fs::read_to_string(&unchanged).unwrap(), "xyz\n");
        assert!(!literal_result
            .files
            .contains(&unchanged.to_string_lossy().into_owned()));

        let regex_result = replace_in_workspace_files(
            &root,
            &files,
            "foo(\\d+)",
            "[$1]",
            true,
            true,
            false,
            "",
            u64::MAX,
            allow,
        )
        .unwrap();
        assert_eq!(regex_result.files_changed, 1);
        assert_eq!(regex_result.replacements, 2);
        assert_eq!(fs::read_to_string(&regex).unwrap(), "[123] [456]\n");
        assert_eq!(
            regex_result.files,
            vec![regex.to_string_lossy().into_owned()]
        );

        let filtered_result = replace_in_workspace_files(
            &root,
            &files,
            "$1",
            "x",
            true,
            false,
            false,
            "literal.md",
            u64::MAX,
            allow,
        )
        .unwrap();
        assert_eq!(filtered_result.files_changed, 1);
        assert_eq!(filtered_result.replacements, 3);
        assert_eq!(fs::read_to_string(&literal).unwrap(), "x x x\n");
        assert_eq!(fs::read_to_string(&filtered).unwrap(), "$1 $1\n");

        let no_change = replace_in_workspace_files(
            &root,
            &files,
            "xyz",
            "xyz",
            true,
            false,
            false,
            "",
            u64::MAX,
            allow,
        )
        .unwrap();
        assert_eq!(no_change.files_changed, 0);
        assert!(no_change.files.is_empty());
        assert_eq!(fs::read_to_string(&unchanged).unwrap(), "xyz\n");

        let empty = replace_in_workspace_files(
            &root,
            &files,
            "   ",
            "x",
            true,
            false,
            false,
            "",
            u64::MAX,
            allow,
        )
        .unwrap();
        assert_eq!(empty.files_changed, 0);
        assert_eq!(empty.replacements, 0);
        assert!(empty.files.is_empty());

        let invalid = replace_in_workspace_files(
            &root,
            &files,
            "(",
            "x",
            true,
            true,
            false,
            "",
            u64::MAX,
            allow,
        );
        assert!(invalid.unwrap_err().starts_with("正则表达式无效："));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn parse_knowledge_entry_extracts_frontmatter_inline_tags_heading_and_links() {
        let source = "---\ntitle: 笔记\ntags: [Alpha, \"#Beta\"]\n---\n\n# 主标题 ##\n\n正文 #内联 #标签 和 #Alpha。\n引用 [[目标]]、[[目标|别名]]、[[Other#小节|别名]] 与 [[目标]]。\n\n```md\n# 代码块标题\n#不是标签 [[不在代码里]]\n```\n";
        let entry = parse_knowledge_entry("/docs/notes/fallback.md", source);
        assert_eq!(entry.title, "主标题");
        assert_eq!(entry.tags, vec!["Alpha", "Beta", "内联", "标签"]);
        assert_eq!(entry.links, vec!["目标", "Other"]);
    }

    #[test]
    fn parse_knowledge_entry_handles_tag_lists_fences_and_fallback_title() {
        let list_source =
            "+++\ntag:\n  - one\n  - \"#two\"\n+++\n~~~\n# 围栏内\n#假标签\n~~~\n正文 #real\n";
        let entry = parse_knowledge_entry("C:\\docs\\Some Note.md", list_source);
        assert_eq!(entry.title, "Some Note");
        assert_eq!(entry.tags, vec!["one", "two", "real"]);
        assert!(entry.links.is_empty());
        assert_eq!(entry.path, "C:\\docs\\Some Note.md");
    }

    #[test]
    fn parse_knowledge_entry_handles_comma_and_space_separated_tags() {
        let entry =
            parse_knowledge_entry("/docs/a.md", "---\ntags: one, two #three\n---\n# 标题\n");
        assert_eq!(entry.tags, vec!["one", "two", "three"]);
        assert_eq!(entry.title, "标题");
    }

    fn share_response_text(response: &[u8]) -> String {
        String::from_utf8_lossy(response).into_owned()
    }

    #[test]
    fn share_mime_types_cover_static_site_assets() {
        assert_eq!(
            share_mime_type(Path::new("index.HTML")),
            "text/html; charset=utf-8"
        );
        assert_eq!(
            share_mime_type(Path::new("page.htm")),
            "text/html; charset=utf-8"
        );
        assert_eq!(
            share_mime_type(Path::new("style.css")),
            "text/css; charset=utf-8"
        );
        assert_eq!(
            share_mime_type(Path::new("app.js")),
            "application/javascript; charset=utf-8"
        );
        assert_eq!(
            share_mime_type(Path::new("data.json")),
            "application/json; charset=utf-8"
        );
        assert_eq!(share_mime_type(Path::new("a.png")), "image/png");
        assert_eq!(share_mime_type(Path::new("a.jpg")), "image/jpeg");
        assert_eq!(share_mime_type(Path::new("a.JPEG")), "image/jpeg");
        assert_eq!(share_mime_type(Path::new("a.gif")), "image/gif");
        assert_eq!(share_mime_type(Path::new("a.webp")), "image/webp");
        assert_eq!(share_mime_type(Path::new("a.svg")), "image/svg+xml");
        assert_eq!(share_mime_type(Path::new("a.ico")), "image/x-icon");
        assert_eq!(
            share_mime_type(Path::new("a.txt")),
            "text/plain; charset=utf-8"
        );
        assert_eq!(share_mime_type(Path::new("a.woff2")), "font/woff2");
        assert_eq!(
            share_mime_type(Path::new("a.bin")),
            "application/octet-stream"
        );
        assert_eq!(
            share_mime_type(Path::new("no-extension")),
            "application/octet-stream"
        );
    }

    #[test]
    fn decode_url_path_handles_escapes_and_rejects_nul() {
        assert_eq!(
            decode_url_path("/notes/a%20b.html").as_deref(),
            Some("/notes/a b.html")
        );
        assert_eq!(
            decode_url_path("/%E7%AC%94%E8%AE%B0.html").as_deref(),
            Some("/笔记.html")
        );
        assert_eq!(
            decode_url_path("/%2e%2e/secret").as_deref(),
            Some("/../secret")
        );
        assert_eq!(decode_url_path("/a%2Fb").as_deref(), Some("/a/b"));
        assert_eq!(decode_url_path("/a%zzb").as_deref(), Some("/a%zzb"));
        assert_eq!(decode_url_path("/a%2").as_deref(), Some("/a%2"));
        assert_eq!(decode_url_path("/a%00b"), None);
        assert_eq!(decode_url_path("/a\0b"), None);
    }

    #[test]
    fn resolve_share_file_serves_only_inside_root() {
        let parent = temp_tree("share-resolve");
        let root = parent.join("site");
        fs::create_dir_all(root.join("notes")).unwrap();
        fs::write(root.join("index.html"), "<h1>home</h1>").unwrap();
        fs::write(root.join("notes/a.html"), "<p>a</p>").unwrap();
        fs::write(root.join("notes/index.html"), "notes index").unwrap();
        fs::write(parent.join("secret.txt"), "top secret").unwrap();

        let canonical_index = root.join("index.html").canonicalize().unwrap();
        let canonical_a = root.join("notes/a.html").canonicalize().unwrap();
        let canonical_notes_index = root.join("notes/index.html").canonicalize().unwrap();

        assert_eq!(resolve_share_file(&root, "/").unwrap(), canonical_index);
        assert_eq!(resolve_share_file(&root, "").unwrap(), canonical_index);
        assert_eq!(resolve_share_file(&root, "/?x=1").unwrap(), canonical_index);
        assert_eq!(
            resolve_share_file(&root, "/notes/a.html?v=1#top").unwrap(),
            canonical_a
        );
        assert_eq!(
            resolve_share_file(&root, "/notes").unwrap(),
            canonical_notes_index
        );
        assert_eq!(
            resolve_share_file(&root, "/notes/").unwrap(),
            canonical_notes_index
        );
        assert_eq!(resolve_share_file(&root, "/missing.html"), Err(404));
        assert_eq!(resolve_share_file(&root, "/../secret.txt"), Err(403));
        assert_eq!(resolve_share_file(&root, "/%2e%2e/secret.txt"), Err(403));
        assert_eq!(
            resolve_share_file(&root, "/notes/..%2f..%2fsecret.txt"),
            Err(403)
        );
        assert_eq!(
            resolve_share_file(&root, "/notes%5c..%5csecret.txt"),
            Err(403)
        );
        assert_eq!(resolve_share_file(&root, "/%00"), Err(403));

        let _ = fs::remove_dir_all(&parent);
    }

    #[cfg(unix)]
    #[test]
    fn resolve_share_file_blocks_symlink_outside_root() {
        use std::os::unix::fs::symlink;
        let parent = temp_tree("share-symlink");
        let root = parent.join("site");
        fs::create_dir_all(&root).unwrap();
        let secret = parent.join("secret.txt");
        fs::write(&secret, "top secret").unwrap();
        symlink(&secret, root.join("leak.html")).unwrap();
        assert_eq!(resolve_share_file(&root, "/leak.html"), Err(403));
        let _ = fs::remove_dir_all(&parent);
    }

    #[test]
    fn build_share_response_handles_methods_status_and_headers() {
        let parent = temp_tree("share-http");
        let root = parent.join("site");
        fs::create_dir_all(root.join("notes")).unwrap();
        fs::write(root.join("index.html"), "<h1>home</h1>").unwrap();
        fs::write(root.join("notes/a.html"), "<p>a</p>").unwrap();
        fs::write(root.join("app.css"), "body{}").unwrap();
        fs::write(parent.join("secret.txt"), "top secret").unwrap();

        let get_root = build_share_response(&root, b"GET / HTTP/1.1\r\nHost: localhost\r\n\r\n");
        let get_root_text = share_response_text(&get_root);
        assert!(get_root_text.starts_with("HTTP/1.1 200 OK\r\n"));
        assert!(get_root_text.contains("Content-Type: text/html; charset=utf-8\r\n"));
        assert!(get_root_text.contains("Cache-Control: no-store\r\n"));
        assert!(get_root_text.contains("Connection: close\r\n"));
        assert!(get_root_text.ends_with("\r\n\r\n<h1>home</h1>"));

        let css = share_response_text(&build_share_response(
            &root,
            b"GET /app.css HTTP/1.1\r\n\r\n",
        ));
        assert!(css.starts_with("HTTP/1.1 200 OK\r\n"));
        assert!(css.contains("Content-Type: text/css; charset=utf-8\r\n"));
        assert!(css.ends_with("\r\n\r\nbody{}"));

        let query = share_response_text(&build_share_response(
            &root,
            b"GET /notes/a.html?x=1 HTTP/1.1\r\n\r\n",
        ));
        assert!(query.ends_with("\r\n\r\n<p>a</p>"));

        let missing = share_response_text(&build_share_response(
            &root,
            b"GET /nope.html HTTP/1.1\r\n\r\n",
        ));
        assert!(missing.starts_with("HTTP/1.1 404 Not Found\r\n"));

        for target in ["/../secret.txt", "/%2e%2e/secret.txt"] {
            let request = format!("GET {target} HTTP/1.1\r\n\r\n");
            let response = build_share_response(&root, request.as_bytes());
            let text = share_response_text(&response);
            assert!(!text.starts_with("HTTP/1.1 200"));
            assert!(!text.contains("top secret"));
        }

        let head = build_share_response(&root, b"HEAD / HTTP/1.1\r\n\r\n");
        let head_text = share_response_text(&head);
        assert!(head_text.starts_with("HTTP/1.1 200 OK\r\n"));
        assert!(head_text.contains("Content-Length: 13\r\n"));
        assert!(head_text.ends_with("\r\n\r\n"));
        assert!(!head_text.contains("<h1>home</h1>"));

        let post = share_response_text(&build_share_response(&root, b"POST / HTTP/1.1\r\n\r\n"));
        assert!(post.starts_with("HTTP/1.1 405 Method Not Allowed\r\n"));

        let bad = share_response_text(&build_share_response(&root, b"\r\n\r\n"));
        assert!(bad.starts_with("HTTP/1.1 400 Bad Request\r\n"));

        let _ = fs::remove_dir_all(&parent);
    }
}
