use crate::constants::*;
use crate::file_io::*;
use crate::grants::*;
use crate::knowledge::*;
use crate::path_security::*;
use crate::pdf::*;
use crate::platform::*;
use crate::replace_recovery::*;
use crate::share::*;
use crate::shell::*;
use crate::temp::*;
use crate::window_state::*;
use crate::workspace_fs::*;
use crate::workspace_search::*;
use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;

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
        create_workspace_dir_impl(&root_text, &reserved_dir.to_string_lossy(), &grants).is_err()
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
    assert_eq!(save_filter("pdf").unwrap(), ("PDF", &["pdf"][..]));
    assert!(save_filter("unknown").is_err());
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
fn profile_migration_skips_authorization_state_files() {
    assert!(is_excluded_from_profile_migration("authorized-folders.txt"));
    assert!(!is_excluded_from_profile_migration("Local State"));
    assert!(!is_excluded_from_profile_migration("Preferences"));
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

#[test]
fn smoke_mode_parses_normal_and_forwarding_requests() {
    let normal = smoke_mode_from_args(vec![OsString::from("--smoke-test")]);
    assert!(normal.active);
    assert!(normal.forward_marker.is_none());

    let forwarding = smoke_mode_from_args(vec![
        OsString::from("--smoke-forward"),
        OsString::from("C:\\temp\\forwarded.txt"),
    ]);
    assert!(forwarding.active);
    assert_eq!(
        forwarding.forward_marker,
        Some(PathBuf::from("C:\\temp\\forwarded.txt"))
    );

    let regular = smoke_mode_from_args(vec![OsString::from("note.md")]);
    assert!(!regular.active);
    assert!(regular.forward_marker.is_none());

    let filesystem = smoke_mode_from_args(vec![
        OsString::from("--smoke-fs"),
        OsString::from("locked"),
        OsString::from("C:\\temp\\result.txt"),
        OsString::from("C:\\temp\\first.md"),
        OsString::from("C:\\temp\\second.md"),
    ]);
    assert!(filesystem.active);
    let spec = filesystem.filesystem.unwrap();
    assert_eq!(spec.case, "locked");
    assert_eq!(spec.marker, PathBuf::from("C:\\temp\\result.txt"));
    assert_eq!(spec.first, PathBuf::from("C:\\temp\\first.md"));
    assert_eq!(spec.second, PathBuf::from("C:\\temp\\second.md"));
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
    // `\\?\` 逐字前缀（canonicalize 的产物）与手工拼出的同一路径必须等价（仅 Windows 路径语义）
    #[cfg(windows)]
    {
        let plain = Path::new("C:\\Users\\u\\project");
        let verbatim = Path::new("\\\\?\\C:\\Users\\u\\project");
        assert_eq!(comparable(plain), comparable(verbatim));
        let list = granted(&[verbatim]);
        assert!(within_any(&list, Path::new("C:\\Users\\u\\project\\a.md")));
    }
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
    assert!(
        relative.contains(&"level1/level2/level3/level4/level5/level6/level7/file7.md".to_string())
    );
    assert!(!relative.iter().any(|path| path.contains("file8.md")));

    let limited = collect_workspace_files_with_limits(&canonical, WORKSPACE_MAX_DEPTH, 3);
    assert_eq!(limited.len(), 3, "超出文件上限即停止");
    assert_eq!(WORKSPACE_MAX_FILES, 2000);

    let _ = fs::remove_dir_all(&root);
}

#[test]
fn workspace_tree_scan_reports_incomplete_results() {
    let root = temp_tree("workspace-scan-report");
    fs::create_dir_all(root.join("nested")).unwrap();
    fs::write(root.join("a.md"), "x").unwrap();
    fs::write(root.join("b.md"), "x").unwrap();
    fs::write(root.join("c.md"), "x").unwrap();
    fs::write(root.join("nested").join("deep.md"), "x").unwrap();
    let canonical = root.canonicalize().unwrap();

    let files_limited = scan_workspace_tree_with_limits(&canonical, 8, 2);
    assert_eq!(files_limited.files.len(), 2);
    assert!(files_limited.scan.file_limit_reached);
    assert!(files_limited.scan.truncated);

    let depth_limited = scan_workspace_tree_with_limits(&canonical, 0, 100);
    assert!(depth_limited.scan.depth_limit_reached);
    assert!(depth_limited.scan.truncated);
    assert!(depth_limited
        .dirs
        .iter()
        .any(|path| path.ends_with("nested")));

    let complete = scan_workspace_tree_with_limits(&canonical, 8, 100);
    assert!(!complete.scan.truncated);
    assert_eq!(complete.files.len(), 4);

    let _ = fs::remove_dir_all(&root);
}

#[test]
fn exhaustive_workspace_scan_ignores_display_limits() {
    let root = temp_tree("workspace-exhaustive");
    for index in 0..WORKSPACE_MAX_FILES + 3 {
        fs::write(root.join(format!("{index:05}.md")), "x").unwrap();
    }
    fs::create_dir_all(root.join(".hidden")).unwrap();
    fs::create_dir_all(root.join("node_modules")).unwrap();
    fs::write(root.join(".hidden").join("hidden.md"), "x").unwrap();
    fs::write(root.join("node_modules").join("dep.md"), "x").unwrap();
    let canonical = root.canonicalize().unwrap();

    let scanned = collect_workspace_files_exhaustive(&canonical);
    assert_eq!(scanned.files.len(), WORKSPACE_MAX_FILES + 3);
    assert!(!scanned.scan.truncated);
    assert_eq!(scanned.scan.skipped_hidden, 1);
    assert_eq!(scanned.scan.skipped_ignored_dirs, 1);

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
        search_workspace_files(&root, &files, "foo", true, false, false, "", 2, u64::MAX).unwrap();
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
    assert!(
        search_workspace_files(&root, &files, "   ", true, false, false, "", 100, u64::MAX)
            .unwrap()
            .is_empty()
    );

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
        search_workspace_files(&root, &files, "cat", true, false, true, "", 100, u64::MAX).unwrap();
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

    let invalid = search_workspace_files(&root, &files, "(", true, true, false, "", 100, u64::MAX);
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
fn replace_reports_skipped_and_failed_files() {
    let root = temp_tree("workspace-replace-report");
    let writable = write_search_fixture(&root, "writable.md", "x\n");
    let denied = write_search_fixture(&root, "denied.md", "x\n");
    let large = write_search_fixture(&root, "large.md", "xx\n");
    let files = vec![writable.clone(), denied.clone(), large];
    let mut ensure_write = |path: &Path| {
        if path == denied {
            Err("拒绝写入".to_string())
        } else {
            Ok(())
        }
    };

    let result = replace_in_workspace_files(
        &root,
        &files,
        "x",
        "y",
        true,
        false,
        false,
        "",
        2,
        &mut ensure_write,
    )
    .unwrap();
    assert_eq!(result.scanned_files, 2);
    assert_eq!(result.files_changed, 1);
    assert_eq!(result.failed_files, vec![denied.to_string_lossy()]);
    assert_eq!(result.skipped_large_files, 1);
    assert_eq!(fs::read_to_string(&writable).unwrap(), "y\n");
    assert_eq!(fs::read_to_string(&denied).unwrap(), "x\n");

    let skipped =
        replace_in_workspace_files(&root, &files, "x", "z", true, false, false, "", 1, |_| {
            Ok(())
        })
        .unwrap();
    assert!(skipped.skipped_large_files >= 1);

    let _ = fs::remove_dir_all(&root);
}

#[test]
fn cancellable_replace_restores_all_written_files() {
    let root = temp_tree("workspace-replace-cancel");
    let first = write_search_fixture(&root, "first.md", "x\n");
    let second = write_search_fixture(&root, "second.md", "x\n");
    let files = vec![first.clone(), second.clone()];
    let cancel = Arc::new(AtomicBool::new(false));
    let progress_cancel = Arc::clone(&cancel);

    let transaction = replace_workspace_transaction(
        &root,
        &files,
        "x",
        "y",
        true,
        false,
        false,
        "",
        u64::MAX,
        |_| Ok(()),
        || cancel.load(Ordering::Acquire),
        |progress| {
            if progress.phase == "replacing" && progress.processed >= 1 {
                progress_cancel.store(true, Ordering::Release);
            }
        },
    )
    .unwrap();

    assert_eq!(transaction.state, "cancelled");
    assert_eq!(transaction.result.files_changed, 0);
    assert!(transaction.rollback_failures.is_empty());
    assert_eq!(fs::read_to_string(&first).unwrap(), "x\n");
    assert_eq!(fs::read_to_string(&second).unwrap(), "x\n");
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn failed_replace_rolls_back_earlier_files_and_reports_rollback_failures() {
    let root = temp_tree("workspace-replace-rollback");
    let first = write_search_fixture(&root, "first.md", "x\n");
    let second = write_search_fixture(&root, "second.md", "x\n");
    let files = vec![first.clone(), second.clone()];
    let mut fail_second_write = true;
    let mut write_paths: Vec<PathBuf> = Vec::new();
    let transaction = replace_workspace_transaction(
        &root,
        &files,
        "x",
        "y",
        true,
        false,
        false,
        "",
        u64::MAX,
        |path| {
            write_paths.push(path.to_path_buf());
            if fail_second_write && path == second {
                fail_second_write = false;
                Err("模拟第二文件写入失败".to_string())
            } else {
                Ok(())
            }
        },
        || false,
        |_| {},
    )
    .unwrap();
    assert_eq!(transaction.state, "rolled-back");
    assert_eq!(
        write_paths
            .iter()
            .filter(|path| path.as_path() == second.as_path())
            .count(),
        1,
        "原子写失败的当前目标不应再被回滚写入"
    );
    assert!(transaction.error.is_some());
    assert!(transaction.rollback_failures.is_empty());
    assert_eq!(fs::read_to_string(&first).unwrap(), "x\n");
    assert_eq!(fs::read_to_string(&second).unwrap(), "x\n");

    let mut fail_second_write = true;
    let mut fail_first_restore = false;
    let failed_restore = replace_workspace_transaction(
        &root,
        &files,
        "x",
        "z",
        true,
        false,
        false,
        "",
        u64::MAX,
        |path| {
            if fail_second_write && path == second {
                fail_second_write = false;
                fail_first_restore = true;
                Err("模拟第二文件写入失败".to_string())
            } else if fail_first_restore && path == first {
                fail_first_restore = false;
                Err("模拟回滚失败".to_string())
            } else {
                Ok(())
            }
        },
        || false,
        |_| {},
    )
    .unwrap();
    assert_eq!(failed_restore.state, "failed");
    assert_eq!(failed_restore.rollback_failures.len(), 1);
    assert_eq!(fs::read_to_string(&first).unwrap(), "z\n");
    assert_eq!(fs::read_to_string(&second).unwrap(), "x\n");
    for failure in failed_restore.rollback_failures {
        if let (Some(start), Some(end)) = (failure.find('（'), failure.rfind('）')) {
            let marked = &failure[start..end];
            if let Some(path) = marked.split("备份保留于 ").nth(1) {
                let _ = fs::remove_file(path.split('：').next().unwrap_or(path));
            }
        }
    }
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn crashed_replace_is_recovered_from_private_journal_on_next_start() {
    let root = temp_tree("workspace-replace-recovery");
    let recovery_root = temp_tree("workspace-replace-recovery-journal");
    let first = write_search_fixture(&root, "first.md", "x\n");
    let second = write_search_fixture(&root, "second.md", "x\n");
    let files = vec![first.clone(), second.clone()];
    let crash = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        replace_workspace_transaction_with_recovery(
            &root,
            &files,
            "x",
            "y",
            true,
            false,
            false,
            "",
            u64::MAX,
            &recovery_root,
            "crashed-task",
            |_| Ok(()),
            || false,
            |progress| {
                if progress.phase == "replacing" && progress.processed >= 1 {
                    panic!("模拟应用在第一个文件写入后崩溃");
                }
            },
        )
    }));
    assert!(crash.is_err());
    assert_eq!(fs::read_to_string(&first).unwrap(), "y\n");
    assert_eq!(fs::read_to_string(&second).unwrap(), "x\n");

    let pending = list_replace_recoveries(&recovery_root).unwrap();
    assert_eq!(pending.len(), 1);
    assert_eq!(pending[0].task_id, "crashed-task");
    assert_eq!(pending[0].files, 1);
    assert!(pending[0].problem.is_none());

    let recovered = recover_replace_recovery(&recovery_root, "crashed-task", |_| Ok(())).unwrap();
    assert_eq!(recovered.restored_files, 1);
    assert_eq!(fs::read_to_string(&first).unwrap(), "x\n");
    assert_eq!(fs::read_to_string(&second).unwrap(), "x\n");
    assert!(list_replace_recoveries(&recovery_root).unwrap().is_empty());

    let _ = fs::remove_dir_all(&root);
    let _ = fs::remove_dir_all(&recovery_root);
}

#[test]
fn completed_replace_journal_is_cleaned_without_rolling_back_files() {
    let root = temp_tree("workspace-replace-completed");
    let recovery_root = temp_tree("workspace-replace-completed-journal");
    let original = write_search_fixture(&root, "done.md", "before\n");
    let mut task = ReplaceRecoveryTask::create(&recovery_root, "completed-task").unwrap();
    task.record_backup(&original, "before\n").unwrap();
    fs::write(&original, "after\n").unwrap();
    task.mark_completed().unwrap();
    drop(task);

    assert!(list_replace_recoveries(&recovery_root).unwrap().is_empty());
    assert_eq!(fs::read_to_string(&original).unwrap(), "after\n");
    assert!(!recovery_root.join("completed-task").exists());

    let _ = fs::remove_dir_all(&root);
    let _ = fs::remove_dir_all(&recovery_root);
}

#[test]
fn failed_or_unauthorized_recovery_keeps_backups_until_explicit_discard() {
    let root = temp_tree("workspace-replace-recovery-deny");
    let recovery_root = temp_tree("workspace-replace-recovery-deny-journal");
    let original = write_search_fixture(&root, "denied.md", "before\n");
    let mut task = ReplaceRecoveryTask::create(&recovery_root, "denied-task").unwrap();
    task.record_backup(&original, "before\n").unwrap();
    fs::write(&original, "after\n").unwrap();
    drop(task);

    let error = recover_replace_recovery(&recovery_root, "denied-task", |_| {
        Err("模拟授权被撤销".to_string())
    })
    .unwrap_err();
    assert!(error.contains("模拟授权被撤销"));
    assert_eq!(list_replace_recoveries(&recovery_root).unwrap().len(), 1);
    assert_eq!(fs::read_to_string(&original).unwrap(), "after\n");

    assert!(discard_replace_recovery(&recovery_root, "denied-task").unwrap());
    assert!(list_replace_recoveries(&recovery_root).unwrap().is_empty());
    assert_eq!(fs::read_to_string(&original).unwrap(), "after\n");
    assert!(discard_replace_recovery(&recovery_root, "../escape").is_err());

    let _ = fs::remove_dir_all(&root);
    let _ = fs::remove_dir_all(&recovery_root);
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
    let entry = parse_knowledge_entry("/docs/a.md", "---\ntags: one, two #three\n---\n# 标题\n");
    assert_eq!(entry.tags, vec!["one", "two", "three"]);
    assert_eq!(entry.title, "标题");
}

#[test]
fn knowledge_parser_matches_shared_frontend_corpus() {
    let fixture: serde_json::Value = serde_json::from_str(include_str!(
        "../../../../packages/core/test/fixtures/knowledge-conformance.json"
    ))
    .unwrap();
    assert_eq!(
        fixture["contractVersion"].as_u64().unwrap() as u32,
        KNOWLEDGE_CONTRACT_VERSION
    );
    for case in fixture["cases"].as_array().unwrap() {
        let name = case["name"].as_str().unwrap();
        let entry = parse_knowledge_entry(
            case["path"].as_str().unwrap(),
            case["markdown"].as_str().unwrap(),
        );
        let expected_tags: Vec<String> = case["tags"]
            .as_array()
            .unwrap()
            .iter()
            .map(|value| value.as_str().unwrap().to_string())
            .collect();
        let expected_links: Vec<String> = case["links"]
            .as_array()
            .unwrap()
            .iter()
            .map(|value| value.as_str().unwrap().to_string())
            .collect();
        assert_eq!(
            entry.title,
            case["title"].as_str().unwrap(),
            "title mismatch: {name}"
        );
        assert_eq!(entry.tags, expected_tags, "tags mismatch: {name}");
        assert_eq!(entry.links, expected_links, "links mismatch: {name}");
    }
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
    assert!(get_root_text.contains("X-Content-Type-Options: nosniff\r\n"));
    assert!(get_root_text.contains("Content-Security-Policy: default-src 'none';"));

    let _ = fs::remove_dir_all(&parent);
}

#[test]
fn authenticated_share_requires_the_exact_session_token() {
    let parent = temp_tree("share-auth");
    let root = parent.join("site");
    fs::create_dir_all(root.join("notes")).unwrap();
    fs::write(root.join("index.html"), "<h1>private share</h1>").unwrap();
    fs::write(root.join("notes/a.html"), "<p>nested</p>").unwrap();
    let token = generate_share_access_token().unwrap();

    let root_request = format!("GET /{token}/ HTTP/1.1\r\nHost: localhost\r\n\r\n");
    let root_response = share_response_text(&build_authenticated_share_response(
        &root,
        &token,
        root_request.as_bytes(),
    ));
    assert!(root_response.starts_with("HTTP/1.1 200 OK\r\n"));
    assert!(root_response.ends_with("\r\n\r\n<h1>private share</h1>"));

    let asset_request = format!("GET /{token}/notes/a.html?v=1 HTTP/1.1\r\n\r\n");
    let asset_response = share_response_text(&build_authenticated_share_response(
        &root,
        &token,
        asset_request.as_bytes(),
    ));
    assert!(asset_response.ends_with("\r\n\r\n<p>nested</p>"));

    for request in [
        "GET / HTTP/1.1\r\n\r\n".to_string(),
        "GET /wrong-token/ HTTP/1.1\r\n\r\n".to_string(),
        format!("GET /{token}x/ HTTP/1.1\r\n\r\n"),
    ] {
        let response = share_response_text(&build_authenticated_share_response(
            &root,
            &token,
            request.as_bytes(),
        ));
        assert!(response.starts_with("HTTP/1.1 401 Unauthorized\r\n"));
        assert!(!response.contains("private share"));
    }
    let redirect_request = format!("GET /{token} HTTP/1.1\r\n\r\n");
    let redirect = share_response_text(&build_authenticated_share_response(
        &root,
        &token,
        redirect_request.as_bytes(),
    ));
    assert!(redirect.starts_with("HTTP/1.1 308 Permanent Redirect\r\n"));
    assert!(redirect.contains(&format!("Location: /{token}/\r\n")));

    let _ = fs::remove_dir_all(&parent);
}

#[test]
fn share_tokens_are_random_and_connection_slots_are_bounded() {
    let first = generate_share_access_token().unwrap();
    let second = generate_share_access_token().unwrap();
    assert_eq!(first.len(), 43);
    assert_ne!(first, second);
    assert!(first
        .chars()
        .all(|ch| ch.is_ascii_alphanumeric() || ch == '-' || ch == '_'));

    let active = Arc::new(AtomicUsize::new(0));
    let permits: Vec<ShareConnectionPermit> = (0..SHARE_MAX_CONNECTIONS)
        .map(|_| acquire_share_connection(&active).expect("应允许达到连接上限"))
        .collect();
    assert!(acquire_share_connection(&active).is_none());
    drop(permits);
    assert!(acquire_share_connection(&active).is_some());
}

#[test]
fn app_navigation_allows_only_own_origin() {
    assert!(is_allowed_app_navigation(
        &tauri::Url::parse("http://tauri.localhost/index.html").unwrap()
    ));
    assert!(is_allowed_app_navigation(
        &tauri::Url::parse("tauri://localhost/index.html").unwrap()
    ));
    assert!(is_allowed_app_navigation(
        &tauri::Url::parse("http://tauri.localhost/index.html#section").unwrap()
    ));
    assert!(!is_allowed_app_navigation(
        &tauri::Url::parse("https://evil.example/").unwrap()
    ));
    assert!(!is_allowed_app_navigation(
        &tauri::Url::parse("http://tauri.localhost.evil.example/").unwrap()
    ));
    assert!(!is_allowed_app_navigation(
        &tauri::Url::parse("file:///C:/Windows/win.ini").unwrap()
    ));
    assert!(!is_allowed_app_navigation(
        &tauri::Url::parse("javascript:alert(1)").unwrap()
    ));
    assert!(!is_allowed_app_navigation(
        &tauri::Url::parse("about:blank").unwrap()
    ));
}

#[test]
fn unique_temp_names_are_distinct_and_private() {
    let first = unique_temp_name("mdleaf-test", ".tmp");
    let second = unique_temp_name("mdleaf-test", ".tmp");
    assert_ne!(first, second);
    assert_eq!(first.parent(), Some(std::env::temp_dir().as_path()));
    let name = first.file_name().unwrap().to_string_lossy();
    assert!(name.starts_with("mdleaf-test-"));
    assert!(name.ends_with(".tmp"));

    let (path, file) = create_unique_temp_file("mdleaf-test", ".tmp").unwrap();
    assert!(path.is_file());
    assert!(file.metadata().is_ok());
    let _ = fs::remove_file(&path);
}

#[test]
fn file_filter_matches_supports_wildcards_and_path_mode() {
    let root = Path::new("/workspace");
    let nested = root.join("docs").join("note.md");
    let top = root.join("readme.md");

    assert!(file_filter_matches(root, &nested, "", true));
    assert!(file_filter_matches(root, &nested, "note", true));
    assert!(!file_filter_matches(root, &nested, "NOTE", true));
    assert!(file_filter_matches(root, &nested, "NOTE", false));
    assert!(file_filter_matches(root, &nested, "docs/*.md", true));
    assert!(file_filter_matches(root, &nested, "docs/note.?d", true));
    assert!(!file_filter_matches(root, &nested, "docs/readme.md", true));
    assert!(file_filter_matches(root, &top, "readme", true));
    assert!(!file_filter_matches(root, &top, "docs/note", true));
}

#[test]
fn save_filter_maps_known_kinds_and_rejects_unknown() {
    let (label, extensions) = save_filter("markdown").unwrap();
    assert_eq!(label, "Markdown");
    assert_eq!(extensions, MARKDOWN_EXTENSIONS.as_slice());
    let (label, extensions) = save_filter("html").unwrap();
    assert_eq!(label, "HTML");
    assert_eq!(extensions, HTML_EXTENSIONS.as_slice());
    assert!(save_filter("exe").is_err());
}

#[test]
fn workspace_target_path_rejects_empty_and_parent_components() {
    let root = Path::new("/workspace");
    assert!(workspace_target_path(root, "  ").is_err());
    assert!(workspace_target_path(root, "../outside.md").is_err());
    assert!(workspace_target_path(root, "notes/../../outside.md").is_err());
    let target = workspace_target_path(root, "notes/a.md").unwrap();
    assert_eq!(target, root.join("notes").join("a.md"));
    let absolute = workspace_target_path(root, "/workspace/notes/b.md").unwrap();
    assert_eq!(absolute, PathBuf::from("/workspace/notes/b.md"));
}

#[test]
fn path_ancestor_checks_handle_equal_and_sibling_paths() {
    let parent = Path::new("/workspace/notes");
    assert!(is_inside_path(parent, parent));
    assert!(is_inside_path(
        parent,
        Path::new("/workspace/notes/deep/a.md")
    ));
    assert!(!is_inside_path(parent, Path::new("/workspace/notes2/a.md")));
    assert!(is_within_root(parent, Path::new("/workspace/notes")));
    assert!(!is_within_root(parent, Path::new("/workspace/notes2")));
}

#[test]
fn resolve_workspace_target_keeps_missing_tail_under_root() {
    let root = temp_tree("resolve-target");
    let missing = root.join("new-dir").join("new-file.md");
    let resolved = resolve_workspace_target(&root, &missing).unwrap();
    let canonical_root = root.canonicalize().unwrap();
    assert_eq!(resolved, canonical_root.join("new-dir").join("new-file.md"));
    assert!(!root.join("new-dir").exists());
    let _ = fs::remove_dir_all(&root);
}
