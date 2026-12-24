# Mdleaf — 轻量 Markdown 编译器与编辑器

[English](README.en.md) · 中文

当前版本：**v1.0.16**，变更记录见 [CHANGELOG.md](CHANGELOG.md)。

Mdleaf 是一套以 MIT 许可证开源、本地优先的 Markdown 工具链：

- 零运行时依赖的 TypeScript Markdown 内核（支持 **CommonMark 0.31.2** 与 **GFM**）
- 官方插件、命令行工具（CLI）以及 Tauri 2 桌面编辑器（Windows，中英双语界面）
- 无需账号，不含遥测与使用统计，不收集用户数据
- 所有功能均可使用，不存在任何计费、授权或功能限制

项目地址：<https://github.com/xinstarky/mdleaf>

## 仓库结构

```text
packages/core      @mdleaf/core      内核（分词 → AST → transform → 渲染 → 消毒）
packages/plugins   @mdleaf/plugins   官方插件
packages/cli       @mdleaf/cli       Mdleaf 命令行（html / ast / lint / fmt / check-links）
apps/editor        @mdleaf/editor    双栏编辑器（浏览器与桌面共用同一份代码）
apps/desktop       @mdleaf/desktop   Tauri 2 桌面壳
tooling/                             语料跑测、无 DOM 护栏、基准测试、静态服务器与发布脚本
```

## 环境要求

