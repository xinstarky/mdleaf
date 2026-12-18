# Mdleaf — 轻量 Markdown 编译器

[English](README.en.md) · 中文

当前版本：**v1.1.14** · 变更记录见 [CHANGELOG.md](CHANGELOG.md)。

零运行时依赖的 TypeScript Markdown 内核（**CommonMark 0.31.2** + **GFM**）+ 官方插件 + CLI + Tauri 2 桌面编辑器（Windows，中英双语界面）。架构为统一 AST 微内核 + 插件挂点。

## 仓库结构

```
packages/core      @mdleaf/core      内核（分词 → AST → transform → 渲染 → 消毒）
packages/plugins   @mdleaf/plugins   官方插件
packages/cli       @mdleaf/cli       Mdleaf 命令行（html / ast）
apps/editor        @mdleaf/editor    双栏编辑器（浏览器与桌面共用同一份代码）
apps/desktop       @mdleaf/desktop   Tauri 2 桌面壳
tooling/                             规范语料跑测、无 DOM 护栏、基准、静态服务器
```

## 环境要求

- Node.js >= 20
- pnpm 12.26.0（`corepack enable` 或 `npm install -g pnpm@12.26.0`）
- 桌面端：Rust stable 与 [Tauri 2 依赖](https://tauri.app/start/prerequisites/)；Windows 需要 WebView2（Windows 11 自带），打安装包还需要 NSIS 工具链

## 快速开始

以下构建步骤面向私有仓库的内部开发者（需要仓库访问权限）；对外用户从购买平台获取安装包或便携版，无需本地构建。当前仅提供 Windows 产物（NSIS 安装包与便携版 `mdleaf.exe`）。

```bash
git clone ssh://git@127.0.0.1:2222/xinstarky/mdleaf.git
cd mdleaf
pnpm install
pnpm build          # 按依赖顺序构建（core → plugins → cli/editor）
pnpm test           # 单元测试 + CommonMark 语料 + GFM 门禁
pnpm test:e2e       # Playwright 端到端测试（先构建编辑器）
pnpm typecheck
pnpm lint
pnpm version:check  # 校验各包、桌面配置与 README 的版本号
```

其余脚本（`check:specs`、`check:no-dom`、`check:unused`、`check:audit`、`bench` 等）见根目录 `package.json`。

## 使用示例

`@mdleaf/core` **尚未发布到 npm**，仅在 workspace 内以 `workspace:*` 使用；要在别处使用请先本地构建或 vendoring。

```ts
import { createProcessor, gfm } from '@mdleaf/core';

const processor = createProcessor({ plugins: gfm() });
processor.toHtml('# 标题\n\n- [x] 任务\n');
```

官方插件：`container` / `heading-ids` / `toc` / `frontmatter` / `footnote` / `math` / `mermaid`（另有 `standard()` 组合）。默认安全：原始 HTML 转义、URL 走协议白名单，只有完全可信的内容才使用 `html: 'allow'`。

CLI（在仓库内可先 `pnpm build`，再 `pnpm --filter @mdleaf/cli exec mdleaf ...` 或 `node packages/cli/dist/cli.mjs ...`）：

```bash
mdleaf html README.md --gfm --out docs/
mdleaf html note.md --gfm --plugin container --plugin footnote --watch --out note.html
mdleaf ast note.md --pretty
cat note.md | mdleaf html --html allow --no-sanitize   # 仅限完全可信内容
```

`--out` 单个输入时是文件名，多个输入时是目录；`--plugin` 可重复；`--html allow` 与 `--no-sanitize` 只在内容完全可信时使用。

## 编辑器功能概览

- **分栏实时预览**：编辑 / 分栏 / 预览三种视图，CodeMirror 6 编辑，预览按顶层块增量更新并复用未变 DOM；支持 KaTeX 公式、Mermaid 图表、代码高亮与复制。
- **多标签与会话恢复**：多标签编辑、命令面板、专注模式，跨启动恢复整个会话；自动保存、最近文件与关闭前确认。
- **大纲与同步**：大纲跳转、编辑/预览滚动同步、前置元数据面板；状态栏显示字数/行数、任务清单与写作目标进度。
- **表格编辑与 CSV 转表格**：可视化增删行列、逐列对齐、转义管道；把 CSV 文本转换为 GFM 表格并插入（可撤销、带实时预览）。
- **片段补全与 Markdown 检查**：输入 `:note`、`:table` 等触发片段补全；实时检查标题空格、空标题、层级跳跃、未闭合围栏、空链接、引用空格与连续空行，波浪线提示并可跳转。
- **翻译与双语导出**：配置 OpenAI 兼容 API（Base URL / Key / 模型 / 目标语言 / 术语表，内置主流服务商预设），支持选中或全文翻译、批量翻译标签页、预览区原文/译文对照，以及导出左右并排的双语静态 HTML；内容仅在明确触发翻译时发送。
- **AI 写作助手**：复用同一配置，支持润色、改写、摘要、校对与续写；结果可复制、新标签页打开、替换或插入。内容仅在明确执行动作时发送。
- **本地历史版本**：编辑停顿约 30 秒、手动保存与恢复前自动留存快照，每个文档最多 30 条，仅存本机 IndexedDB。
- **导出与打印**：导出独立 HTML（桌面端内嵌本地图片）、默认/暖纸阅读/深色演示主题模板、应用内打印预览与保存 PDF。
- **演示与朗读**：演示模式按分隔线或 H1/H2 分页全屏放映；TTS 朗读使用本机 Web Speech API 朗读选区或全文，支持暂停与停止。
- **文件夹工作区（桌面端）**：打开文件夹并记住上次工作区，按目录树浏览 Markdown 文本文件，支持工作区内全文搜索并跳转。
- **桌面集成**：系统托盘常驻、窗口置顶、单实例聚焦、文件关联（`.md` / `.markdown` / `.mdx`）与便携数据目录（`mdleaf-data/`）。
- **主题与自定义 CSS**：七套内置主题与排版设置；可在「设置 → 外观」导入自定义 CSS 叠加样式（应用前移除 `@import`、外部 `url()` 等）。
- **许可与激活**：首次同意试用后开始 14 天全功能试用，到期只读；许可面板支持激活、查看剩余天数与设备解绑/转移。

更多实现细节与完整变更见 [CHANGELOG.md](CHANGELOG.md) 或源码。

## 测试与指标

- `pnpm test`：单元测试 110 个测试文件、1367 个用例，含 CommonMark 全量比对、GFM 官方语料门禁与增量解析对比测试；`pnpm test:e2e` 另有 26 条 Playwright 浏览器端到端链路。
- CommonMark 精确一致率 **652/652（100%）**。开启 GFM 后为 641/652：5 例来自 Autolinks（GFM 语义不同），6 例来自 tagfilter（九个原始标签的 `<` 转义）；关闭 tagfilter 后为 647/652，`gfm-spec.test.ts` 逐例锁定该归属。
- GFM 官方语料（`pnpm gfm:corpus`，`pnpm test` 同跑）：`gfm-spec.txt` **661/670**，`gfm-extensions.txt` **23/30**。口径为 cmark-gfm 上游语料与官方 runner 语义：恰好 32 个反引号开块、示例编号先自增再判 `disabled`、`→` 两侧替换为 TAB、`<IGNORE>` 判过、`--no-normalize` 精确相等、逐例启用围栏标注的扩展；**不是** GitHub 生产环境的行为认证，且 `spec.txt` 基准为 CommonMark **0.29**（剩余 9 例 Emphasis 差异源于版本差）。剩余失败与原因登记在 `tooling/test-utils/fixtures/gfm-exclusions.json`。
- 内置 255 条命名实体（非 HTML5 全量）；规范跑测刻意使用 `sanitize: false`。

## 开发与发布

仓库托管在本机私有 Gitea，不依赖远程 CI；提交前在本地运行检查。发布时使用 `pnpm ship "说明"` 完成检查、构建、同步 `mdleaf.exe`、提交并推送 `main` 与版本标签到本地 Gitea，创建/更新本地 Release 并上传 NSIS 安装包、便携版 `mdleaf.exe` 等产物。完整流程与令牌配置见 [docs/RELEASE.md](docs/RELEASE.md)。

## 隐私与安全

Mdleaf 本地优先，无账号、遥测或使用统计；许可激活、远程图片与本地数据位置见 [PRIVACY.md](PRIVACY.md)。安全漏洞请通过项目主页 <https://github.com/xinstarky> 联系，详见 [SECURITY.md](SECURITY.md)。

## 许可与商业条款

Mdleaf 为**闭源专有商业软件**，采用**一次性买断**授权，详见 [LICENSE](LICENSE) 与 [docs/REFUND.md](docs/REFUND.md)。

- **授权**：一次性买断、永久授权，绑定一个购买邮箱；同一授权最多 **2 台设备**，可在设备间解绑 / 转移。
- **试用**：首次同意试用起 **14 天**全功能试用；到期后进入只读模式，激活后恢复完整功能。
- **更新**：现有功能更新**永久免费**。
- **退款**：购买后 **7 个自然日**内可无理由全额退款，退款后授权撤销。
- **限制**：禁止转售、出租、公开分享授权码或安装包，禁止逆向工程，不得移除版权与许可声明。
- **购买渠道**：即将公布（通过项目主页 <https://github.com/xinstarky> 联系）。

第三方组件许可证见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。CommonMark / GFM 规范语料来自 CommonMark 规范与 [github/cmark-gfm](https://github.com/github/cmark-gfm)（cmark-gfm 语料为 CC-BY-SA 4.0），来源见 [tooling/test-utils/fixtures/SPECSOURCES.json](tooling/test-utils/fixtures/SPECSOURCES.json)。