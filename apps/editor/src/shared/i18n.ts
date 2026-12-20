/**
 * 界面文案的中英双语支持。
 *
 * 设计：以中文原文作为 key，英文为值。未翻译的字符串原样显示（中文），
 * 这样新增文案不会因为缺 key 而空白。带变量的文案用 `{name}` 占位。
 *
 * 静态界面（index.html）由 translateStaticDom 扫描界面区域后替换文本与
 * title / aria-label / placeholder；动态文案在代码里调用 t()。
 * 语言切换时用 WeakMap 里保存的原文重新翻译，不会叠加。
 */
import type { LanguagePreference } from '../settings/settings.js';

export type UiLanguage = 'zh' | 'en';

const EN: Record<string, string> = {
  // ---------- 通用 / 菜单 ----------
  文件: 'File',
  编辑: 'Edit',
  格式: 'Format',
  视图: 'View',
  工具: 'Tools',
  新建: 'New',
  '打开…': 'Open…',
  '新建工作区…': 'New workspace…',
  新建工作区: 'New workspace',
  工作区名称: 'Workspace name',
  我的工作区: 'My workspace',
  选择位置并创建: 'Choose location and create',
  '新建工作区失败：{error}': 'Could not create workspace: {error}',
  '已创建工作区：{name}': 'Workspace created: {name}',
  打开工作区失败: 'Could not open workspace',
  请输入工作区名称: 'Please enter a workspace name',
  不能选择磁盘根目录或用户主目录作为工作区:
    'Cannot use a drive root or the home directory as a workspace',
  '打开文件夹…': 'Open folder…',
  工作区: 'Workspace',
  刷新: 'Refresh',
  刷新工作区: 'Refresh workspace',
  关闭工作区: 'Close workspace',
  工作区文件: 'Workspace files',
  '该文件夹下没有 Markdown 文件': 'No Markdown files in this folder',
  '{count} 个文件': '{count} files',
  文件夹工作区仅在桌面端可用: 'Folder workspaces are only available in the desktop app',
  '打开文件夹失败：{error}': 'Could not open folder: {error}',
  '刷新工作区失败：{error}': 'Could not refresh workspace: {error}',
  '已打开工作区：{name}': 'Workspace opened: {name}',
  '在工作区中搜索…': 'Search workspace…',
  在工作区中搜索: 'Search workspace',
  '筛选文件名（如 notes/*.md）': 'Filter file names (e.g. notes/*.md)',
  按文件名过滤: 'Filter by file name',
  正则: 'Regex',
  全词: 'Whole word',
  '替换为…': 'Replace with…',
  替换为: 'Replace with',
  '替换中…': 'Replacing…',
  批量替换: 'Replace in workspace',
  '（空）': '(empty)',
  '确定将工作区中匹配「{query}」的内容全部替换为「{replacement}」吗？此操作不可撤销。':
    'Replace all occurrences of “{query}” in the workspace with “{replacement}”? This cannot be undone.',
  '已替换 {count} 处（{files} 个文件）': 'Replaced {count} occurrences ({files} files)',
  '替换工作区失败：{error}': 'Workspace replace failed: {error}',
  '部分已打开的文件有未保存修改，未自动刷新，请手动检查':
    'Some open files have unsaved changes and were not refreshed automatically; please check them manually',
  '搜索中…': 'Searching…',
  '找到 {count} 处匹配': '{count} matches found',
  未找到匹配: 'No matches found',
  '搜索工作区失败：{error}': 'Workspace search failed: {error}',
  '新建 Markdown 文件…': 'New Markdown file…',
  '新建 Markdown 文件': 'New Markdown file',
  '新建文件夹…': 'New folder…',
  新建文件夹: 'New folder',
  '重命名…': 'Rename…',
  删除文件: 'Delete file',
  删除文件夹: 'Delete folder',
  文件夹名: 'Folder name',
  新名称: 'New name',
  创建: 'Create',
  确定: 'OK',
  删除: 'Delete',
  请输入内容: 'Enter some text',
  '文件名无效：请使用 .md / .markdown / .mdx / .txt 结尾':
    'Invalid file name: use .md / .markdown / .mdx / .txt',
  名称不能为空或仅由点组成: 'Name cannot be empty or consist only of dots',
  '名称不能包含路径分隔符或以下字符：\\ / : * ? " < > |':
    'Name cannot contain path separators or any of: \\ / : * ? " < > |',
  '名称使用了系统保留名称，请更换': 'This name is reserved by the system; choose another',
  '操作失败：{error}': 'Operation failed: {error}',
  '确定删除文件「{name}」吗？此操作不可恢复。': 'Delete file “{name}”? This cannot be undone.',
  '确定删除文件夹「{name}」及其中的所有内容吗？此操作不可恢复。':
    'Delete folder “{name}” and everything in it? This cannot be undone.',
  '检测到文件外部修改，已自动重新载入': 'File changed externally; reloaded automatically',
  '文件已在外部被修改，当前有未保存的修改':
    'File changed externally while you have unsaved changes',
  当前文件已在外部被删除或移动: 'The current file was deleted or moved externally',
  '文件已被删除，未保存的修改保留在标签页中':
    'The file was deleted; unsaved changes are kept in the tab',
  输入: 'Input',
  搜索结果: 'Search results',
  '第 {line} 行': 'Line {line}',
  保存: 'Save',
  '保存中…': 'Saving…',
  '另存为…': 'Save as…',
  '导出 HTML…': 'Export HTML…',
  '导出主题 HTML…': 'Export themed HTML…',
  '导出双语对照…': 'Export bilingual comparison…',
  '导出独立 HTML…': 'Export standalone HTML…',
  '打印预览 / 保存为 PDF…': 'Print preview / Save as PDF…',
  退出: 'Quit',
  撤销: 'Undo',
  重做: 'Redo',
  剪切: 'Cut',
  复制: 'Copy',
  粘贴: 'Paste',
  '查找…': 'Find…',
  '替换…': 'Replace…',
  全选: 'Select all',
  加粗: 'Bold',
  斜体: 'Italic',
  行内代码: 'Inline code',
  删除线: 'Strikethrough',
  '链接…': 'Link…',
  '标题 1': 'Heading 1',
  '标题 2': 'Heading 2',
  '标题 3': 'Heading 3',
  '标题 4': 'Heading 4',
  '标题 5': 'Heading 5',
  '标题 6': 'Heading 6',
  无序列表: 'Bulleted list',
  有序列表: 'Numbered list',
  引用: 'Blockquote',
  大纲: 'Outline',
  滚动同步: 'Scroll sync',
  专注模式: 'Focus mode',
  'GFM 扩展': 'GFM extensions',
  数学公式: 'Math',
  'Mermaid 图表': 'Mermaid diagrams',
  '允许原始 HTML': 'Allow raw HTML',
  阻止远程内容: 'Block remote content',
  '不加载 http://、https:// 和协议相对地址的图片，避免打开文档时访问第三方服务器。':
    'Do not load images from http://, https://, or protocol-relative URLs, preventing third-party requests when opening documents.',
  已阻止远程图片: 'Remote image blocked',
  仍要开启: 'Enable anyway',
  '开启后，文档中的 HTML 会原样进入预览，包括 onerror 这类事件处理器属性。恶意文档可以借此在本机执行脚本，请只在处理你自己信任的文档时开启。':
    'Once enabled, HTML in the document goes into the preview as-is, including event handler attributes such as onerror. A malicious document could use that to run scripts on this machine. Enable it only for documents you trust.',
  全屏: 'Full screen',
  演示模式: 'Presentation mode',
  开始演示: 'Start presentation',
  退出演示: 'Exit presentation',
  上一页: 'Previous',
  下一页: 'Next',
  '第 {current} / {total} 页': 'Slide {current} / {total}',
  演示翻页: 'Presentation navigation',
  没有可演示的内容: 'Nothing to present',
  切换深浅色: 'Toggle theme',
  '命令面板…': 'Command palette…',
  '设置…': 'Settings…',
  '快捷键…': 'Keyboard shortcuts…',
  分栏: 'Split',
  预览: 'Preview',
  筛选标题: 'Filter headings',
  文档信息: 'Document info',
  添加文档信息: 'Add document info',
  标签: 'Tags',
  日期: 'Date',
  未设置: 'Not set',
  用逗号分隔: 'Separate with commas',
  删除字段: 'Remove field',
  添加字段: 'Add field',
  字段名: 'Field name',
  字段值: 'Field value',
  添加: 'Add',
  '字段名无效：请使用字母、数字、下划线、点或短横线':
    'Invalid field name: use letters, digits, underscores, dots or hyphens',
  开始写作: 'Start writing',
  '输入 Markdown，右侧会实时呈现排版结果': 'Type Markdown and the preview updates on the right',
  载入示例: 'Load sample',
  打开文件: 'Open file',
  预览会显示在这里: 'The preview appears here',
  未保存: 'Unsaved',
  已保存: 'Saved',
  '行 1，列 1': 'Line 1, Column 1',
  同步: 'Sync',
  'Mdleaf — Markdown 编辑器': 'Mdleaf — Markdown Editor',
  另存为: 'Save as',
  图片: 'Image',
  '打开文件…': 'Open file…',
  切换专注模式: 'Toggle focus mode',
  '显示 / 隐藏大纲': 'Show / hide outline',
  '滚动同步已开启，点击关闭': 'Scroll sync on — click to turn off',
  '滚动同步已关闭，点击开启': 'Scroll sync off — click to turn on',
  '行尾符：{kind}': 'Line endings: {kind}',
  '复制标题的 Markdown 链接': 'Copy heading Markdown link',

  // ---------- 设置 ----------
  通用: 'General',
  设置分类: 'Settings categories',
  '翻译与 AI': 'Translation & AI',
  编辑器排版: 'Editor typography',
  阅读排版: 'Reading typography',
  更改会自动保存: 'Changes are saved automatically',
  外观: 'Appearance',
  主题: 'Theme',
  '挑一套顺眼的配色；“跟随系统”会随操作系统的深浅色自动切换。':
    'Pick a palette; “Follow system” matches the OS light/dark setting.',
  浅色: 'Light',
  深色: 'Dark',
  暖纸: 'Paper',
  青竹: 'Sage',
  深海: 'Midnight',
  咖啡: 'Mocha',
  樱花: 'Sakura',
  海盐: 'Sea Salt',
  暮紫: 'Dusk',
  墨绿: 'Forest',
  跟随系统: 'Follow system',
  自动切换深浅色: 'Switch light/dark automatically',
  编辑器字号: 'Editor font size',
  行高: 'Line height',
  阅读宽度: 'Reading width',
  阅读字号: 'Reading font size',
  阅读行高: 'Reading line height',
  '自定义主题 CSS': 'Custom theme CSS',
  '在当前主题之上叠加自定义 CSS（例如覆盖 :root 变量）；出于隐私与安全，会移除 @import 与外部 url()。':
    'Layer custom CSS on top of the current theme (for example overriding :root variables); for privacy and security, @import and external url() are removed.',
  '导入 CSS 文件…': 'Import CSS file…',
  清空自定义样式: 'Clear custom CSS',
  'CSS 文件超过 64 KB 上限': 'CSS file exceeds the 64 KB limit',
  已导入自定义样式: 'Custom styles imported',
  已清空自定义样式: 'Custom styles cleared',
  '读取 CSS 文件失败：{error}': 'Could not read CSS file: {error}',
  '已移除 {count} 处不安全的 @import 或外部 url()':
    'Removed {count} unsafe @import or external url() rules',
  显示行号: 'Show line numbers',
  在编辑器左侧显示行号与当前行: 'Show line numbers and the current line',
  拼写检查: 'Spell check',
  使用系统拼写检查标记可疑单词: 'Use the system spell checker for suspicious words',
  自动保存: 'Auto save',
  '已有文件位置时，停止输入后自动写入': 'Write to the existing file after you stop typing',
  'Markdown 与预览': 'Markdown & preview',
  '表格、删除线、任务列表与裸链接': 'Tables, strikethrough, task lists and bare links',
  '用 KaTeX 渲染 $…$ 与 $$…$$': 'Render $…$ and $$…$$ with KaTeX',
  '渲染 ```mermaid 代码块': 'Render ```mermaid blocks',
  编辑与预览互相跟随当前位置: 'Keep the editor and preview in sync',
  安全: 'Security',
  '关闭时 HTML 会转义显示。仅在信任文档内容时开启。':
    'Raw HTML is escaped when off. Enable only for trusted documents.',
  恢复默认: 'Reset to defaults',
  完成: 'Done',
  界面语言: 'Language',
  中文: '中文',
  English: 'English',
  '选择界面显示语言；跟随系统会使用操作系统的语言设置。':
    'Choose the interface language; “Follow system” uses the OS setting.',

  // ---------- 快捷键面板 ----------
  快捷键: 'Keyboard shortcuts',
  新建标签页: 'New tab',
  打开: 'Open',
  '导出 HTML': 'Export HTML',
  '打印预览 / PDF': 'Print preview / PDF',
  链接: 'Link',
  '标题 1–6': 'Headings 1–6',
  '无序 / 有序 / 引用': 'Bulleted / numbered / quote',
  切换标签页: 'Switch tabs',
  命令面板: 'Command palette',
  '缩进 / 反缩进': 'Indent / outdent',
  '撤销 / 重做': 'Undo / redo',
  打印预览: 'Print preview',
  'A4 · 纵向': 'A4 · Portrait',
  'A4 · 横向': 'A4 · Landscape',
  纵向: 'Portrait',
  横向: 'Landscape',
  取消: 'Cancel',
  '打印 / 保存为 PDF': 'Print / Save as PDF',
  '＋ 添加行': '＋ Add row',
  '＋ 添加列': '＋ Add column',
  '编辑表头与单元格内容、列对齐方式': 'Edit headers, cell contents and column alignment',
  'Enter 下一格 · Ctrl+Enter 应用': 'Enter next cell · Ctrl+Enter to apply',
  表格内容: 'Table content',
  '删除第 {column} 列': 'Delete column {column}',
  删除表头行: 'Delete header row',
  '删除第 {row} 行': 'Delete row {row}',
  表头: 'Header',
  '{columns} 列 · {rows} 行': '{columns} columns · {rows} rows',
  应用: 'Apply',
  插入链接: 'Insert link',
  关闭插入链接: 'Close insert link',
  文字: 'Text',
  地址: 'URL',
  '标题（可选）': 'Title (optional)',
  插入: 'Insert',
  继续: 'Continue',
  '退出专注 · Ctrl+Shift+F': 'Exit focus · Ctrl+Shift+F',
  最近文件: 'Recent files',
  未命名: 'Untitled',
  '未命名.md': 'Untitled.md',
  关闭: 'Close',
  最小化: 'Minimize',
  最大化: 'Maximize',
  '显示/隐藏大纲': 'Show/hide outline',
  显示或隐藏大纲: 'Show or hide the outline',
  视图模式: 'View mode',
  打开的文档: 'Open documents',
  关闭提示: 'Dismiss notice',
  文档大纲: 'Document outline',
  '筛选标题…': 'Filter headings…',
  标题树: 'Heading tree',
  'Markdown 编辑器': 'Markdown editor',
  调整编辑器与预览的宽度: 'Resize the editor and preview',
  调整侧栏宽度: 'Resize sidebar',
  '拖动调整宽度，双击恢复': 'Drag to resize; double-click to reset',
  '尚未保存到文件，点击保存 (Ctrl+S)': 'Not saved to a file yet — click to save (Ctrl+S)',
  搜索命令: 'Search commands',
  命令列表: 'Command list',
  关闭设置: 'Close settings',
  关闭快捷键: 'Close shortcuts',
  纸张方向: 'Page orientation',
  打印内容预览: 'Print preview content',
  关闭表格编辑器: 'Close table editor',
  悬停时显示的说明: 'Tooltip text',
  确认: 'Confirm',
  图片预览: 'Image preview',
  关闭图片预览: 'Close image preview',
  应用菜单: 'App menu',
  '加粗 (Ctrl+B)': 'Bold (Ctrl+B)',
  '斜体 (Ctrl+I)': 'Italic (Ctrl+I)',
  '删除线 (Ctrl+Shift+X)': 'Strikethrough (Ctrl+Shift+X)',
  '行内代码 (Ctrl+E)': 'Inline code (Ctrl+E)',
  标题: 'Heading',
  '无序列表 (Alt+U)': 'Bulleted list (Alt+U)',
  '有序列表 (Alt+O)': 'Numbered list (Alt+O)',
  '引用 (Alt+Q)': 'Blockquote (Alt+Q)',
  '插入链接 (Ctrl+K)': 'Insert link (Ctrl+K)',
  插入图片: 'Insert image',
  插入表格: 'Insert table',
  '查找与替换 (Ctrl+F / Ctrl+H)': 'Find & replace (Ctrl+F / Ctrl+H)',
  '关闭标签页 (Ctrl+W)': 'Close tab (Ctrl+W)',
  '新建标签页 (Ctrl+T)': 'New tab (Ctrl+T)',

  // ---------- 动态提示 ----------
  'IndexedDB 不可用': 'IndexedDB is unavailable',
  'Markdown 解析失败，已保留上一次预览': 'Failed to parse Markdown; showing the previous preview',
  'Mermaid 脚本未初始化': 'Mermaid did not initialize',
  'Mermaid 资源加载失败，图表以源码显示。': 'Failed to load Mermaid; showing the diagram source.',
  '无法加载 Mermaid': 'Could not load Mermaid',
  '仅 CommonMark，点击启用 GFM 扩展': 'CommonMark only — click to enable GFM extensions',
  '会话无法写入本地存储，请及时手动保存文件':
    'Could not write the session to local storage; save your file manually.',
  '保存失败：{error}': 'Save failed: {error}',
  '关闭 {name}': 'Close {name}',
  写入会话失败: 'Failed to write the session',
  写入会话被中止: 'Session write aborted',
  切换到浅色模式: 'Switch to light mode',
  切换到深色模式: 'Switch to dark mode',
  删除会话失败: 'Failed to delete the session',
  删除草稿失败: 'Failed to delete the draft',
  '剪切失败：{error}': 'Cut failed: {error}',
  '只允许打开 http(s) / mailto 链接': 'Only http(s) / mailto links can be opened',
  '只支持拖入 Markdown 文档或图片': 'Only Markdown documents and images can be dropped',
  '图片写入磁盘失败，已改用内嵌数据':
    'Could not write the image to disk; embedded data was used instead',
  '图片已保存到文档旁的 assets 目录': 'Image saved to the assets folder next to the document',
  '图片已压缩并保存到文档旁的 assets 目录':
    'Image compressed and saved to the assets folder next to the document',
  图片已压缩并插入: 'Compressed image inserted',
  '图片超过 20MB，请压缩或裁剪后再插入':
    'Image exceeds 20 MB; compress or crop it before inserting',
  '图片压缩后仍超过 5MB，请裁剪后再插入':
    'Image still exceeds 5 MB after compression; crop it before inserting',
  '重命名图片…': 'Rename image…',
  重命名图片: 'Rename image',
  关闭重命名图片: 'Close rename image',
  文件名: 'File name',
  请输入文件名: 'Enter a file name',
  重命名: 'Rename',
  '请输入有效的图片文件名（如 note.png）': 'Enter a valid image file name (e.g. note.png)',
  同名图片已存在: 'An image with that name already exists',
  当前图片无法重命名: 'This image cannot be renamed',
  '图片已重命名为 {name}': 'Image renamed to {name}',
  '图片重命名失败：{error}': 'Failed to rename image: {error}',
  '图表渲染失败，已显示原始定义。': 'Failed to render the diagram; showing its source.',
  复制代码: 'Copy code',
  复制失败: 'Copy failed',
  '复制失败：{error}': 'Copy failed: {error}',
  复制标题链接: 'Copy heading link',
  '导出失败：{error}': 'Export failed: {error}',
  导出双语: 'Export bilingual',
  '已导出双语对照 HTML': 'Bilingual comparison HTML exported',
  '请先在预览区切换到「译文」生成翻译后再导出':
    'Switch the preview to Translation to generate a translation before exporting',
  展开子标题: 'Expand subsection',
  折叠子标题: 'Collapse subsection',
  '已下载 Markdown 文件': 'Markdown file downloaded',
  '已保存到文件 (Ctrl+S)': 'Saved to file (Ctrl+S)',
  '已启用 GFM 扩展，点击切换为 CommonMark':
    'GFM extensions enabled — click to switch to CommonMark',
  已复制: 'Copied',
  '已复制 Markdown 链接': 'Markdown link copied',
  '已导出 {name}': 'Exported {name}',
  '已导出 HTML': 'HTML exported',
  '已恢复上次会话（{count} 个标签页）': 'Restored last session ({count} tabs)',
  已恢复默认设置: 'Settings reset to defaults',
  '已打开 {name}': 'Opened {name}',
  已插入图片: 'Image inserted',
  已载入示例文档: 'Sample document loaded',
  已进入专注模式: 'Focus mode on',
  '已进入全屏，按 F11 退出': 'Entered full screen — press F11 to exit',
  已退出专注模式: 'Focus mode off',
  已退出全屏: 'Exited full screen',
  已剪切: 'Cut',
  '已选 {words} 字 · {chars} 字符 · {lines} 行':
    'Selected {words} words · {chars} chars · {lines} lines',
  '开关 GFM 扩展': 'Toggle GFM extensions',
  '开关 Mermaid 图表': 'Toggle Mermaid diagrams',
  '开关原始 HTML': 'Toggle raw HTML',
  开关数学公式: 'Toggle math',
  开关滚动同步: 'Toggle scroll sync',
  当前不是桌面环境: 'Not running in the desktop app',
  当前环境不支持打印: 'Printing is not supported here',
  '打开失败：{error}': 'Open failed: {error}',
  '打开打印对话框失败：{error}': 'Failed to open the print dialog: {error}',
  '插入图片失败：{error}': 'Failed to insert image: {error}',
  '插入链接…': 'Insert link…',
  无法打开草稿数据库: 'Could not open the draft database',
  '无法打开链接：{error}': 'Could not open link: {error}',
  '有未保存的修改，点击保存 (Ctrl+S)': 'Unsaved changes — click to save (Ctrl+S)',
  '有未保存的修改，退出后会丢失。确定退出吗？':
    'You have unsaved changes that will be lost. Quit anyway?',
  '“{name}”有未保存的修改，关闭后这些修改会丢失。继续吗？':
    '“{name}” has unsaved changes that will be lost. Continue?',
  标记为已完成: 'Mark as completed',
  标记为未完成: 'Mark as incomplete',
  '正在保存，请稍候再切换标签页': 'Saving — wait before switching tabs',
  没有匹配的命令: 'No matching commands',
  没有匹配的标题: 'No matching headings',
  浏览器不允许写入剪贴板: 'The browser does not allow clipboard writes',
  浏览器不支持读取剪贴板: 'The browser does not support clipboard reads',
  浏览器模式不记录本地路径: 'Browser mode does not remember local paths',
  浏览器模式无法按路径重新打开文件: 'Browser mode cannot reopen files by path',
  清除记录: 'Clear history',
  读取会话失败: 'Failed to read the session',
  读取图片失败: 'Failed to read the image',
  读取草稿失败: 'Failed to read the draft',
  还原: 'Restore',
  '还有 {count} 个标签页有未保存的修改，退出后会丢失。确定退出吗？':
    '{count} other tabs have unsaved changes that will be lost. Quit anyway?',
  还没有最近打开的文件: 'No recent files yet',
  还没有标题: 'No headings yet',
  '退出 Mdleaf': 'Quit Mdleaf',
  默认: 'Default',
  '粘贴失败：{message}，可使用 Ctrl+V': 'Paste failed: {message}; press Ctrl+V',
  '缺少 DOM 节点 #{id}': 'Missing DOM node #{id}',
  '第 {column} 列对齐方式': 'Column {column} alignment',
  '第 {row} 行第 {column} 列': 'Row {row}, column {column}',
  居中: 'Center',
  左对齐: 'Left',
  右对齐: 'Right',
  混合: 'Mixed',
  表格已更新: 'Table updated',
  '解析失败：{error}': 'Parse failed: {error}',
  // 内核错误按类型给出的可读原因（提示条用，避免把内核原始文本直接透传）
  // NestingLimitError 在 S6 之后有两个来源：解析阶段（块级嵌套超 maxNesting）
  // 与渲染阶段（节点深度触顶），所以文案不能说「块级」，两侧都要成立
  '文档嵌套过深，已停止渲染': 'The document nests too deeply; rendering stopped',
  解析在这一行无法继续推进: 'The parser could not advance on one line',
  某个插件返回了不符合约定的结果: 'A plugin returned an unexpected result',
  插件之间发生冲突: 'Plugins conflict with each other',
  引用的插件不存在: 'A required plugin is missing',
  缺少对应节点的渲染器: 'No renderer for one of the nodes',
  安全策略拒绝了这份文档的写法: 'The security policy rejected part of this document',
  '文档嵌套过深，超出了运行栈上限': 'The document nests too deeply for the runtime stack',
  '预览更新失败：{error}': 'Preview update failed: {error}',
  '预览更新失败，已保留上一次预览': 'Failed to update the preview; showing the previous one',
  请先选择要剪切的内容: 'Select something to cut first',
  请先选择要复制的内容: 'Select something to copy first',
  编辑表格: 'Edit table',
  '编辑表格…': 'Edit table…',
  设置: 'Settings',
  未保存的修改: 'Unsaved changes',
  '正在保存…': 'Saving…',
  '输入命令，例如“保存”“专注”“预览”…': 'Type a command, e.g. “save”, “focus”, “preview”…',
  查找与替换: 'Find & replace',
  关闭标签页: 'Close tab',
  分栏模式: 'Split view',
  编辑模式: 'Edit view',
  预览模式: 'Preview view',
  链接文字: 'Link text',

  // ---------- 文档示例 / 表格 ----------
  '| 内容 | 内容 | 内容 |': '| Cell | Cell | Cell |',
  '| 列 1 | 列 2 | 列 3 |': '| Column 1 | Column 2 | Column 3 |',
  '在这里写 Markdown…': 'Write Markdown here…',
  未命名标题: 'Untitled heading',
  '行 {line}，列 {column}': 'Line {line}, Column {column}',

  // ---------- 统计 ----------
  '{words} 字 · {chars} 字符 · {lines} 行 · 约 {minutes} 分钟':
    '{words} words · {chars} chars · {lines} lines · ~{minutes} min',
  '任务 {done}/{total}': 'Tasks {done}/{total}',
  '目标 {percent}%': 'Goal {percent}%',
  '写作目标：{words}/{goal} 字': 'Writing goal: {words}/{goal} words',
  '写作目标（字）': 'Writing goal (words)',
  '设为 0 表示关闭；状态栏会显示当前文档的目标完成百分比':
    'Set to 0 to turn off; the status bar shows the current document’s goal completion percentage',

  // ---------- CSV 转表格 ----------
  'CSV 转表格': 'CSV to table',
  'CSV 转表格…': 'CSV to table…',
  '关闭 CSV 转表格': 'Close CSV to table',
  '在此粘贴 CSV 内容…': 'Paste CSV here…',
  首行作为表头: 'First row as header',
  已插入表格: 'Table inserted',
  '列 {n}': 'Column {n}',
  'CSV 转换失败：{error}': 'CSV conversion failed: {error}',

  // ---------- 片段补全与检查提示 ----------
  '提示块（note）': 'Note callout',
  '提示块（tip）': 'Tip callout',
  警告块: 'Warning callout',
  危险块: 'Danger callout',
  插入目录: 'Insert table of contents',
  数学公式块: 'Math block',
  代码块: 'Code block',
  任务清单项: 'Task list item',
  '3 列表格': '3-column table',
  前置元数据: 'Front matter',
  脚注定义: 'Footnote definition',
  'Markdown 片段补全': 'Markdown snippets',
  '输入 :note、:table 等触发词时弹出片段补全':
    'Show snippet completions when typing triggers like :note or :table',
  'Markdown 检查提示': 'Markdown lint hints',
  '在编辑器中标记标题、链接、代码围栏等格式问题':
    'Mark headings, links, code fences and other formatting issues in the editor',
  '检查 Markdown…': 'Check Markdown…',
  '检查 Markdown': 'Check Markdown',
  'Markdown 检查': 'Markdown check',
  '关闭 Markdown 检查': 'Close Markdown check',
  未发现问题: 'No issues found',
  '{count} 个问题': '{count} issues',
  警告: 'Warning',
  提示: 'Hint',
  检查结果列表: 'Check results',
  '标题 # 后应有一个空格': 'Heading # should be followed by a space',
  标题缺少文字: 'Heading has no text',
  '标题层级跳跃：从 H{prev} 跳到 H{level}': 'Heading level jumps from H{prev} to H{level}',
  代码围栏未闭合: 'Code fence is not closed',
  链接地址为空: 'Link URL is empty',
  '引用符号 > 后应有一个空格': 'Blockquote > should be followed by a space',
  存在连续的空行: 'Consecutive blank lines',

  // ---------- 翻译 ----------
  '翻译…': 'Translate…',
  翻译: 'Translate',
  翻译文档: 'Translate document',
  预览译文: 'Translated preview',
  原文: 'Original',
  译文: 'Translation',
  重新翻译: 'Retranslate',
  译文目标语言: 'Translation target language',
  预览语言: 'Preview language',
  显示原文预览: 'Show original preview',
  '翻译后只读预览，不改写源文件': 'Read-only translated preview; the source file is not changed',
  关闭翻译: 'Close translation dialog',
  目标语言: 'Target language',
  翻译范围: 'Translation scope',
  选中内容: 'Selection',
  全文: 'Whole document',
  新标签页打开: 'Open in new tab',
  替换选区: 'Replace selection',
  替换全文: 'Replace document',
  '翻译中…': 'Translating…',
  '正在翻译…': 'Translating…',
  '全文 · {count} 字符': 'Whole document · {count} characters',
  '选中内容 · {count} 字符': 'Selection · {count} characters',
  '译文 · {language}': 'Translation · {language}',
  '原文 · 选中内容': 'Source · Selection',
  取消翻译: 'Cancel translation',
  已取消翻译: 'Translation cancelled',
  重试: 'Retry',
  请先指定目标语言: 'Choose a target language first',
  请先在编辑器中选中要翻译的内容: 'Select some text in the editor first',
  '文档为空，没有可翻译的内容': 'The document is empty; there is nothing to translate',
  '请先在设置中配置翻译服务（API 地址与模型）':
    'Configure the translation service first (API address and model)',
  '请先在设置中配置翻译服务（API 地址、模型与目标语言）':
    'Configure the translation service first (API address, model, and target language)',
  打开设置: 'Open settings',
  '需要设置 API Key': 'API key required',
  需要配置翻译服务: 'Translation setup required',
  '需要配置 AI 服务': 'AI setup required',
  '翻译需要使用 API Key，请先在设置中填写后再试。':
    'Translation requires an API key. Add it in settings and try again.',
  'AI 功能需要使用 API Key，请先在设置中填写后再试。':
    'AI features require an API key. Add it in settings and try again.',
  '请先在设置中完成翻译服务配置（缺少：{fields}）。':
    'Complete the translation service setup in settings first (missing: {fields}).',
  '请先在设置中完成翻译 / AI 服务配置（缺少：{fields}）。':
    'Complete the translation / AI service setup in settings first (missing: {fields}).',
  '原文或目标语言已变化，译文可能已过期':
    'Source or target language changed; the translation may be outdated',
  已复制译文: 'Translation copied',
  已应用译文: 'Translation applied',
  已在新标签页打开译文: 'Opened translation in a new tab',
  '译文渲染失败：{error}': 'Could not render the translation: {error}',
  译文渲染失败: 'Could not render the translation',
  '翻译 API 地址无效，仅支持 http:// 或 https://':
    'Invalid translation API address; only http:// or https:// is supported',
  '翻译服务鉴权失败，请检查 API Key':
    'Translation service authentication failed; check the API key',
  '翻译服务请求过于频繁，请稍后重试': 'Translation service is rate limited; try again later',
  '翻译服务返回错误（HTTP {status}）：{detail}':
    'Translation service error (HTTP {status}): {detail}',
  '翻译服务返回错误（HTTP {status}）': 'Translation service error (HTTP {status})',
  '无法连接翻译服务，请检查网络、API 地址或跨域（CORS）设置':
    'Cannot reach the translation service; check the network, API address, or CORS settings',
  翻译服务返回了空译文: 'Translation service returned an empty translation',
  '译文过长被截断，请分段翻译或换用输出上限更大的模型':
    'The translation was truncated; translate in smaller parts or use a model with a larger output limit',
  翻译服务返回了无法解析的结果: 'Translation service returned an unreadable response',
  '翻译请求超时，请稍后重试': 'Translation request timed out; try again later',
  '翻译失败：{error}': 'Translation failed: {error}',

  // ---------- 批量翻译标签页 ----------
  批量翻译标签页: 'Batch translate tabs',
  '批量翻译标签页…': 'Batch translate tabs…',
  关闭批量翻译: 'Close batch translation',
  开始翻译: 'Start translation',
  等待中: 'Waiting',
  已完成: 'Completed',
  已取消: 'Cancelled',
  未选择: 'Not selected',
  空文档: 'Empty document',
  '失败：{error}': 'Failed: {error}',
  请至少选择一个标签页: 'Select at least one tab',
  '批量翻译完成：成功 {success}，失败 {failed}':
    'Batch translation complete: {success} succeeded, {failed} failed',
  已取消批量翻译: 'Batch translation cancelled',
  标签页列表: 'Tab list',

  // ---------- AI 写作 ----------
  'AI 写作助手': 'AI Writing Assistant',
  '关闭 AI 写作助手': 'Close AI writing assistant',
  'AI 润色': 'AI Polish',
  'AI 改写': 'AI Rewrite',
  'AI 摘要': 'AI Summarize',
  'AI 校对': 'AI Proofread',
  'AI 续写': 'AI Continue',
  润色: 'Polish',
  改写: 'Rewrite',
  摘要: 'Summarize',
  校对: 'Proofread',
  续写: 'Continue',
  'AI 结果 · {action}': 'AI result · {action}',
  '正在生成…': 'Generating…',
  重新生成: 'Regenerate',
  取消生成: 'Cancel generation',
  上下文: 'Context',
  续写上下文: 'Continuation context',
  '原文 · {scope}': 'Source · {scope}',
  插入续写: 'Insert continuation',
  插入到光标后: 'Insert at cursor',
  '已应用 AI 结果': 'AI result applied',
  '已在新标签页打开 AI 结果': 'Opened AI result in a new tab',
  '已复制 AI 结果': 'AI result copied',
  '请先在设置中配置翻译 / AI 服务（API 地址与模型）':
    'Configure the translation / AI service first (API address and model)',
  '{action} · {scope} · {count} 字符': '{action} · {scope} · {count} characters',
  '编辑区为空，没有可写作的内容': 'The editor is empty; there is nothing to write',
  没有可续写的上下文: 'No preceding context to continue from',
  // ---------- AI 文档问答 / 提示词模板 ----------
  差异对比: 'Diff comparison',
  结果预览: 'Result preview',
  清空: 'Clear',
  清空对话: 'Clear chat',
  '关闭 AI 文档问答': 'Close AI document Q&A',
  'AI 文档问答': 'AI Document Q&A',
  'AI 文档问答…': 'AI Document Q&A…',
  当前文档: 'Current document',
  向当前文档提问: 'Ask about the current document',
  '我会仅根据当前文档内容回答，并记住本次对话上下文。':
    'I answer only based on the current document and remember the context of this conversation.',
  试试这样问: 'Try asking',
  总结这篇文档的核心内容: 'Summarize the core content of this document',
  列出文档中的关键要点: 'List the key points in the document',
  '文档里有哪些结论或待办？': 'What conclusions or to-dos are in the document?',
  '针对当前文档提问…（Enter 发送，Shift+Enter 换行）':
    'Ask about the current document… (Enter to send, Shift+Enter for new line)',
  '针对当前文档提问…': 'Ask about the current document…',
  'Enter 发送 · Shift+Enter 换行': 'Enter to send · Shift+Enter for new line',
  回到底部: 'Back to bottom',
  '正在思考…': 'Thinking…',
  '确认清空当前对话吗？': 'Clear the current conversation?',
  调整面板宽度: 'Resize panel',
  输入问题: 'Enter a question',
  发送: 'Send',
  'AI 提示词模板': 'AI prompt template',
  '关闭 AI 提示词模板': 'Close AI prompt template',
  '选择模板后会以当前选区（无选区时为全文）作为输入，结果支持流式输出、差异对比与确认应用。':
    'The current selection (or the whole document if nothing is selected) is used as input; results support streaming, diff comparison, and confirmed apply.',
  提示词: 'Prompt',
  运行: 'Run',
  'AI 提示词模板…': 'AI prompt template…',
  自定义提示词模板: 'Custom prompt templates',
  '每行一条「名称=提示词」，同名覆盖内置模板':
    'One “name=prompt” per line; matching names override built-in templates',
  '精简润色=请精简以下内容并保留原意':
    'Tighten=Condense the following content while keeping the original meaning',
  // ---------- 文档模板 ----------
  '从模板新建…': 'New from template…',
  从模板新建: 'New from template',
  关闭从模板新建: 'Close new from template',
  '选择模板并填写变量，创建一份新的 Markdown 文档；可在设置「编辑 → 自定义文档模板」中添加自己的模板。':
    'Choose a template and fill in the variables to create a new Markdown document; add your own templates in Settings → Editing → Custom document templates.',
  创建文档: 'Create document',
  自定义文档模板: 'Custom document templates',
  '每个模板以「=== 模板名 ===」开头；支持变量 {{title}}、{{date}}、{{time}}、{{datetime}}、{{year}}、{{month}}、{{day}}、{{weekday}} 以及任意自定义变量':
    'Each template starts with “=== Template name ===”; supports variables {{title}}, {{date}}, {{time}}, {{datetime}}, {{year}}, {{month}}, {{day}}, {{weekday}} and any custom variables',
  '=== 会议记录 ===\n# {{title}}\n日期：{{date}}\n参会人：{{attendees}}':
    '=== Meeting notes ===\n# {{title}}\nDate: {{date}}\nAttendees: {{attendees}}',
  '该模板没有变量，点击「创建文档」直接生成':
    'This template has no variables; click “Create document” to generate it directly',
  时间: 'Time',
  日期时间: 'Date & time',
  年份: 'Year',
  月份: 'Month',
  日: 'Day',
  星期: 'Weekday',
  已根据模板新建文档: 'Created document from template',
  周报: 'Weekly report',
  技术文档: 'Technical document',
  读书笔记: 'Reading notes',
  论文: 'Paper',
  翻译服务: 'Translation',
  通义千问: 'Qwen',
  '智谱 GLM': 'Zhipu GLM',
  火山方舟: 'Volcengine Ark',
  百度千帆: 'Baidu Qianfan',
  腾讯混元: 'Tencent Hunyuan',
  硅基流动: 'SiliconFlow',
  国内服务: 'Domestic services',
  国际服务: 'International services',
  本地与自定义: 'Local & custom',
  自定义接口: 'Custom endpoint',
  Ollama: 'Ollama',
  选择模型: 'Choose model',
  '输入模型 ID': 'Enter model ID',
  '没有匹配的模型，可直接输入自定义模型': 'No matching models; you can type a custom model',
  '尚未获取模型，可点击「获取模型」或直接输入模型 ID':
    'No models loaded yet; click “Fetch models” or type a model ID',
  获取模型: 'Fetch models',
  '获取中…': 'Fetching…',
  '正在获取模型…': 'Fetching models…',
  '已获取 {count} 个模型': '{count} models fetched',
  '请先填写 API 地址': 'Enter the API address first',
  未从服务获取到任何可用模型: 'The service returned no models',
  本地可留空: 'Leave empty for local services',
  显示: 'Show',
  隐藏: 'Hide',
  '显示 API Key': 'Show API key',
  '隐藏 API Key': 'Hide API key',
  已配置: 'Configured',
  '、': ', ',
  '未配置：缺少 {fields}': 'Not configured: missing {fields}',
  测试连接: 'Test connection',
  '测试中…': 'Testing…',
  '正在测试连接…': 'Testing connection…',
  '连接成功，翻译服务可用': 'Connected; the translation service is available',
  '翻译与 AI 服务': 'Translation & AI',
  '使用 OpenAI 兼容（Chat Completions）接口提供翻译与 AI 写作，支持主流服务商预设；仅在点击翻译、开启预览译文或执行 AI 写作动作时，将相应内容发送到下方配置的端点。':
    'Use OpenAI-compatible (Chat Completions) APIs for translation and AI writing, with presets for popular providers. Content is sent to the configured endpoint only when you click Translate, enable the translated preview, or run an AI writing action.',
  'API 地址': 'API address',
  'API Key': 'API key',
  选择目标语言: 'Choose target language',
  '仅保存在本机，本地服务可留空': 'Stored only on this device; leave empty for local services',
  留空按界面语言: 'Empty follows UI language',
  'API 地址填到 /v1 等兼容路径即可（可省略 /chat/completions），选择「自定义接口」可连接任意 OpenAI 兼容端点；本地服务（Ollama、LM Studio）API Key 可留空。':
    'Set the API address to the compatible base path such as /v1 (/chat/completions may be omitted), or choose “Custom endpoint” to connect to any OpenAI-compatible endpoint; the API key may be left empty for local services (Ollama, LM Studio).',
  '没有匹配的语言，可直接输入自定义语言': 'No matching language; you can type a custom language',
  模型: 'Model',
  默认目标语言: 'Default target language',
  术语表: 'Glossary',
  '每行一条「原文=译文」，仅用于翻译':
    'One “source=target” pair per line; used only for translation',
  'OpenAI=OpenAI\n提示块=callout': 'OpenAI=OpenAI\nCallout=callout',
  '查找与替换…': 'Find & replace…',
  '翻译选中内容…': 'Translate selection…',
  '翻译选中文本…': 'Translate selected text…',
  复制选中文本: 'Copy selected text',
  打开链接: 'Open link',
  复制链接地址: 'Copy link address',
  '复制 Markdown 链接': 'Copy Markdown link',
  查看大图: 'View larger image',
  复制图片地址: 'Copy image address',
  '复制图片 Markdown': 'Copy image Markdown',
  '复制 Markdown 原文': 'Copy Markdown source',
  复制渲染文本: 'Copy rendered text',
  关闭其他标签页: 'Close other tabs',
  关闭右侧标签页: 'Close tabs to the right',
  跳转到标题: 'Go to heading',
  复制标题文字: 'Copy heading text',
  '打开设置…': 'Open settings…',
  没有可复制的内容: 'Nothing to copy',
  '有 {count} 个标签页有未保存的修改，关闭后会丢失。继续吗？':
    '{count} tabs have unsaved changes that will be lost. Continue?',
  // ---------- 查找 / 替换面板 ----------
  查找: 'Find',
  替换: 'Replace',
  下一个: 'Next',
  上一个: 'Previous',
  区分大小写: 'Match case',
  使用正则表达式: 'Use regular expression',
  正则表达式: 'Regexp',
  全词匹配: 'By word',
  全部替换: 'Replace all',
  当前匹配: 'Current match',
  行: 'On line',
  '已替换第 $ 行的匹配': 'Replaced match on line $',
  '已替换 $ 处匹配': 'Replaced $ matches',
  跳转到行: 'Go to line',
  跳转: 'Go',
  控制字符: 'Control character',

  // ---------- 本地历史版本 ----------
  历史版本: 'History',
  '历史版本…': 'History…',
  关闭历史版本: 'Close history',
  暂无历史版本: 'No history versions yet',
  '暂无历史版本。编辑停止约 30 秒、保存文件或打开此面板时会自动记录版本。':
    'No history versions yet. Versions are recorded automatically after about 30 seconds without typing, when you save the file, or when you open this panel.',
  历史版本列表: 'History versions',
  '{name} · {count} 个版本': '{name} · {count} versions',
  自动: 'Auto',
  恢复前: 'Before restore',
  恢复此版本: 'Restore this version',
  清除历史: 'Clear history',
  清除历史版本: 'Clear history versions',
  '确定清除当前文档的全部历史版本吗？此操作无法撤销。':
    'Clear all history versions for this document? This cannot be undone.',
  已清除历史版本: 'History versions cleared',
  '已恢复历史版本，可用 Ctrl+Z 撤销': 'History version restored; press Ctrl+Z to undo',
  '加载历史版本失败：{error}': 'Could not load history versions: {error}',
  '清除历史版本失败：{error}': 'Could not clear history versions: {error}',
  '加载中…': 'Loading…',
  '{count} 字符': '{count} characters',
  未找到该版本: 'Snapshot not found',

  // ---------- 朗读 ----------
  朗读: 'Read aloud',
  朗读控制: 'Read aloud controls',
  正在朗读: 'Reading aloud',
  朗读已暂停: 'Read aloud paused',
  暂停: 'Pause',
  停止: 'Stop',
  '朗读 / 停止朗读': 'Read aloud / Stop reading',
  '暂停 / 继续朗读': 'Pause / Resume reading',
  当前环境不支持语音朗读: 'Speech reading is not supported in this environment',
  没有可朗读的内容: 'Nothing to read aloud',
  朗读失败: 'Failed to read aloud',

  // ---------- 桌面窗口 ----------
  桌面窗口: 'Desktop window',
  窗口置顶: 'Always on top',
  '让 Mdleaf 窗口始终显示在其他窗口之上（仅桌面端生效）':
    'Keep the Mdleaf window above all other windows (desktop app only)',
  关闭时最小化到托盘: 'Minimize to tray on close',
  '点击窗口关闭按钮时隐藏到系统托盘；可从托盘图标重新打开或退出':
    'Hide to the system tray when the window close button is clicked; reopen from the tray icon or quit from the tray menu',
  '最小化到托盘失败：{error}': 'Failed to minimize to tray: {error}',

  // ---------- 导出主题 HTML ----------
  '导出主题 HTML': 'Export themed HTML',
  '关闭导出主题 HTML': 'Close export themed HTML',
  '选择导出模板，生成带内联样式的单文件 HTML（不含脚本，沿用导出安全策略）。':
    'Choose a template to export a single-file HTML with inline styles (no scripts, using the export security policy).',
  模板: 'Template',
  '默认（跟随系统）': 'Default (follow system)',
  暖纸阅读: 'Warm paper reading',
  深色演示: 'Dark presentation',
  导出: 'Export',
  包含目录: 'Include table of contents',
  页眉: 'Header',
  页脚: 'Footer',
  纸张: 'Paper',
  '可选，显示在导出文档顶部': 'Optional, shown at the top of the exported document',
  '可选，显示在导出文档底部': 'Optional, shown at the bottom of the exported document',
  'A4 纵向': 'A4 portrait',
  'A4 横向': 'A4 landscape',
  'Letter 纵向': 'Letter portrait',
  'A5 纵向': 'A5 portrait',
  目录: 'Table of contents',

  // ---------- 导出增强 ----------
  '导出 Word (DOCX)…': 'Export Word (DOCX)…',
  '导出 EPUB…': 'Export EPUB…',
  '导出 Word 文档': 'Exported Word document',
  '已导出 Word 文档': 'Exported Word document',
  '已导出 EPUB': 'Exported EPUB',
  '批量导出工作区…': 'Batch export workspace…',
  批量导出工作区: 'Batch export workspace',
  关闭批量导出工作区: 'Close batch export workspace',
  导出格式: 'Export format',
  '仅 HTML': 'HTML only',
  '仅 PDF': 'PDF only',
  'HTML + PDF': 'HTML + PDF',
  选择输出文件夹并导出: 'Choose output folder and export',
  '把当前工作区中的全部 Markdown 文件导出到所选文件夹（保留相对目录结构）。PDF 由本机 Edge / Chrome 无头模式生成。':
    'Export all Markdown files in the current workspace to the selected folder (preserving relative folder structure). PDFs are generated by local Edge / Chrome in headless mode.',
  批量导出仅在桌面端可用: 'Batch export is only available in the desktop app',
  请先打开工作区文件夹: 'Open a workspace folder first',
  输出文件夹不能与工作区相同: 'The output folder cannot be the same as the workspace',
  '已导出 {html} 个 HTML、{pdf} 个 PDF': 'Exported {html} HTML and {pdf} PDF files',
  '{count} 个文件导出失败': '{count} files failed to export',
  '批量导出失败：{error}': 'Batch export failed: {error}',

  // ---------- 许可与激活 ----------
  许可: 'License',
  许可与激活: 'License & activation',
  授权邮箱: 'License email',
  购买时使用的邮箱: 'Email used for purchase',
  授权码: 'License key',
  '格式：MDLF-XXXX-XXXX-XXXX-XXXX': 'Format: MDLF-XXXX-XXXX-XXXX-XXXX',
  激活: 'Activate',
  解除本设备绑定: 'Unbind this device',
  再次点击确认解绑: 'Click again to confirm unbinding',
  '解绑中…': 'Unbinding…',
  '激活中…': 'Activating…',
  激活成功: 'Activated successfully',
  解绑成功: 'Device unbound',
  '已激活，感谢支持': 'Activated — thank you for your support',
  购买: 'Buy',
  '购买渠道即将开放，请联系开发者获取授权码':
    'Purchase channels are coming soon. Contact the developer to obtain a license key.',
  '试用已结束，当前为只读模式': 'Trial ended — read-only mode',
  '试用已结束，请激活后继续使用': 'Trial ended — activate to continue',
  '试用中 · 剩余 {days} 天': 'Trial · {days} days left',
  '试用期结束后进入只读模式，激活后可继续编辑与使用全部功能。':
    'After the trial ends, the app becomes read-only. Activate to keep editing and use all features.',
  试用已结束: 'Trial ended',
  '试用已结束，当前为只读模式。请购买并激活以继续编辑与使用全部功能。':
    'The trial has ended and the app is now read-only. Purchase and activate to keep editing and use all features.',
  '已激活 · {email}': 'Activated · {email}',
  '授权已绑定至本设备，感谢支持。':
    'This license is bound to this device. Thank you for your support.',
  '激活时间：{time} · 授权码：{key}': 'Activated: {time} · License key: {key}',
  '当前设备：{name}': 'Current device: {name}',
  '同一授权最多可在 {max} 台设备上同时激活':
    'One license can be active on up to {max} devices at the same time',
  '本地授权信息无效，请重新激活': 'Stored license is invalid; please activate again',
  '授权离线校验已过期，请联网后重新校验':
    'Offline license check has expired; connect to the internet to verify again',
  '无法打开购买页面：{error}': 'Could not open the purchase page: {error}',
  授权码或邮箱不正确: 'Incorrect license key or email',
  '该授权已绑定 {max} 台设备，请先解绑其中一台':
    'This license is already active on {max} devices. Unbind one of them first.',
  授权已被吊销: 'This license has been revoked',
  '网络连接失败，请稍后重试': 'Network connection failed. Please try again later.',
  授权码格式不正确: 'Invalid license key format',
  请输入正确的邮箱: 'Enter a valid email address',
  '授权令牌无效，请重新激活': 'Invalid license token; please activate again',
  '请求参数有误，请检查邮箱和授权码': 'Invalid request; check the email and license key',
  '请求过于频繁，请稍后重试': 'Too many requests. Please try again later.',
  '本设备授权已失效，请重新激活':
    'This device’s license is no longer active; please activate again',
  '操作失败，请稍后重试': 'Operation failed. Please try again later.',
  '欢迎使用 Mdleaf': 'Welcome to Mdleaf',
  同意并开始试用: 'Agree and start trial',
  输入授权码激活: 'Activate with a license key',
  '本软件提供 {days} 天免费试用。试用期间可使用全部功能；试用结束后将进入只读模式，需要激活授权码才能继续使用。':
    'This app offers a {days}-day free trial with full access to all features. After the trial ends, the app becomes read-only until you activate a license key.',
  试用未开始: 'Trial not started',
  '同意试用后可开始 {days} 天免费试用，也可以直接输入授权码激活。':
    'Agree to the trial to start your {days}-day free trial, or activate with a license key now.',
  请先同意试用或激活授权码: 'Agree to the trial or activate a license key first',
  需要激活许可: 'License activation required',
  '已开始 {days} 天免费试用': 'Started your {days}-day free trial',
  '授权已失效，当前为只读模式': 'License inactive — read-only mode',
  授权已失效: 'License inactive',
  '授权已被吊销，当前为只读模式。请重新激活以恢复使用。':
    'This license has been revoked and the app is now read-only. Activate again to restore access.',
  '本设备授权已失效，当前为只读模式。请重新激活以恢复使用。':
    'This device’s license is no longer active and the app is now read-only. Activate again to restore access.',
  '授权无效，当前为只读模式。请重新激活以恢复使用。':
    'This license is invalid and the app is now read-only. Activate again to restore access.',
  '授权已失效，请重新激活后继续使用': 'License inactive — activate again to continue',
  '当前版本未配置授权服务地址，请获取正式版本或联系开发者':
    'This build has no license server configured. Get an official build or contact the developer.',
  状态开关: 'Status toggles',
  '行尾符：LF': 'Line endings: LF',

  // ---------- 版本更新 ----------
  更新: 'Updates',
  版本更新: 'Software updates',
  更新内容: "What's new",
  自动检查更新: 'Check for updates automatically',
  '启动时及每 24 小时最多检查一次新版本，仅读取版本信息，不会自动下载或安装':
    'Checks for a new version at startup and at most once every 24 hours; only reads version info and never downloads or installs automatically',
  '当前版本：v{version}': 'Current version: v{version}',
  尚未检查更新: 'Not checked yet',
  '上次检查：{time}': 'Last checked: {time}',
  检查更新可获取最新版本与更新说明: 'Check for updates to see the latest version and release notes',
  '正在检查更新…': 'Checking for updates…',
  '发现新版本 v{version}': 'New version available: v{version}',
  已是最新版本: 'You are on the latest version',
  检查更新失败: 'Update check failed',
  立即更新: 'Update now',
  '下载中…': 'Downloading…',
  '正在安装…': 'Installing…',
  '正在下载更新…': 'Downloading update…',
  '正在安装更新，应用即将重启…': 'Installing update. The app will restart shortly…',
  '正在下载更新 {downloaded} / {total}（{percent}%）':
    'Downloading update {downloaded} / {total} ({percent}%)',
  '无法更新：{error}': 'Update failed: {error}',
  '请先保存未保存的修改，再更新应用': 'Save unsaved changes before updating the app',
  当前版本未配置更新服务地址: 'This build has no update service configured',
  检查更新: 'Check for updates',
  '检查更新…': 'Check for updates…',
  '检查中…': 'Checking…',
  下载更新: 'Download update',
  下载安装包: 'Download installer',
  下载便携版: 'Download portable',
  '{label}（{size}）': '{label} ({size})',
  忽略此版本: 'Skip this version',
  '打开下载链接失败：{error}': 'Could not open the download link: {error}',
  '连接更新服务超时，请检查网络后重试':
    'Timed out connecting to the update service. Check your network and retry',
  '无法连接更新服务，请检查网络或代理设置':
    'Could not reach the update service. Check your network or proxy settings',
  '更新服务返回的数据无效，请稍后重试':
    'The update service returned invalid data. Please try again later',
  '服务器返回错误（HTTP {status}），请稍后重试':
    'The update service returned an error (HTTP {status}). Please try again later',

  // ---------- 知识管理 ----------
  知识: 'Knowledge',
  当前标签: 'Current tags',
  无标签: 'No tags',
  工作区标签: 'Workspace tags',
  反向链接: 'Backlinks',
  暂无标签与反向链接: 'No tags or backlinks',
  '关系图…': 'Graph…',
  知识关系图: 'Knowledge graph',
  '知识关系图…': 'Knowledge graph…',
  关闭知识关系图: 'Close knowledge graph',
  '导出 SVG': 'Export SVG',
  '展示当前工作区文档之间的双链关系；点击节点可打开对应笔记。':
    'Shows wiki-link relationships between workspace documents; click a node to open the note.',
  工作区暂无文档: 'No documents in the workspace',
  双链跳转需要先打开工作区文件夹: 'Open a workspace folder to follow wiki links',
  '未找到笔记：{target}': 'Note not found: {target}',
  打开双链目标: 'Open wiki link target',
  复制双链目标: 'Copy wiki link target',
  已复制双链目标: 'Wiki link target copied',
  知识关系图仅在桌面端可用: 'Knowledge graph is only available in the desktop app',

  // ---------- 静态站点导出与局域网分享 ----------
  '导出静态站点…': 'Export static site…',
  导出静态站点: 'Export static site',
  关闭导出静态站点: 'Close export static site',
  '把当前工作区全部 Markdown 导出为单目录静态站点（保留目录结构，生成首页，双链自动转为 HTML 链接）。':
    'Export all Markdown in the workspace as a single-folder static site (preserves folder structure, generates a home page, and converts wiki links to HTML links).',
  站点标题: 'Site title',
  '生成首页 index.html': 'Generate home page index.html',
  我的文档站点: 'My document site',
  静态站点导出仅在桌面端可用: 'Static site export is only available in the desktop app',
  输出文件夹不能与工作区相同或位于工作区内:
    'The output folder cannot be the same as or inside the workspace',
  '已生成静态站点：{pages} 个页面': 'Static site generated: {pages} pages',
  '{count} 个页面生成失败': '{count} pages failed to generate',
  '导出静态站点失败：{error}': 'Could not export static site: {error}',
  无法读取工作区文档列表: 'Could not read the workspace document list',
  '局域网分享…': 'LAN share…',
  局域网分享: 'LAN share',
  关闭局域网分享: 'Close LAN share',
  '正在生成站点…': 'Generating site…',
  分享中: 'Sharing',
  局域网地址: 'LAN address',
  本机预览: 'Local preview',
  '同一局域网内的设备可用浏览器访问上方地址查看导出的静态站点；停止分享后地址立即失效。':
    'Devices on the same LAN can open the address above in a browser to view the exported static site; the address stops working as soon as sharing is stopped.',
  停止分享: 'Stop sharing',
  已复制分享地址: 'Share address copied',
  '启动局域网分享失败：{error}': 'Could not start LAN share: {error}',
  局域网分享仅在桌面端可用: 'LAN sharing is only available in the desktop app',
};