- Node.js >= 22.18
- pnpm 12.26.0（可通过 `corepack enable` 或 `npm install -g pnpm@12.26.0` 安装）
- 桌面端：Rust stable 与 [Tauri 2 依赖](https://tauri.app/start/prerequisites/)；Windows 需要 WebView2（Windows 11 已自带），打包安装程序还需要 NSIS 工具链
- 批量导出 PDF（桌面端）：本机需安装 Edge 或 Chrome（Windows 11 通常自带 Edge）

## 快速开始

```bash
git clone https://github.com/xinstarky/mdleaf.git
cd mdleaf
pnpm install
pnpm build          # 按依赖顺序构建（core → plugins → cli/editor）
pnpm test           # 单元测试 + CommonMark 语料 + GFM 门禁
pnpm test:e2e       # Playwright 端到端测试（测试脚本会先重新构建编辑器）
pnpm typecheck
pnpm lint
pnpm version:check  # 检查各包、桌面配置与 README 中的版本号是否一致
```

其他脚本（`check:specs`、`check:no-dom`、`check:unused`、`check:audit`、`bench` 等）见根目录的 `package.json`。

## 使用示例

`@mdleaf/core` 目前只在仓库内部通过 `workspace:*` 引用；如果要在其他项目中使用，请先本地构建，或将其 vendor 到你的项目中。

```ts
import { createProcessor, gfm } from '@mdleaf/core';

const processor = createProcessor({ plugins: gfm() });
processor.toHtml('# 标题\n\n- [x] 任务\n');
```

官方插件：`container` / `heading-ids` / `toc` / `frontmatter` / `footnote` / `math` / `mermaid` / `wikilink`。其中 `standard()` 预设包含 `container` + `heading-ids` + `toc` + `frontmatter` + `footnote`，`math`、`mermaid`、`wikilink` 需要单独启用。默认采用安全策略：原始 HTML 会被转义，URL 会经过协议白名单过滤；只有完全可信的内容才应使用 `html: 'allow'`。

自定义插件需注意：`transform` 必须幂等，因为增量解析可能对一棵部分复用的树重复执行 `transform`（返回新树是最稳妥的写法）；插件挂点抛出的非内核错误默认被隔离并记入 `processor.diagnostics`，设置 `strict: true` 可改为 fail-fast。

CLI（在仓库内先运行 `pnpm build`，再使用 `pnpm --filter @mdleaf/cli exec mdleaf ...` 或 `node packages/cli/dist/cli.mjs ...`）：

```bash
mdleaf html README.md --gfm --out docs/
mdleaf html note.md --gfm --plugin container --plugin footnote --watch --out note.html
mdleaf ast note.md --pretty
mdleaf lint notes/*.md                 # 与编辑器相同的格式检查规则；有警告时退出码 1
mdleaf lint note.md --json             # 结构化输出，便于 CI 或脚本消费
mdleaf fmt note.md                     # 输出到标准输出；--write 原地写回；--check 仅检查
mdleaf check-links notes/*.md          # 检查本地链接、图片、页内锚点与 [[双链]]
cat note.md | mdleaf html --html allow --no-sanitize   # 仅限完全可信内容
```

使用 `--out` 时，单个输入会被当作文件名，多个输入则会被当作输出目录；`--plugin` 可以重复指定；`--html allow` 和 `--no-sanitize` 只能在内容完全可信时使用。`fmt` 只做可安全自动处理的修改（补全标题与引用后的空格、折叠连续空行、去首尾空行），不改动代码围栏内的内容并保留 CRLF 与行尾硬换行；`check-links` 默认启用 GFM 与 `wikilink`，并会在读取到的 Markdown 文件中检查 `#小节` 锚点。

## 编辑器功能

- **编辑与预览**：基于 CodeMirror 6，提供编辑、分栏、预览三种视图；预览按顶层块增量更新，并复用未变化的 DOM；支持 KaTeX 公式、Mermaid 图表、代码高亮与复制。
- **多标签与会话**：支持多标签编辑、命令面板、专注模式、跨启动会话恢复、自动保存、最近文件和关闭确认。
- **大纲与侧栏**：侧栏宽度可调，支持大纲跳转与筛选、滚动时大纲自动跟随当前小节、文档信息与知识卡片、编辑区与预览区滚动同步；状态栏显示字数、行数、任务清单与写作目标进度。
- **文档信息（Frontmatter）**：可视化编辑标题、标签、日期和自定义字段；保留注释与未知字段，写回时只产生最小 diff，并可撤销。
- **表格与 CSV**：可视化增删行列、逐列设置对齐方式、转义管道符；可将 CSV 文本转换为 GFM 表格插入文档，支持预览与撤销。
- **补全与检查**：输入 `:` 触发片段补全；实时检查标题空格、空标题、层级跳跃、未闭合围栏、空链接、引用空格与连续空行，问题以波浪线标出，并可跳转定位。
- **翻译与双语导出**：可配置任意 OpenAI 兼容 API（Base URL、Key、模型、目标语言、术语表），内置常用服务商预设，并支持获取模型列表；支持翻译选区或全文、批量翻译标签页、缓存译文、在预览中对照原文与译文，以及导出双语静态 HTML。只有在你明确触发翻译时才会发送内容；本地和私有网段服务可以不填 API Key。
- **AI 写作与文档问答**：复用同一份配置完成润色、改写、摘要、校对和续写，支持流式输出、查看差异后再确认替换、文档问答侧栏和自定义提示词模板；只有在你明确执行相应操作时才会发送内容。
- **本地历史版本**：在编辑停顿约 30 秒、手动保存以及恢复之前自动保存快照；每个文档最多保留 30 条，仅存储在本机 IndexedDB 中。
- **导出与打印**：支持导出独立 HTML（桌面端会内嵌本地图片），提供默认、暖纸阅读、深色演示三种模板，以及目录、页眉、页脚、纸张等选项；支持应用内打印预览与自绘打印窗口，可选择打印机静默打印或直接生成并保存 PDF，并提供纸张大小、方向、页边距、缩放、每张纸页数、页码范围、双面打印、多份排序、彩色/黑白、背景图形与页眉页脚等常规打印设置；也可导出 Word（DOCX）和 EPUB 3，并可按工作区批量导出 HTML/PDF（批量 PDF 由本机 Edge 或 Chrome 的无头模式生成）。
- **发布与分享**：可将工作区导出为单目录静态站点（双链转为相对链接，本地图片内嵌），并通过内置的局域网静态文件服务分享。
- **知识管理**：解析并跳转 `[[双链]]`，支持 frontmatter 标签与正文标签，侧栏提供标签与反向链接卡片，并可导出 SVG 格式的知识关系图。
- **图片处理**：粘贴或拖拽图片时自动保存到文档旁的 `assets/` 目录（文件名可读，重名自动去重，大图转为 WebP）；可在预览的右键菜单中重命名，并同步更新引用。
- **文档模板**：内置周报、技术文档、读书笔记和论文模板，也支持自定义模板与 `{{变量}}` 渲染。
- **演示与朗读**：演示模式按分隔线分页（没有分隔线时按 H1/H2 分页）并全屏放映；朗读（TTS）使用本机 Web Speech API 读出选区或全文。
- **文件夹工作区（桌面端）**：记住上次打开的工作区，支持目录树浏览、新建/重命名/删除/拖拽移动 Markdown 文件，检测外部修改并自动重新加载，还支持按正则、全词或文件名过滤搜索以及批量替换。
- **桌面集成**：常驻系统托盘，可选择关闭到托盘，支持窗口置顶、单实例聚焦、文件关联（`.md` / `.markdown` / `.mdx`）以及便携数据目录（`mdleaf-data/`）。
- **主题与自定义 CSS**：默认界面采用暖纸底色与低饱和叶绿强调色，强调自然纸感与克制的边框/阴影层级；内置浅色、深色、暖纸、青竹、深海、咖啡、樱花、海盐、暮紫、墨绿十套主题，并支持跟随系统、高对比度适配与排版设置；可导入自定义 CSS（应用前会移除 `@import`、外部 `url()` 等）。
- **远程内容保护**：默认禁止主预览、译文预览、演示、历史版本、翻译/AI 对话框和 AI 问答加载 `http://`、`https://` 及协议相对地址的资源，并在插入 DOM 前移除远程地址；可在「设置 → 安全」中按需关闭。桌面端 CSP 还会额外禁止明文 HTTP 远程图片。应用层保护与桌面端 CSP 是两层独立机制：关闭应用层保护后，桌面端仍禁止明文 `http://` 远程图片但允许 `https://` 远程图片；导出的文件始终保留原始的远程图片地址（见 [PRIVACY.md](PRIVACY.md)）。
- **可选版本更新**：仅当构建时设置了更新地址 `MDLEAF_UPDATE_API_URL` 时才启用。应用在启动时以及之后每 24 小时最多检查一次（只读取版本信息，不会自动下载或安装）；更新清单必须通过内嵌公钥的 ECDSA P-256 离线签名验证。发现新版本时会显示提示条，可在「设置 → 更新」中查看更新说明并手动触发下载，校验 SHA-256 后安装或替换便携版并重启；也可以忽略该版本或手动检查更新。

更多实现细节和完整变更记录请见 [CHANGELOG.md](CHANGELOG.md) 或源码。

## 测试与指标

- `pnpm test`：包含 134 个测试文件、1529 个用例，涵盖 CommonMark 全量比对、GFM 官方语料门禁、增量解析对比测试以及 CLI 的 lint / fmt / check-links；`pnpm test:e2e` 另外运行 38 条 Playwright 浏览器端到端流程。
- CommonMark 精确一致率为 **652/652（100%）**。启用 GFM 后为 641/652：其中 5 例来自 Autolinks（GFM 语义不同），6 例来自 tagfilter（九个原始标签的 `<` 被转义）；关闭 tagfilter 后恢复为 647/652，`gfm-spec.test.ts` 对每一例的归属都做了锁定。
- GFM 官方语料（`pnpm gfm:corpus`，`pnpm test` 也会运行）：`gfm-spec.txt` 为 **661/670**，`gfm-extensions.txt` 为 **23/30**。统计口径遵循 cmark-gfm 上游语料和官方 runner 的语义：恰好 32 个反引号才算开块、示例编号先自增再判断 `disabled`、`→` 两侧都替换为 TAB、`<IGNORE>` 视为通过、`--no-normalize` 要求精确相等、按围栏标注逐例启用扩展。这**并不**代表对 GitHub 生产环境的行为认证，而且 `spec.txt` 基于 CommonMark **0.29**（剩余 9 例 Emphasis 差异来自版本不同）。所有剩余失败及原因都记录在 `tooling/test-utils/fixtures/gfm-exclusions.json` 中。
- 内置 255 个命名实体（不是完整的 HTML5 集合）；规范跑测特意使用 `sanitize: false`。

## 开发与发布

- 仓库托管在 GitHub：<https://github.com/xinstarky/mdleaf>
- CI：`.github/workflows/ci.yml`（lint / typecheck / test / e2e / build / audit）
- 提交前请在本地运行 `pnpm lint`、`pnpm typecheck`、`pnpm test` 等检查
- 桌面端构建：`pnpm --filter @mdleaf/desktop exec tauri build --bundles nsis`
- 更新检查为可选功能，构建时通过环境变量 `MDLEAF_UPDATE_API_URL` 指定（必须使用域名 + HTTPS；未设置时，构建产物不启用更新检查）
- 完整的发布流程及可选更新发布流程见 [docs/RELEASE.md](docs/RELEASE.md)

## 隐私与安全

Mdleaf 是一款本地优先的桌面工具：没有账号，也没有遥测或使用统计，项目开发者不会收集任何用户数据。所有可能产生网络请求的功能都在 [PRIVACY.md](PRIVACY.md) 中说明，并且只会在你主动操作或明确配置后才会发送数据。安全漏洞请通过 GitHub 仓库私下报告，详见 [SECURITY.md](SECURITY.md)。

## 开源许可

Mdleaf 采用 [MIT License](LICENSE) 开源发布，可自由使用、修改与分发。

第三方组件许可证见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。CommonMark / GFM 规范语料来自 CommonMark 规范与 [github/cmark-gfm](https://github.com/github/cmark-gfm)（cmark-gfm 语料为 CC-BY-SA 4.0），来源见 [tooling/test-utils/fixtures/SPECSOURCES.json](tooling/test-utils/fixtures/SPECSOURCES.json)。
