//! 应用授权目录清单：读写目录、只读目录与精确文件授权。

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// 授权条目的持久化与内存上限，避免这份清单无限增长。
pub(crate) const GRANT_LIMIT: usize = 64;

/// 路径不存在时，向上寻找真实祖先目录的最大层数。
///
/// 不设上界的后果（S3 审查 B1，审查员用独立 rustc 探针复现）：
/// `C:\definitely\not\here\a\b\c.md` 会把 `C:\` 整棵授权，
/// `C:\Windows\Nope\deep\x.md` 会授权 `C:\Windows`。今天的调用方交来的都是
/// 操作系统给的真实路径所以触不到，但这是潜伏的越权放大器，必须设界。
pub(crate) const GRANT_ANCESTOR_LIMIT: usize = 4;

/// 授权记录：目录级（读写）或文件级（精确一个文件）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Grant {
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
pub(crate) struct Grants {
    pub(crate) dirs: Mutex<Vec<PathBuf>>,
    pub(crate) read_dirs: Mutex<Vec<PathBuf>>,
    pub(crate) files: Mutex<Vec<PathBuf>>,
    /// 跨重启保留清单的位置；拿不到数据目录时只在内存里生效
    pub(crate) store: Mutex<Option<PathBuf>>,
}

/// Windows 下 `Path::starts_with` 区分大小写：`C:\Docs` 与 `C:\docs` 判不相等。
/// 这只会**误拒**不会误放，但对用户就是「明明开过这个目录却写不进去」，
/// 而且将来若有调用方交出未经 canonicalize 的路径，问题会更隐蔽。
/// 比较一律走这个键：统一分隔符、去掉 Windows 的 `\\?\` 逐字前缀，Windows 再统一大小写。
pub(crate) fn comparable(path: &Path) -> String {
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
pub(crate) fn persisted_entry_is_link(path: &Path, canonical: &Path) -> bool {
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
pub(crate) fn home_dir() -> Option<PathBuf> {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
}

/// 不能整棵交给应用的目录：盘根（含 UNC 根）与用户主目录。
/// 编辑器需要的授权范围永远是"某个项目目录"，家目录与盘根都不是。
pub(crate) fn too_broad(canonical_dir: &Path) -> bool {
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
pub(crate) fn within_any(granted: &[PathBuf], canonical_file: &Path) -> bool {
    let Some(parent) = canonical_file.parent() else {
        return false;
    };
    let parent = comparable(parent);
    granted.iter().any(|dir| {
        let dir = comparable(dir);
        parent == dir || parent.strip_prefix(&format!("{dir}/")).is_some()
    })
}

pub(crate) fn includes_exact(list: &[PathBuf], canonical_file: &Path) -> bool {
    let key = comparable(canonical_file);
    list.iter().any(|item| comparable(item) == key)
}

/// 该目录是否已经落在某个授权目录的子树内（含自身）。
/// 用于约束「回溯授权」的落点：回溯只允许进入既有范围，不能凭空开出一片新地盘。
pub(crate) fn covered(list: &[PathBuf], dir: &Path) -> bool {
    let key = comparable(dir);
    list.iter().any(|item| {
        let grant = comparable(item);
        key == grant || key.strip_prefix(&format!("{grant}/")).is_some()
    })
}

pub(crate) fn lock_list(slot: &Mutex<Vec<PathBuf>>) -> std::sync::MutexGuard<'_, Vec<PathBuf>> {
    // 中毒的锁里数据仍然完整，用它继续判断比 panic 更合适
    slot.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// 追加一条授权并保持**插入顺序**，超出上限时淘汰最旧的。
///
/// 早先用 `HashSet::iter().take(64)` 截断（S3 审查 B2）：HashSet 迭代序不确定，
/// 可能把**刚授权**的目录淘汰掉，用户侧表现成随机的「明明选过这个目录却保存失败」。
/// 重复授权算「最近使用过」，移到末尾，不会被下一步的淘汰波及。
pub(crate) fn push_grant(slot: &Mutex<Vec<PathBuf>>, value: PathBuf) {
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
    pub(crate) fn with_store(store: Option<PathBuf>) -> Self {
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
    pub(crate) fn grant_dir(&self, dir: PathBuf) -> bool {
        let existed = lock_list(&self.dirs)
            .iter()
            .any(|item| comparable(item) == comparable(&dir));
        push_grant(&self.dirs, dir);
        self.persist();
        !existed
    }

    /// 授权一个精确文件（任何入口都会带上）
    pub(crate) fn grant_file(&self, file: &Path) {
        push_grant(&self.files, file.to_path_buf());
        self.persist();
    }

    /// 只读目录（拖放 / 命令行入口的父目录）
    pub(crate) fn grant_read_dir(&self, dir: &Path) {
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
    pub(crate) fn grant_path(&self, path: &Path) -> Option<Grant> {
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
    pub(crate) fn grant_entry_file(&self, path: &Path) -> Option<Grant> {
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
    pub(crate) fn allows_read(&self, canonical_file: &Path) -> bool {
        within_any(&lock_list(&self.dirs), canonical_file)
            || within_any(&lock_list(&self.read_dirs), canonical_file)
            || includes_exact(&lock_list(&self.files), canonical_file)
    }

    /// 写入是否被允许：只有读写目录与精确文件授权，只读目录不在此列
    pub(crate) fn allows(&self, canonical_file: &Path) -> bool {
        within_any(&lock_list(&self.dirs), canonical_file)
            || includes_exact(&lock_list(&self.files), canonical_file)
    }

    pub(crate) fn ensure_readable(&self, canonical_file: &Path) -> Result<(), String> {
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
    pub(crate) fn ensure_readable_dir(&self, canonical_dir: &Path) -> Result<(), String> {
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
    pub(crate) fn ensure_allowed(&self, canonical_file: &Path) -> Result<(), String> {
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
    pub(crate) fn ensure_allowed_dir(&self, canonical_dir: &Path) -> Result<(), String> {
        if covered(&lock_list(&self.dirs), canonical_dir) {
            return Ok(());
        }
        Err(format!(
            "未授权访问该目录，请先用打开或保存对话框选择它：{}",
            canonical_dir.display()
        ))
    }

    pub(crate) fn snapshot(&self) -> Vec<String> {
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

    pub(crate) fn persist(&self) {
        let Ok(store) = self.store.lock() else {
            return;
        };
        let Some(file) = store.as_ref() else {
            return;
        };
        let body = format!("{}\n", self.snapshot().join("\n"));
        // 原子替换：写到同目录临时文件再改名，避免崩溃/断电留下半截清单
        if let Err(error) = crate::atomic_file::atomic_write(file, body.as_bytes()) {
            eprintln!("保存授权清单失败（{}）: {error}", file.display());
        }
    }
}

/// 从文件路径往上找第一个真实存在的目录，最多上溯 `limit` 层。
/// 越界返回 None（调用方给出可读错误），不再无条件爬到盘根。
pub(crate) fn existing_ancestor_dir(path: &Path, limit: usize) -> Option<PathBuf> {
    let mut cursor = path.parent()?;
    for _ in 0..limit {
        if cursor.is_dir() {
            return Some(cursor.to_path_buf());
        }
        cursor = cursor.parent()?;
    }
    None
}
