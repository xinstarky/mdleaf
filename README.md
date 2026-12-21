# Mdleaf — 轻量 Markdown 编译器与编辑器

[English](README.en.md) · 中文

当前版本：**v1.0.0** · 变更记录见 [CHANGELOG.md](CHANGELOG.md)。

Mdleaf 是一套 MIT 开源、本地优先的 Markdown 工具链：

- 零运行时依赖的 TypeScript Markdown 内核（**CommonMark 0.31.2** + **GFM**）
- 官方插件集、命令行工具（CLI）与 Tauri 2 桌面编辑器（Windows，中英双语界面）
- 无账号体系、无遥测、无使用统计，不收集用户数据
- 所有功能开放使用，不包含任何计费、授权或功能限制

项目地址：<https://github.com/xinstarky/mdleaf>

## 仓库结构

```text
packages/core      @mdleaf/core      内核（分词 → AST → transform → 渲染 → 消毒）
packages/plugins   @mdleaf/plugins   官方插件
packages/cli       @mdleaf/cli       Mdleaf 命令行（html / ast）
apps/editor        @mdleaf/editor    双栏编辑器（浏览器与桌面共用同一份代码）
apps/desktop       @mdleaf/desktop   Tauri 2 桌面壳
tooling/                             语料跑测、无 DOM 护栏、基准、静态服务器与发布脚本
```

## 环境要求

