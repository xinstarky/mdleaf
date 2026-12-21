pub(crate) const MAX_TEXT_BYTES: u64 = 32 * 1024 * 1024;
pub(crate) const MAX_BINARY_BYTES: u64 = 20 * 1024 * 1024;

pub(crate) const TEXT_EXTENSIONS: [&str; 5] = ["md", "markdown", "mdx", "txt", "html"];
pub(crate) const BINARY_EXTENSIONS: [&str; 8] =
    ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "avif"];
pub(crate) const MARKDOWN_EXTENSIONS: [&str; 4] = ["md", "markdown", "mdx", "txt"];
pub(crate) const HTML_EXTENSIONS: [&str; 2] = ["html", "htm"];
pub(crate) const DOCUMENT_EXTENSIONS: [&str; 2] = ["docx", "epub"];
pub(crate) const PDF_EXTENSIONS: [&str; 1] = ["pdf"];

/// 工作区文件树的遍历限制：目录递归层数与收集到的文件数上限。
pub(crate) const WORKSPACE_MAX_DEPTH: usize = 8;
pub(crate) const WORKSPACE_MAX_FILES: usize = 2000;

/// 工作区全文搜索的上限：总匹配条数、单文件跳过阈值与预览片段最大字符数。
pub(crate) const WORKSPACE_SEARCH_MAX_MATCHES: usize = 500;
pub(crate) const WORKSPACE_SEARCH_MAX_BYTES: u64 = 2 * 1024 * 1024;
pub(crate) const WORKSPACE_PREVIEW_MAX_CHARS: usize = 240;