let current: UiLanguage = 'zh';

export function resolveUiLanguage(preference: LanguagePreference): UiLanguage {
  if (preference === 'zh' || preference === 'en') return preference;
  try {
    return navigator.language.toLowerCase().startsWith('zh') ? 'zh' : 'en';
  } catch {
    return 'zh';
  }
}

export function uiLanguage(): UiLanguage {
  return current;
}

export function setUiLanguage(language: UiLanguage): void {
  current = language;
  document.documentElement.lang = language === 'zh' ? 'zh-CN' : 'en';
}

/** 翻译文案；缺英文时回退到中文原文。变量用 {name} 占位。 */
export function t(source: string, vars?: Record<string, string | number>): string {
  const text = current === 'zh' ? source : (EN[source] ?? source);
  if (vars === undefined) return text;
  return text.replace(/\{(\w+)\}/gu, (match, name: string) =>
    name in vars ? String(vars[name]) : match,
  );
}

/** CodeMirror 查找/替换面板的内置 phrases，按当前界面语言返回。 */
export function searchPhrases(): Record<string, string> {
  return {
    Find: t('查找'),
    Replace: t('替换'),
    next: t('下一个'),
    previous: t('上一个'),
    all: t('全选'),
    'match case': t('区分大小写'),
    regexp: t('正则表达式'),
    'by word': t('全词匹配'),
    replace: t('替换'),
    'replace all': t('全部替换'),
    close: t('关闭'),
    'current match': t('当前匹配'),
    'on line': t('行'),
    'replaced match on line $': t('已替换第 $ 行的匹配'),
    'replaced $ matches': t('已替换 $ 处匹配'),
    'Go to line': t('跳转到行'),
    go: t('跳转'),
    'Control character': t('控制字符'),
  };
}

