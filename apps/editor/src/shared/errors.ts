import { uiLanguage } from './i18n.js';

/**
 * 桌面壳（Rust）返回的错误文案目前以中文为准，这里在英文界面下把常见错误
 * 映射为英文。带路径/系统错误的部分保留原样，路径与底层 OS 文案不翻译。
 * 新增 Rust 错误文案时，请同步在这里补一条规则。
 */
const NATIVE_ERROR_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/^(.+): 不支持网络或设备路径$/u, '$1: Network and device paths are not supported'],
  [/^(.+): 不是文件夹$/u, '$1: Not a folder'],
  [/^(.+): 不是文件$/u, '$1: Not a file'],
  [/^(.+): 路径不能包含 \.\.$/u, '$1: Path cannot contain ..'],
  [/^(.+): 父路径不是文件夹$/u, '$1: Parent path is not a folder'],
  [/^(.+): 找不到已存在的父目录$/u, '$1: Could not find an existing parent folder'],
  [/^(.+): 路径不在工作区内$/u, '$1: Path is outside the workspace'],
  [/^(.+): 无法解析父目录$/u, '$1: Could not resolve the parent folder'],
  [/^(.+): 没有名称$/u, '$1: Missing name'],
  [/^(.+): 没有文件名$/u, '$1: Missing file name'],
  [/^(.+): 无效的符号链接（(.*)）$/u, '$1: Invalid symbolic link ($2)'],
  [/^(.+): 符号链接目标不是文件$/u, '$1: Symbolic link target is not a file'],
  [/^(.+): 指向不存在目标的符号链接$/u, '$1: Symbolic link points to a missing target'],
  [/^(.+): 名称无效$/u, '$1: Invalid name'],
  [/^(.+): 不能重命名符号链接$/u, '$1: Cannot rename a symbolic link'],
  [/^(.+): 不能删除符号链接$/u, '$1: Cannot delete a symbolic link'],
  [/^(.+): 不支持删除该类型$/u, '$1: This file type cannot be deleted'],
  [/^(.+): 文件过大（上限 (\d+) MB）$/u, '$1: File too large (limit $2 MB)'],
  [
    /^(.+): 只允许分享由应用创建的临时导出目录$/u,
    '$1: Only temporary export folders created by the app can be shared',
  ],
  [
    /^未授权访问该目录，请先用打开对话框选择它：(.+)$/u,
    'This folder is not authorized. Open it with the Open dialog first: $1',
  ],
  [
    /^未授权访问该目录，请先用打开文件夹对话框选择它：(.+)$/u,
    'This folder is not authorized. Choose it with the Open Folder dialog first: $1',
  ],
  [
    /^未授权访问该目录，请先用打开或保存对话框选择它：(.+)$/u,
    'This folder is not authorized. Choose it with the Open or Save dialog first: $1',
  ],
  [/^未知的保存类型: (.+)$/u, 'Unknown save type: $1'],
  [/^不允许的文件类型: (.+)$/u, 'File type not allowed: $1'],
  [/^\(无扩展名\)$/u, '(no extension)'],
  [/^正则表达式无效：(.+)$/u, 'Invalid regular expression: $1'],
  [/^网络请求地址格式无效$/u, 'Invalid network request URL'],
  [/^网络请求地址仅支持 HTTPS 或本机 HTTP$/u, 'Network requests allow only HTTPS or loopback HTTP'],
  [/^网络请求主机无效$/u, 'Invalid network request host'],
  [/^网络请求端口无效$/u, 'Invalid network request port'],
  [
    /^桌面端 HTTP 请求仅允许 localhost 或 127\.0\.0\.1$/u,
    'Desktop HTTP requests allow only localhost or 127.0.0.1',
  ],
  [/^网络请求路径无效$/u, 'Invalid network request path'],
  [/^不允许设置请求头：(.+)$/u, 'Request header is not allowed: $1'],
  [/^请求头内容无效：(.+)$/u, 'Invalid request header value: $1'],
  [/^无法生成网络任务编号：(.+)$/u, 'Could not generate a network job ID: $1'],
  [/^API Key 不能为空$/u, 'The API key cannot be empty'],
  [/^API Key 内容无效$/u, 'The API key is invalid'],
  [/^当前来源没有已保存的 API Key$/u, 'No API key is saved for this origin'],
  [
    /^已保存的 API Key 不属于当前服务来源$/u,
    'The saved API key belongs to a different service origin',
  ],
  [/^已保存的 API Key 为空$/u, 'The saved API key is empty'],
  [/^桌面网络代理仅支持 GET 与 POST$/u, 'The desktop network proxy supports only GET and POST'],
  [/^AI \/ 翻译请求内容过大$/u, 'The AI / translation request body is too large'],
  [/^AI \/ 翻译响应内容过大$/u, 'The AI / translation response is too large'],
  [/^无法初始化桌面网络会话$/u, 'Could not initialize the desktop network session'],
  [/^无法连接 AI \/ 翻译服务$/u, 'Could not connect to the AI / translation service'],
  [/^无法创建 AI \/ 翻译请求$/u, 'Could not create the AI / translation request'],
  [/^无法设置网络重定向策略$/u, 'Could not configure the network redirect policy'],
  [/^无法发送 AI \/ 翻译请求$/u, 'Could not send the AI / translation request'],
  [/^无法接收 AI \/ 翻译响应$/u, 'Could not receive the AI / translation response'],
  [/^无法读取 AI \/ 翻译响应状态$/u, 'Could not read the AI / translation response status'],
  [/^读取 AI \/ 翻译响应中断$/u, 'Reading the AI / translation response was interrupted'],
  [/^桌面网络任务不存在或已释放$/u, 'The desktop network job does not exist or has been released'],
  [
    /^当前系统暂不支持桌面网络代理$/u,
    'The desktop network proxy is not supported on this platform',
  ],
  [/^已有批量替换任务正在运行$/u, 'A workspace replacement job is already running'],
  [/^没有批量替换任务$/u, 'There is no workspace replacement job'],
  [/^批量替换任务不存在或已过期$/u, 'The workspace replacement job does not exist or has expired'],
  [/^无法生成替换任务编号：(.+)$/u, 'Could not generate a replacement job ID: $1'],
  [/^无法创建替换回滚备份：(.+)$/u, 'Could not create a rollback backup: $1'],
  [/^取消时部分文件恢复失败$/u, 'Some files could not be restored while cancelling'],
  [/^无法生成分享访问令牌：(.+)$/u, 'Could not generate a share access token: $1'],
  [/^该位置已存在同名文件夹：(.+)$/u, 'A folder with the same name already exists here: $1'],
  [/^无头浏览器生成 PDF 失败: (.+)$/u, 'Headless browser failed to generate PDF: $1'],
  [/^保存 PDF 失败：(.+)$/u, 'Failed to save PDF: $1'],
  [/^未选择打印机$/u, 'No printer selected'],
  [/^找不到所选打印机$/u, 'Selected printer not found'],
  [
    /^打印机未能完成打印，请检查打印机状态后重试$/u,
    'The printer could not finish printing. Check the printer status and try again.',
  ],
  [/^无法列出打印机：(.+)$/u, 'Could not list printers: $1'],
  [/^打印失败：(.+)$/u, 'Print failed: $1'],
  [/^打印失败$/u, 'Print failed'],
  [/^生成 PDF 失败：(.+)$/u, 'Failed to generate PDF: $1'],
  [/^生成 PDF 失败$/u, 'Failed to generate PDF'],
  [/^打印超时或已取消$/u, 'Printing timed out or was cancelled'],
  [/^生成 PDF 超时或已取消$/u, 'PDF generation timed out or was cancelled'],
  [/^当前平台不支持直接打印$/u, 'Direct printing is not supported on this platform'],
  [/^当前平台不支持直接导出 PDF$/u, 'Direct PDF export is not supported on this platform'],
  [
    /^当前 WebView2 运行时不支持直接打印$/u,
    'Direct printing is not supported by this WebView2 runtime',
  ],
  [
    /^当前 WebView2 运行时不支持选择打印机$/u,
    'Selecting a printer is not supported by this WebView2 runtime',
  ],
  [
    /^当前 WebView2 运行时不支持直接生成 PDF$/u,
    'Direct PDF generation is not supported by this WebView2 runtime',
  ],
  [/^无法打开链接: (.+)$/u, 'Could not open link: $1'],
  [/^写入注册表失败: (.+)$/u, 'Could not write registry: $1'],
  [/^路径为空$/u, 'Path is empty'],
  [/^名称不能为空或为 \. \/ \.\.$/u, 'Name cannot be empty, . or ..'],
  [/^名称不能以空格或 \. 结尾$/u, 'Name cannot end with a space or .'],
  [/^名称包含非法字符$/u, 'Name contains invalid characters'],
  [/^名称使用了系统保留名称$/u, 'Name uses a reserved system name'],
  [/^请输入工作区名称$/u, 'Enter a workspace name'],
  [/^工作区名称无效$/u, 'Invalid workspace name'],
  [/^工作区名称不能以空格或 \. 结尾$/u, 'Workspace name cannot end with a space or .'],
  [/^工作区名称包含非法字符$/u, 'Workspace name contains invalid characters'],
  [/^工作区名称使用了系统保留名称$/u, 'Workspace name uses a reserved system name'],
  [
    /^不能选择磁盘根目录或用户主目录作为工作区$/u,
    'Cannot use a drive root or home folder as a workspace',
  ],
  [/^文本超过 32 MB 上限$/u, 'Text exceeds the 32 MB limit'],
  [/^图片超过 20 MB 上限$/u, 'Image exceeds the 20 MB limit'],
  [/^导出文件超过 100 MB 上限$/u, 'Export file exceeds the 100 MB limit'],
  [/^文件已存在$/u, 'File already exists'],
  [/^文件夹已存在$/u, 'Folder already exists'],
  [/^目标已存在$/u, 'Target already exists'],
  [/^目标文件已存在$/u, 'Target file already exists'],
  [/^不能把文件夹移动到自身内部$/u, 'Cannot move a folder into itself'],
  [/^不能删除工作区根目录$/u, 'Cannot delete the workspace root'],
  [
    /^未找到可用的 Edge 或 Chrome 浏览器，无法生成 PDF$/u,
    'No usable Edge or Chrome browser found; cannot generate PDF',
  ],
  [/^无头浏览器生成 PDF 失败$/u, 'Headless browser failed to generate PDF'],
  [/^链接为空$/u, 'Link is empty'],
  [/^链接包含空白或控制字符$/u, 'Link contains whitespace or control characters'],
  [/^只允许打开 http\(s\) \/ mailto 链接$/u, 'Only http(s) / mailto links can be opened'],
  [/^无法创建临时文件$/u, 'Could not create a temporary file'],
  [/^无法创建分享临时目录$/u, 'Could not create a temporary share folder'],
  [/^分享临时目录路径异常$/u, 'Unexpected share temporary folder path'],
];

function translateNativeError(message: string): string {
  for (const [pattern, replacement] of NATIVE_ERROR_RULES) {
    if (pattern.test(message)) return message.replace(pattern, replacement);
  }
  return message;
}

/** 是否为 AbortController / fetch 取消产生的 AbortError。 */
export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

/** 把任意异常转成可展示的文本，避免各模块重复同一段类型判断。 */
export function errorMessage(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return uiLanguage() === 'en' ? translateNativeError(text) : text;
}
