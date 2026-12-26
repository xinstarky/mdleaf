# Mdleaf

**本地优先的开源 Markdown 工具链与 Windows 桌面编辑器。**

[简体中文](README.md) · [English](README.en.md) · [下载最新版](https://github.com/xinstarky/mdleaf/releases/latest) · [问题反馈](https://github.com/xinstarky/mdleaf/issues)

当前版本：**v1.0.46**　变更记录见 [CHANGELOG.md](CHANGELOG.md)。

Mdleaf 将可靠的 Markdown 编译内核、命令行工具与日常写作编辑器整合在同一套仓库中。无需账号或云端托管，即可在本地完成写作、知识整理、翻译、导出与发布。

## 核心亮点

- **一套内核，多个入口**：浏览器与桌面端共用编辑器，桌面端、CLI 和插件共享同一套 Markdown 处理管线。
- **安全默认**：原始 HTML 默认转义，链接经过协议白名单过滤；远程内容保护默认开启。
- **完整写作链路**：实时预览、知识管理、本地历史、双语导出、打印、AI 写作与静态站点发布均内置。
- **本地优先**：无账号、无遥测；只有在你主动操作或明确配置后，相关功能才会访问网络。

## 快速开始

### 使用桌面版

- 从 [GitHub Releases](https://github.com/xinstarky/mdleaf/releases/latest) 下载 Windows 安装包或便携版。
- 支持 Windows 10/11 x64；安装包会注册 `.md`、`.markdown` 和 `.mdx` 文件关联。
- 便携版不会写入文件关联，数据保存在同目录的 `mdleaf-data/` 中。
- 批量导出 PDF 需要本机安装 Edge 或 Chrome；Windows 11 通常已自带 Edge。

### 从源码运行

需要 Node.js >= 22.18 和 pnpm 12.26.0。运行桌面端还需要 Rust stable、[Tauri 2 依赖](https://tauri.app/start/prerequisites/)及 WebView2；打包安装程序需要 NSIS 工具链。

```bash
pnpm install
pnpm build

pnpm --filter @mdleaf/editor dev   # 浏览器开发预览
pnpm --filter @mdleaf/desktop dev  # Tauri 桌面开发窗口
```

### 使用 CLI

先在仓库根目录运行 `pnpm build`，再通过工作区脚本调用：

```bash
pnpm --filter @mdleaf/cli exec mdleaf html README.md --gfm --out docs/readme.html
pnpm --filter @mdleaf/cli exec mdleaf ast note.md --pretty
pnpm --filter @mdleaf/cli exec mdleaf lint notes/*.md --json
pnpm --filter @mdleaf/cli exec mdleaf fmt note.md --write
pnpm --filter @mdleaf/cli exec mdleaf check-links notes/*.md
```

`fmt` 只修复可安全自动处理的问题，不改动代码围栏内容，并保留 CRLF 与行尾硬换行。`check-links` 默认启用 GFM 与 `wikilink`，检查本地链接、图片、页内锚点和 `[[双链]]`。完整参数可运行 `mdleaf --help` 查看。

## 编辑器能力

### 写作与导航

- 基于 CodeMirror 6，提供编辑、分栏和预览三种视图；预览按顶层块增量更新并复用未变化的 DOM，支持 KaTeX 公式、Mermaid 图表、代码高亮与复制。
- 支持多标签、命令面板、专注模式、跨启动会话恢复、自动保存、最近文件、关闭确认，以及可筛选并跟随滚动位置的大纲。
- 状态栏显示字数、行数、任务完成度与写作目标；编辑区和预览区支持滚动同步。
- 输入 `:` 可触发片段补全；实时检查标题空格、空标题、层级跳跃、未闭合围栏、空链接、引用空格和连续空行，并可跳转定位。
- Frontmatter 可可视化编辑简单顶层字段（标题、标签、日期和自定义字段），并保留注释与未知字段；嵌套对象、多行字符串和锚点等复杂结构需在源码中编辑。表格支持增删行列、对齐和管道符转义，CSV 可转换为 GFM 表格。
- 内置周报、技术文档、读书笔记与论文模板，也支持自定义模板和 `{{变量}}`。本地历史会在停顿约 30 秒、手动保存及恢复前自动建立快照，每篇最多保留 30 条。

### 知识管理与工作区

- 支持 `[[双链]]` 跳转、frontmatter 与正文标签、反向链接，以及可导出为 SVG 的知识关系图。
- 桌面端可记住上次工作区，提供目录树、新建/重命名/删除、拖拽移动、外部修改自动重载、按正则/全词/文件名搜索及可取消的批量替换；取消或写入失败时会回滚已修改文件。
- 粘贴或拖入图片时，会保存到文档旁的 `assets/` 目录，处理重名并将大图转为 WebP；可在预览右键菜单中重命名并同步更新引用。

### 导出、发布与演示

- 可导出独立 HTML、Word（DOCX）和 EPUB 3；HTML 提供默认、暖纸阅读、深色演示三种模板及目录、页眉页脚和纸张选项。
- 应用内打印支持预览、指定打印机、静默打印或保存 PDF，并可设置纸张、方向、页边距、缩放、每张页数、页码范围、双面、份数、彩色/黑白、背景图形和页眉页脚。
- 可按工作区批量导出 HTML/PDF；批量 PDF 由本机 Edge 或 Chrome 的无头模式生成。
- 可将工作区发布为单目录静态站点，将双链转换为相对链接并内嵌本地图片，也可通过内置局域网服务分享；每次分享使用独立的临时访问令牌。
- 演示模式按分隔线分页，没有分隔线时按 H1/H2 分页；朗读（TTS）使用本机 Web Speech API 读取选区或全文。

### 翻译与 AI

- 可配置任意 OpenAI 兼容 API，包括 Base URL、Key、模型、目标语言和术语表；内置常用服务商预设，并在选择区下方提供当前服务的官网/控制台快速链接，支持获取模型列表。
- 支持翻译选区或全文、批量翻译标签页、缓存译文、在预览中对照原文与译文，以及导出双语静态 HTML。
- 主工具栏提供「AI 问答」入口，宽屏下问答面板停靠在编辑区右侧并让正文自动收窄，窄屏下切换为全屏侧栏；支持拖动调宽、引用编辑器选区、按服务商与具体模型匹配的官方思考开关/强度/预算、失败后原地重试，以及按文档保存在本机的可搜索对话历史。
- AI 写作复用同一配置，提供润色、改写、摘要、校对、续写、差异确认、文档问答侧栏和自定义提示词。
- 翻译与 AI 内容只会在你明确触发对应操作时发送；本地和私有网段服务可以不填写 API Key。桌面端的安全策略只允许 HTTPS，或 `localhost` / `127.0.0.1` 上的 HTTP 服务，其他明文地址会在请求前明确提示。

### 桌面集成与安全

- 内置浅色、深色、暖纸、青竹、深海、咖啡、樱花、海盐、暮紫、墨绿十套主题，支持跟随系统、高对比度适配、排版设置和自定义 CSS；导入 CSS 时会移除 `@import` 与外部 `url()` 等内容。
- 支持系统托盘、关闭到托盘、窗口置顶、单实例聚焦、文件关联和便携数据目录。
- 默认阻止主预览、译文预览、演示、历史版本、翻译/AI 对话框及 AI 问答加载远程资源；可在「设置 → 安全」中调整。桌面端 CSP 会额外禁止明文 HTTP 远程图片，具体边界见 [PRIVACY.md](PRIVACY.md)。
- 桌面端 AI、翻译与更新检查通过 Rust 原生网络层发出；渲染进程 CSP 的 `connect-src` 只允许应用自身，不直接连接外部地址。Windows API Key 以 DPAPI 密文保存在绑定服务来源的原生密钥库中，保存后不再回传渲染进程；加密失败时只保留在本次运行内存中，不再明文落盘。
- 工作区文件重命名时，本机历史版本和 AI 对话会随路径迁移；删除前会提示并清除对应记录。可在「设置 → 通用 → 本地数据」中统一清除已保存的历史版本、历史 AI 对话和翻译缓存。
- 仅在构建时设置 `MDLEAF_UPDATE_API_URL` 后启用版本更新。应用最多每 24 小时读取一次版本信息，不会自动下载或安装；下载与安装必须手动触发，并通过 ECDSA P-256 清单签名、SHA-256 与文件大小校验。

## 内核与扩展

`@mdleaf/core` 采用 `tokenizer → AST → transform → renderer → sanitizer` 管线，支持 CommonMark 0.31.2 与 GFM。官方插件包括 `container`、`heading-ids`、`toc`、`frontmatter`、`footnote`、`math`、`mermaid` 和 `wikilink`；其中 `standard()` 预设包含 `container`、`heading-ids`、`toc`、`frontmatter` 与 `footnote`。

```ts
import { createProcessor, gfm } from '@mdleaf/core';

const processor = createProcessor({ plugins: gfm() });
processor.toHtml('# 标题\n\n- [x] 任务\n');
```

默认配置会转义原始 HTML 并过滤 URL 协议；只有完全可信的内容才应使用 `html: 'allow'`。自定义插件的 `transform` 应保持幂等，因为增量解析可能对部分复用的树再次执行变换。插件挂点抛出的非内核错误默认会隔离到 `processor.diagnostics`，设置 `strict: true` 可改为立即失败。

`@mdleaf/core` 目前面向仓库内通过 `workspace:*` 使用，尚未作为独立 npm 包发布。

## 项目结构

```text
packages/core      @mdleaf/core      分词 → AST → transform → 渲染 → 消毒
packages/plugins   @mdleaf/plugins   官方插件
packages/cli       @mdleaf/cli       html / ast / lint / fmt / check-links
apps/editor        @mdleaf/editor    浏览器与桌面端共用的编辑器
apps/desktop       @mdleaf/desktop   Tauri 2 桌面壳
tooling/                             规范语料、护栏、基准、静态服务器与发布脚本
```

## 质量与兼容性

| 测试范围 | 当前结果 | 说明 |
| --- | ---: | --- |
| CommonMark 0.31.2 全量语料 | **652/652（100%）** | 精确一致 |
| GFM 模式（同一 CommonMark 语料） | 641/652 | 5 例来自 Autolinks，6 例来自 tagfilter |
| cmark-gfm `gfm-spec.txt` | 661/670 | 按上游语料与官方 runner 语义计分 |
| cmark-gfm `gfm-extensions.txt` | 23/30 | 按围栏标注逐例启用扩展 |

关闭 tagfilter 后，GFM 模式对 CommonMark 语料的结果为 647/652。GFM 官方语料按 cmark-gfm 上游 runner 语义计分，包括 `--no-normalize` 下要求精确相等。所有剩余失败及原因都记录在 [gfm-exclusions.json](tooling/test-utils/fixtures/gfm-exclusions.json)。这些结果不代表对 GitHub 生产环境的行为认证，且 `spec.txt` 基于 CommonMark **0.29**，剩余 Emphasis 差异来自版本不同。

规范跑测使用 `sanitize: false` 以便精确比较；实际使用默认启用消毒。内核内置 255 个命名实体，并非完整 HTML5 集合。

## 开发与发布

提交前请运行：

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm test:e2e
pnpm build
```

完整发布检查还包括 `check:specs`、`gfm:corpus`、`check:no-dom`、`check:unused`、`check:audit`、`check:notices`、`version:check`、Rust 格式化/Clippy/测试及 Windows 冒烟测试。CI 配置见 [.github/workflows/ci.yml](.github/workflows/ci.yml)，完整的版本、签名、打包、更新清单和发布步骤见 [docs/RELEASE.md](docs/RELEASE.md)。

桌面端与 NSIS 安装包可通过以下命令构建，完成后运行 `node tooling/sync-desktop.mjs` 同步根目录启动器：

```bash
pnpm --filter @mdleaf/desktop exec tauri build --bundles nsis
node tooling/sync-desktop.mjs
```

## 隐私与安全

Mdleaf 没有账号、遥测或使用统计，项目开发者不收集用户数据。所有可能产生网络请求的功能及其边界都记录在 [PRIVACY.md](PRIVACY.md)。安全漏洞请按 [SECURITY.md](SECURITY.md) 私下报告，不要直接公开利用细节。

## 开源许可

Mdleaf 以 [MIT License](LICENSE) 开源，所有功能均可使用，不存在计费、授权或功能限制。

第三方组件许可见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。CommonMark 与 GFM 规范语料来源见 [SPECSOURCES.json](tooling/test-utils/fixtures/SPECSOURCES.json)。