/** 界面区域：只在这里做静态文本替换，避免碰到编辑器与预览里的用户内容。 */
const CHROME_SELECTORS = [
  '#titlebar',
  '.appbar',
  '#license-banner',
  '#update-banner',
  '#notice',
  '#outline-panel .panel-head',
  '#outline-panel .outline-resizer',
  '#outline-panel .outline-search',
  '#workspace-panel .workspace-search',
  '#workspace-replace-bar',
  '.empty-state',
  '.statusbar',
  '#command-dialog',
  '#settings-dialog',
  '#shortcuts-dialog',
  '#print-dialog',
  '#table-dialog',
  '#csv-dialog',
  '#link-dialog',
  '#translate-dialog',
  '#batch-dialog',
  '#ai-dialog',
  '#ai-chat-panel',
  '#prompt-template-dialog',
  '#doc-template-dialog',
  '#history-dialog',
  '#lint-dialog',
  '#export-theme-dialog',
  '#batch-export-dialog',
  '#static-site-dialog',
  '#lan-share-dialog',
  '#image-rename-dialog',
  '#prompt-dialog',
  '#preview-toolbar',
  '#confirm-dialog',
  '#trial-dialog',
  '#presentation',
  '#focus-exit',
  '#lightbox',
  '#recent-menu',
  '#heading-menu',
  '#tts-bar',
  // 文档信息卡的标题：它自身是静态界面文案，动态内容在同级的 #frontmatter 里
  '#frontmatter-card h3',
  // 知识卡的标题是静态文案，动态内容在同级的 #knowledge-body 里
  '#knowledge-card h3',
  '#knowledge-graph-dialog',
] as const;