- Node.js >= 22.18
- pnpm 12.26.0（`corepack enable` 或 `npm install -g pnpm@12.26.0`）
- 桌面端：Rust stable 与 [Tauri 2 依赖](https://tauri.app/start/prerequisites/)；Windows 需要 WebView2（Windows 11 自带），打包安装程序还需要 NSIS 工具链
- 批量导出 PDF（桌面端）：需要本机已安装 Edge 或 Chrome（Windows 11 通常自带 Edge）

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
pnpm version:check  # 校验各包、桌面配置与 README 的版本号
```

其他脚本（`check:specs`、`check:no-dom`、`check:unused`、`check:audit`、`bench` 等）见根目录 `package.json`。

## 使用示例

`@mdleaf/core` 目前仅在 workspace 内以 `workspace:*` 使用；要在别处使用请先本地构建或 vendoring。

```ts
import { createProcessor, gfm } from '@mdleaf/core';

const processor = createProcessor({ plugins: gfm() });
processor.toHtml('# 标题\n\n- [x] 任务\n');
```

官方插件：`container` / `heading-ids` / `toc` / `frontmatter` / `footnote` / `math` / `mermaid` / `wikilink`。`standard()` 组合包含 `container` + `heading-ids` + `toc` + `frontmatter` + `footnote`；`math`、`mermaid`、`wikilink` 需单独启用。默认安全策略：原始 HTML 转义、URL 走协议白名单；仅对完全可信的内容使用 `html: 'allow'`。

CLI（在仓库内先 `pnpm build`，再 `pnpm --filter @mdleaf/cli exec mdleaf ...` 或 `node packages/cli/dist/cli.mjs ...`）：

```bash
mdleaf html README.md --gfm --out docs/
mdleaf html note.md --gfm --plugin container --plugin footnote --watch --out note.html
mdleaf ast note.md --pretty
cat note.md | mdleaf html --html allow --no-sanitize   # 仅限完全可信内容
```

`--out` 单个输入时是文件名，多个输入时是目录；`--plugin` 可重复；`--html allow` 与 `--no-sanitize` 只在内容完全可信时使用。

## 编辑器功能

- **编辑与预览**：CodeMirror 6 编辑，编辑 / 分栏 / 预览三种视图；预览按顶层块增量更新并复用未变 DOM；支持 KaTeX 公式、Mermaid 图表、代码高亮与复制。
- **多标签与会话**：多标签编辑、命令面板、专注模式、跨启动会话恢复、自动保存、最近文件与关闭确认。
- **大纲与侧栏**：可调宽侧栏、大纲跳转与筛选、文档信息与知识卡片、编辑/预览滚动同步；状态栏显示字数/行数、任务清单与写作目标进度。
- **文档信息（Frontmatter）**：可视化编辑标题、标签、日期与自定义字段，保留注释和未知字段，最小 diff 写回并可撤销。
- **表格与 CSV**：可视化增删行列、逐列对齐、管道转义；CSV 文本转 GFM 表格并插入（可撤销、带预览）。
- **补全与检查**：`:` 触发片段补全；实时检查标题空格、空标题、层级跳跃、未闭合围栏、空链接、引用空格与连续空行，波浪线提示并可跳转。
- **翻译与双语导出**：可配置任意 OpenAI 兼容 API（Base URL / Key / 模型 / 目标语言 / 术语表，内置常用服务商预设并支持获取模型列表）；支持选中或全文翻译、批量翻译标签页、译文缓存、原文/译文对照和双语静态 HTML 导出。内容仅在用户明确触发翻译时发送；本地与私有网段服务可免 API Key。
- **AI 写作与文档问答**：复用同一配置进行润色、改写、摘要、校对、续写，支持流式输出、差异对比后确认替换、文档问答侧边栏与自定义提示词模板；内容仅在明确执行动作时发送。
- **本地历史版本**：编辑停顿约 30 秒、手动保存与恢复前自动保存快照，每个文档最多 30 条，仅存本机 IndexedDB。
- **导出与打印**：独立 HTML（桌面端内嵌本地图片）、默认 / 暖纸阅读 / 深色演示模板、目录 / 页眉 / 页脚 / 纸张选项、打印预览与保存 PDF、Word（DOCX）、EPUB 3，以及工作区批量导出 HTML/PDF（PDF 由本机 Edge 或 Chrome 无头模式生成）。
- **发布与分享**：工作区导出为单目录静态站点（双链转相对链接、本地图片内嵌），并通过内置局域网静态文件服务分享。
- **知识管理**：`[[双链]]` 解析与跳转、frontmatter 与正文标签、侧栏标签 / 反向链接卡片、可导出 SVG 的知识关系图。
- **图片处理**：粘贴或拖拽图片自动保存到文档旁 `assets/`（可读命名、重名去重、大图转 WebP），预览中右键重命名并同步引用。
- **文档模板**：内置周报、技术文档、读书笔记、论文模板，支持自定义模板与 `{{变量}}` 渲染。
- **演示与朗读**：演示模式按分隔线分页（无分隔线时按 H1/H2 分页）全屏放映；TTS 使用本机 Web Speech API 朗读选区或全文。
- **文件夹工作区（桌面端）**：记住上次工作区，目录树浏览与新建 / 重命名 / 删除 / 拖拽移动 Markdown 文件，检测外部修改并自动重载，支持正则 / 全词 / 文件名过滤搜索与批量替换。
- **桌面集成**：系统托盘常驻、可选关闭到托盘、窗口置顶、单实例聚焦、文件关联（`.md` / `.markdown` / `.mdx`）与便携数据目录（`mdleaf-data/`）。
- **主题与自定义 CSS**：浅色、深色、暖纸、青竹、深海、咖啡、樱花、海盐、暮紫、墨绿十套内置主题及跟随系统，另含排版设置；可导入自定义 CSS（应用前移除 `@import`、外部 `url()` 等）。
- **远程内容保护**：默认阻止主预览、译文预览、演示、历史版本、翻译 / AI 对话框与 AI 问答加载 `http://`、`https://` 与协议相对地址资源，在插入 DOM 前移除远程地址；可在「设置 → 安全」按需关闭。桌面端 CSP 额外禁止明文 HTTP 远程图片。导出物保留原始远程图片地址（见 [PRIVACY.md](PRIVACY.md)）。
- **可选版本更新**：仅当构建时设置了更新地址 `MDLEAF_UPDATE_API_URL` 才启用。启动时及每 24 小时最多检查一次（仅读取版本信息，不自动下载或安装）；清单须通过内嵌公钥的 ECDSA P-256 离线签名验证。发现新版本时显示提示条，可在「设置 → 更新」查看说明并手动触发下载，校验 SHA-256 后安装 / 替换便携版并重启，也可忽略版本或手动检查。

更多实现细节与完整变更见 [CHANGELOG.md](CHANGELOG.md) 或源码。

## 测试与指标

- `pnpm test`：单元测试 127 个测试文件、1456 个用例，含 CommonMark 全量比对、GFM 官方语料门禁与增量解析对比测试；`pnpm test:e2e` 另有 34 条 Playwright 浏览器端到端链路。
- CommonMark 精确一致率 **652/652（100%）**。开启 GFM 后为 641/652：5 例来自 Autolinks（GFM 语义不同），6 例来自 tagfilter（九个原始标签的 `<` 转义）；关闭 tagfilter 后为 647/652，`gfm-spec.test.ts` 逐例锁定该归属。
- GFM 官方语料（`pnpm gfm:corpus`，`pnpm test` 同跑）：`gfm-spec.txt` **661/670**，`gfm-extensions.txt` **23/30**。口径为 cmark-gfm 上游语料与官方 runner 语义：恰好 32 个反引号开块、示例编号先自增再判 `disabled`、`→` 两侧替换为 TAB、`<IGNORE>` 判过、`--no-normalize` 精确相等、逐例启用围栏标注的扩展；**不是** GitHub 生产环境的行为认证，且 `spec.txt` 基准为 CommonMark **0.29**（剩余 9 例 Emphasis 差异源于版本差）。剩余失败与原因登记在 `tooling/test-utils/fixtures/gfm-exclusions.json`。
- 内置 255 条命名实体（非 HTML5 全量）；规范跑测刻意使用 `sanitize: false`。

## 开发与发布

- 仓库托管在 GitHub：<https://github.com/xinstarky/mdleaf>
- CI：`.github/workflows/ci.yml`（lint / typecheck / test / e2e / build / audit）
- 提交前请在本地运行 `pnpm lint`、`pnpm typecheck`、`pnpm test` 等检查
- 桌面端构建：`pnpm --filter @mdleaf/desktop exec tauri build --bundles nsis`
- 更新检查为可选项，构建时通过环境变量 `MDLEAF_UPDATE_API_URL` 指定（须为域名 + HTTPS；未设置时构建产物不启用更新检查）
- 完整发布与可选更新发布流程见 [docs/RELEASE.md](docs/RELEASE.md)

## 隐私与安全

Mdleaf 是本地优先的桌面工具：无账号、无遥测、无使用统计，项目开发者不收集任何用户数据。所有可能产生网络请求的功能都在 [PRIVACY.md](PRIVACY.md) 中说明，且仅在用户主动操作或明确配置后才会发送数据。安全漏洞请通过 GitHub 仓库私下报告，详见 [SECURITY.md](SECURITY.md)。

## 开源许可

Mdleaf 采用 [MIT License](LICENSE) 开源发布，可自由使用、修改与分发。

第三方组件许可证见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。CommonMark / GFM 规范语料来自 CommonMark 规范与 [github/cmark-gfm](https://github.com/github/cmark-gfm)（cmark-gfm 语料为 CC-BY-SA 4.0），来源见 [tooling/test-utils/fixtures/SPECSOURCES.json](tooling/test-utils/fixtures/SPECSOURCES.json)。
