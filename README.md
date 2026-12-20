# Mdleaf — 轻量 Markdown 编译器

[English](README.en.md) · 中文

当前版本：**v1.2.0** · 变更记录见 [CHANGELOG.md](CHANGELOG.md)。

零运行时依赖的 TypeScript Markdown 内核（**CommonMark 0.31.2** + **GFM**）+ 官方插件 + CLI + Tauri 2 桌面编辑器（Windows，中英双语界面）。架构为统一 AST 微内核 + 插件挂点。

## 仓库结构

```
packages/core      @mdleaf/core      内核（分词 → AST → transform → 渲染 → 消毒）
packages/plugins   @mdleaf/plugins   官方插件
packages/cli       @mdleaf/cli       Mdleaf 命令行（html / ast）
apps/editor        @mdleaf/editor    双栏编辑器（浏览器与桌面共用同一份代码）
apps/desktop       @mdleaf/desktop   Tauri 2 桌面壳
tooling/                             规范语料跑测、无 DOM 护栏、基准、静态服务器、发布脚本与授权服务器
```

## 环境要求

- Node.js >= 22.18
- pnpm 12.26.0（`corepack enable` 或 `npm install -g pnpm@12.26.0`）
- 桌面端：Rust stable 与 [Tauri 2 依赖](https://tauri.app/start/prerequisites/)；Windows 需要 WebView2（Windows 11 自带），打安装包还需要 NSIS 工具链
- 批量导出 PDF（桌面端）：需要本机已安装 Edge 或 Chrome（Windows 11 通常自带 Edge）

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

官方插件：`container` / `heading-ids` / `toc` / `frontmatter` / `footnote` / `math` / `mermaid` / `wikilink`（`standard()` 组合为 `container` + `heading-ids` + `toc` + `frontmatter` + `footnote`；`math`、`mermaid`、`wikilink` 需单独启用）。默认安全：原始 HTML 转义、URL 走协议白名单，只有完全可信的内容才使用 `html: 'allow'`。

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
- **大纲、侧栏与同步**：可调宽侧栏与固定卡片（大纲、文档信息、知识）；大纲跳转与筛选、编辑/预览滚动同步；状态栏显示字数/行数、任务清单与写作目标进度。
- **文档信息（Frontmatter）**：可视化编辑标题、标签、日期与自定义字段，保留注释与未知字段，变更以最小 diff 写入并可撤销。
- **表格编辑与 CSV 转表格**：可视化增删行列、逐列对齐、转义管道；把 CSV 文本转换为 GFM 表格并插入（可撤销、带实时预览）。
- **片段补全与 Markdown 检查**：输入 `:note`、`:table` 等触发片段补全；实时检查标题空格、空标题、层级跳跃、未闭合围栏、空链接、引用空格与连续空行，波浪线提示并可跳转。
- **翻译与双语导出**：配置 OpenAI 兼容 API（Base URL / Key / 模型 / 目标语言 / 术语表，内置主流服务商预设并支持获取模型列表），支持选中或全文翻译、批量翻译标签页、译文缓存、预览区原文/译文对照，以及导出左右并排的双语静态 HTML；内容仅在明确触发翻译时发送。缺少 API Key、API 地址或模型时会弹窗提示，并可一键跳转到「设置 → 翻译与 AI」聚焦缺失项（本机与私有网段等本地服务免 API Key）。
- **AI 写作与文档问答**：复用同一配置提供润色、改写、摘要、校对与续写，支持流式输出、差异对比后确认替换、文档问答侧边栏及自定义提示词模板；内容仅在明确执行动作时发送。缺少服务配置时同样弹窗引导到对应设置项。
- **本地历史版本**：编辑停顿约 30 秒、手动保存与恢复前自动留存快照，每个文档最多 30 条，仅存本机 IndexedDB。
- **导出与打印**：导出独立 HTML（桌面端内嵌本地图片）、默认/暖纸阅读/深色演示主题模板与目录/页眉/页脚/纸张选项、应用内打印预览与保存 PDF、Word（DOCX）、EPUB 3，以及按工作区批量导出 HTML/PDF（PDF 由本机已安装的 Edge 或 Chrome 无头模式生成）。
- **发布与分享**：将工作区导出为单目录静态站点（双链转相对链接、本地图片内嵌），并通过内置局域网静态文件服务分享。
- **知识管理**：`[[双链]]` 解析与跳转、frontmatter 与正文标签、侧栏标签/反向链接卡片，以及可导出 SVG 的知识关系图。
- **图片处理**：粘贴或拖拽图片自动保存到文档旁 `assets/`（可读命名、重名去重、大图转 WebP 压缩），预览中右键重命名并同步文档引用。
- **文档模板**：内置周报、技术文档、读书笔记、论文模板，支持自定义模板与 `{{变量}}` 渲染。
- **演示与朗读**：演示模式按分隔线分页（文档中没有分隔线时回退为按 H1/H2 分页）全屏放映；TTS 朗读使用本机 Web Speech API 朗读选区或全文，支持暂停与停止。
- **文件夹工作区（桌面端）**：记住上次工作区，按目录树浏览与新建/重命名/删除/拖拽移动 Markdown 文件，检测外部修改并自动重载，支持高级搜索（正则/全词/文件名过滤）与批量替换。
- **桌面集成**：系统托盘常驻、可选关闭到托盘（默认关闭，可在设置中开启）、窗口置顶、单实例聚焦、文件关联（`.md` / `.markdown` / `.mdx`）与便携数据目录（`mdleaf-data/`）。
- **主题与自定义 CSS**：浅色、深色、暖纸、青竹、深海、咖啡、樱花、海盐、暮紫、墨绿十套内置主题及跟随系统，另含排版设置；可在「设置 → 外观」导入自定义 CSS 叠加样式（应用前移除 `@import`、外部 `url()` 等）。
- **远程内容保护**：默认阻止主预览、译文预览、演示模式、历史版本、翻译/AI 对话框与 AI 问答等界面渲染加载 `http://`、`https://` 与协议相对地址的资源（图片、媒体/嵌入元素、SVG 资源引用、链接 `ping`、表单远程 `action`/`formaction`、`link[imagesrcset]`、SVG `<script>` 资源引用与内联样式中的外部 `url()`/`@import`），在插入 DOM 前移除远程地址，避免打开不受信任文档或模型输出时泄露 IP 与阅读时间；可在「设置 → 安全」按需关闭。桌面端 CSP 额外禁止明文 HTTP 远程图片（即使关闭该开关也不加载），HTTPS 远程图片仍受开关控制。导出的 HTML / PDF / EPUB / 静态站点仍保留文档原始远程图片地址（见 [PRIVACY.md](PRIVACY.md)）。
- **许可与激活**：首次同意试用后开始 14 天全功能试用，到期只读；许可面板支持激活、查看剩余天数与设备解绑/转移。桌面端新激活绑定由本机硬件标识派生的设备标识，复制便携数据到其他机器不会继承授权与试用。许可锁定触发受保护功能时会弹窗提示，并可一键跳转到「设置 → 许可」。
- **版本更新**：启动时及每 24 小时最多检查一次更新清单（自动检查仅读取版本信息，不自动下载或安装）；清单须通过内嵌公钥的离线 ECDSA P-256 签名验证，未签名或被篡改的清单会被拒绝。发现新版本时显示提示条，可在「设置 → 更新」查看更新说明并点击「立即更新」在应用内下载、校验 SHA-256 后直接覆盖安装/替换便携版并重启（浏览器版仍提供安装包/便携版下载链接），也可忽略此版本或在命令面板手动检查。

更多实现细节与完整变更见 [CHANGELOG.md](CHANGELOG.md) 或源码。

## 测试与指标

- `pnpm test`：单元测试 134 个测试文件、1549 个用例，含 CommonMark 全量比对、GFM 官方语料门禁与增量解析对比测试；`pnpm test:e2e` 另有 39 条 Playwright 浏览器端到端链路。
- CommonMark 精确一致率 **652/652（100%）**。开启 GFM 后为 641/652：5 例来自 Autolinks（GFM 语义不同），6 例来自 tagfilter（九个原始标签的 `<` 转义）；关闭 tagfilter 后为 647/652，`gfm-spec.test.ts` 逐例锁定该归属。
- GFM 官方语料（`pnpm gfm:corpus`，`pnpm test` 同跑）：`gfm-spec.txt` **661/670**，`gfm-extensions.txt` **23/30**。口径为 cmark-gfm 上游语料与官方 runner 语义：恰好 32 个反引号开块、示例编号先自增再判 `disabled`、`→` 两侧替换为 TAB、`<IGNORE>` 判过、`--no-normalize` 精确相等、逐例启用围栏标注的扩展；**不是** GitHub 生产环境的行为认证，且 `spec.txt` 基准为 CommonMark **0.29**（剩余 9 例 Emphasis 差异源于版本差）。剩余失败与原因登记在 `tooling/test-utils/fixtures/gfm-exclusions.json`。
- 内置 255 条命名实体（非 HTML5 全量）；规范跑测刻意使用 `sanitize: false`。

## 开发与发布

仓库托管在本机私有 Gitea，并附带 Gitea Actions 工作流（`.gitea/workflows/ci.yml`，在支持 Actions 的 runner 上运行 lint / typecheck / test / build / audit 与 e2e）；本地提交前也应运行检查。授权服务地址必须在构建时通过环境变量 `MDLEAF_LICENSE_API_URL` 提供（正式发布须为域名 + HTTPS，不能是裸 IP；未设置时仅可做测试构建，`pnpm ship` 会拒绝构建；见 [tooling/license-server/README.md](tooling/license-server/README.md)）。发布时使用 `pnpm ship "说明"` 完成检查、构建、同步 `mdleaf.exe`、提交并推送 `main` 与版本标签到本地 Gitea，创建/更新本地 Release 并上传 NSIS 安装包、便携版 `mdleaf.exe` 等产物。完整流程与令牌配置见 [docs/RELEASE.md](docs/RELEASE.md)；授权服务器与发码/解绑/吊销工具见 [tooling/license-server/README.md](tooling/license-server/README.md)。授权签名私钥与更新清单签名私钥均只保存在仓库外（默认 `~/.config/mdleaf/license-keys/private.pem` 与 `~/.config/mdleaf/update-signing-key.pem`）。

## 隐私与安全

Mdleaf 本地优先，无账号、遥测或使用统计；许可激活、远程图片与本地数据位置见 [PRIVACY.md](PRIVACY.md)。安全漏洞请通过购买平台订单渠道联系开发者，详见 [SECURITY.md](SECURITY.md)。

## 许可与商业条款

Mdleaf 为**闭源专有商业软件**，采用**一次性买断**授权，详见 [LICENSE](LICENSE) 与 [docs/REFUND.md](docs/REFUND.md)。

- **授权**：一次性买断、永久授权，绑定一个购买邮箱；同一授权最多 **2 台设备**，可在设备间解绑 / 转移。
- **试用**：首次同意试用起 **14 天**全功能试用；到期后进入只读模式，激活后恢复完整功能。
- **更新**：现有功能更新**永久免费**。
- **退款**：购买后 **7 个自然日**内可无理由全额退款，退款后授权撤销。
- **限制**：禁止转售、出租、公开分享授权码或安装包，禁止逆向工程，不得移除版权与许可声明。
- **购买渠道**：即将公布。

第三方组件许可证见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。CommonMark / GFM 规范语料来自 CommonMark 规范与 [github/cmark-gfm](https://github.com/github/cmark-gfm)（cmark-gfm 语料为 CC-BY-SA 4.0），来源见 [tooling/test-utils/fixtures/SPECSOURCES.json](tooling/test-utils/fixtures/SPECSOURCES.json)。