/**
 * 只翻译元素自身的静态属性、**不下探子树**的区域。
 *
 * 这些容器装着用户内容：标签页显示文件名、大纲列显示标题、两个 pane 分别是
 * CodeMirror 与渲染出来的文档。把它们加进 CHROME_SELECTORS 会让
 * 一篇标题叫「保存」的文档在英文界面下被改成「Save」。
 */
const CHROME_ATTR_SELF_SELECTORS = [
  '#tabbar',
  '#outline-panel',
  '#outline',
  '#workspace-search-results',
  '#workspace-tree',
  '#divider',
  '.editor-pane',
  '.preview-pane',
] as const;

const TRANSLATED_ATTRS = ['title', 'aria-label', 'placeholder'] as const;

const originalText = new WeakMap<Text, string>();
const originalAttrs = new WeakMap<Element, Map<string, string>>();

function chromeRoots(root: ParentNode): Element[] {
  const roots: Element[] = [];
  for (const selector of CHROME_SELECTORS) {
    for (const element of root.querySelectorAll(selector)) roots.push(element);
  }
  return roots;
}

/** 翻译一个元素身上的静态属性；WeakMap 记住原文，所以可以反复切换语言。 */
function translateAttributes(element: Element): void {
  const translations = originalAttrs.get(element) ?? new Map<string, string>();
  for (const attr of TRANSLATED_ATTRS) {
    const value = element.getAttribute(attr);
    if (value === null) continue;
    const original = translations.get(attr) ?? value;
    if (!translations.has(attr)) translations.set(attr, original);
    const translated = t(original);
    if (translated !== original) element.setAttribute(attr, translated);
    else if (value !== original) element.setAttribute(attr, original);
  }
  if (translations.size > 0) originalAttrs.set(element, translations);
}

/** 把界面区域的中文换成当前语言；切换语言后可重复调用。 */
export function translateStaticDom(root: ParentNode = document): void {
  for (const chrome of chromeRoots(root)) {
    const walker = document.createTreeWalker(chrome, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const text = node as Text;
      const parent = text.parentElement;
      if (
        parent === null ||
        parent.closest('script, style, textarea, [data-no-translate]') !== null
      ) {
        continue;
      }
      const raw = originalText.get(text) ?? text.nodeValue ?? '';
      if (!originalText.has(text)) originalText.set(text, raw);
      const trimmed = raw.trim();
      if (trimmed === '') continue;
      const translated = t(trimmed);
      if (translated === trimmed) {
        // 切回中文 / 没有译文时恢复原文，而不是停留在上一次的英文
        if (text.nodeValue !== raw) text.nodeValue = raw;
        continue;
      }
      text.nodeValue = raw.replace(trimmed, translated);
    }

    for (const element of [chrome, ...chrome.querySelectorAll('*')]) {
      if (element.closest('[data-no-translate]') !== null) continue;
      translateAttributes(element);
    }
  }
  for (const selector of CHROME_ATTR_SELF_SELECTORS) {
    for (const element of root.querySelectorAll(selector)) translateAttributes(element);
  }
  document.title = t('Mdleaf — Markdown 编辑器');
}
