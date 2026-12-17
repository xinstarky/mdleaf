# Mdleaf — 轻量 Markdown 编译器

[English](README.en.md) · 中文

当前版本：**v1.0.0**（桌面端、编辑器与 CLI 同步），变更记录见 [CHANGELOG.md](CHANGELOG.md)。

零运行时依赖的 TypeScript Markdown 内核 + 官方插件 + CLI + 桌面编辑器。
语法基线是 **CommonMark 0.31.2**，常用扩展走 **GFM**，架构是**统一 AST 微内核 + 插件挂点**。
编辑器界面支持**中英双语**：默认跟随系统语言，可在「设置 → 界面语言」中切换，无需重启。

```
packages/core      @mdleaf/core      内核（分词 → AST → transform → 渲染 → 消毒）
packages/plugins   @mdleaf/plugins   官方插件（container / toc / heading-ids / frontmatter / footnote / math / mermaid）
packages/cli       @mdleaf/cli       Mdleaf 命令行（html / ast 两个子命令）
apps/editor        @mdleaf/editor    双栏编辑器（浏览器与桌面共用同一份代码）
apps/desktop       @mdleaf/desktop   Tauri 2 桌面壳
tooling/                            CommonMark / GFM 语料跑测、无 DOM 护栏、基准、静态服务器
```

## 环境要求

- **Node.js** >= 20
- **pnpm** 12.26.0（`corepack enable` 或 `npm install -g pnpm@12.26.0`）
- **桌面端**：Rust stable 与 [Tauri 2 依赖](https://tauri.app/start/prerequisites/)；Windows 需要 WebView2（Windows 11 自带），打安装包还需要 WiX/NSIS 工具链

## 快速开始

以下构建步骤面向私有仓库的内部开发者（需要仓库访问权限）；对外用户通过购买平台获取构建后的安装包 / 便携版，无需本地构建。
源码托管在本机私有 Gitea：Web 地址 <http://localhost:3000/xinstarky/mdleaf>，数据目录 `D:\gitea`。

```bash
git clone ssh://git@127.0.0.1:2222/xinstarky/mdleaf.git
cd mdleaf
pnpm install
pnpm build          # 按依赖顺序构建（core → plugins → cli/editor）
pnpm test           # 单元测试 + CommonMark 0.31.2 全量规范跑测 + GFM 语料门禁
pnpm check:specs    # 离线校验规范语料固件的 sha256 指纹
pnpm test:e2e       # Playwright 浏览器端到端测试（先构建编辑器）
pnpm typecheck      # 全部包
pnpm lint           # Biome：格式 + lint
pnpm check:no-dom   # 内核与插件不得出现 DOM / Node 全局
pnpm check:unused   # knip：未使用的文件 / 导出 / 依赖
pnpm check:audit    # 依赖漏洞审计（使用 npm 官方源）
pnpm bench          # 性能基准；MDLEAF_BENCH_GATE=1 超预算退出，MDLEAF_BENCH_QUICK=1 减少样本
pnpm version:check  # 校验各包、桌面配置与 README 的版本号
```

源码托管在本机私有 Gitea 仓库（仅内部开发使用，不对外公开源码；Web 地址 <http://localhost:3000/xinstarky/mdleaf>，数据目录 `D:\gitea`）。本机不依赖远程 CI 或自动发布：提交前在本地运行上述检查，发布时使用本地 `pnpm ship "说明"` 完成检查、构建、同步根目录 `mdleaf.exe`、提交并推送到本地 Gitea `origin` 与版本标签，推送后创建/更新本地 Gitea Release 并上传构建产物（`--skip-build` 跳过桌面构建与附件上传，仍更新 Release 说明）；令牌配置见 [docs/RELEASE.md](docs/RELEASE.md)，也可手动执行 `pnpm release:gitea --tag vX.Y.Z`。

> 商业版通过购买平台交付构建后的 Windows 安装包（NSIS / MSI）与便携版 `mdleaf.exe`，不对外发布源码，
> 也不提供公开的 Release 下载。购买渠道：即将公布（通过项目主页 <https://github.com/xinstarky> 联系）。
>
> **当前仅提供 Windows 产物**；macOS 与 Linux 不在首发范围内，
> 范围与产物清单见 [docs/RELEASE.md](docs/RELEASE.md)。

下面的示例是**仓库内用法**：`@mdleaf/core` 目前只在 workspace 里以 `workspace:*` 链接使用，
**尚未发布到 npm**，`npm install @mdleaf/core` 拿不到包。要在别处使用，请先本地构建或 vendoring。

```ts
import { createProcessor, gfm } from '@mdleaf/core';

const processor = createProcessor({ plugins: gfm() });
processor.toHtml('# 标题\n\n- [x] 任务\n');
```

> 默认安全：原始 HTML 转义、URL 走协议白名单；只有完全可信的内容才使用 `html: 'allow'`
> 或 CLI 的 `--no-sanitize`。

## 内核设计

管线固定为五段，每段都能被插件接管：

```
源码 ──块级分词──┐
                ├─ AST ──transform── 消毒 pass ──渲染器── HTML
源码 ──行内分词──┘
```

- **块级**：容器续行 + 懒续行 + 空行规则严格按 CommonMark；引用式定义在块级阶段提取，**行内解析推迟到全文档块级完成之后**，因此定义可以写在引用之后。
- **行内**：方括号栈 + 分隔符栈两阶段。强调用 cmark 的 `openers_bottom`（按 规则名 + `origCount % 3` + canOpen 建键），最坏情况仍是线性；链接标签与强调内部各自成子链表，所以 `[*a*](/u)`、`*<a>*` 都能正确嵌套。
- **仲裁**：规则不回溯。数值优先级降序 + 注册顺序升序，首个匹配生效；触发字符派发表避免插件误吞核心语法；游标不推进会抛 `TokenizerStallError`，嵌套超限抛 `NestingLimitError`。
- **位置契约**：`line`/`column` 从 1 开始（按 UTF-16 单元），`offset` 从 0 开始且**指向未改写的原始源码**（CRLF 算 2 个单元，`\0` → U+FFFD 是 1:1 替换）。区间半开 `[start, end)`，子节点始终包含在父节点内。Tab 按 4 列折算，消耗到 Tab 中间时用 `pad` 补回剩余列数，所以代码块内容里的列位置不会漂。
- **消毒**：两层。AST pass 清掉不允许的 URL 协议并打 `data.urlBlocked`，渲染器再按标签属性白名单过滤 `data.hProperties`（`on*` 一律拒绝）。原始 HTML **默认转义**，`html: 'allow'` 才透传。协议判定前先剥 ASCII 空白与 C0 控制字符，`java\tscript:` 这类绕过无效。
- **URL 编码**：与 cmark 的 `houdini` 安全集一致，`&` → `&amp;`、`'` → `&#x27;`、空格 → `%20`，非 ASCII 手工转 UTF-8 百分号编码。

## 插件 API

一个插件通过一组可选字段提供挂点，全部是数据，不需要继承或注册回调：

| 挂点 | 作用 |
| --- | --- |
| `blockRules` | 新增块级语法（容器 / 叶子 / 改写当前块） |
| `inlineRules` | 新增行内语法，按首字符派发 |
| `delimiterRules` | 参与分隔符配对（强调类语法，含 flanking 判定） |
| `inlinePostProcess` | AST 建好后逐节点后处理（GFM 裸 URL 自动链接就走这里） |
| `transforms` | 整树改写（编号、锚点、脚注汇总） |
| `renderers` | 按节点类型接管输出 |
| `sanitize` | 增量放行属性 / 协议（只加不减） |
| `requires` / `conflicts` | 依赖与互斥，注册期校验 |
| `restoreEnv` | 增量解析时按保留区子树重建插件自己的解析环境（登记定义） |
| `incrementalKeys` | 声明参与「定义集合指纹」的 `env` 命名空间，集合变化时内核自动退回全量 |
| `setup` | 冻结前钩子，可返回 teardown，`processor.dispose()` 调用 |

最小例子——给 `:::note` 加提示块：

```ts
import { PRIORITY } from '@mdleaf/core';
import type { BlockRule, ParentNode, Plugin, RendererMap } from '@mdleaf/core';

const rule: BlockRule = {
  name: 'note',
  priority: PRIORITY.PLUGIN_BLOCK,
  trigger: ':',
  interruptsParagraph: true,
  tryStart(ctx) {
    const rest = ctx.cursor.rest();
    if (!rest.startsWith(':::')) return null;
    const kind = rest.slice(3).trim();
    const node = ctx.createNode('note', { kind, children: [] });
    return {
      mode: 'container',
      node: node as ParentNode,
      consumed: { chars: rest.length },
      continue: (c) =>
        c.cursor.rest().trim() === ':::'
          ? { kind: 'close', consumed: { chars: c.cursor.rest().length } }
          : { kind: 'match' },
    };
  },
};

const renderers: RendererMap = {
  note: (node, ctx) =>
    `<aside class="note">${ctx.renderChildren(node as ParentNode)}</aside>\n`,
};

export const note: Plugin = { name: 'note', blockRules: [rule], renderers };
```

节点类型注册表是开放的，插件可以声明合并：

```ts
import type { ParentNode } from '@mdleaf/core';

declare module '@mdleaf/core' {
  interface NodeTypeMap { note: ParentNode }
}
```

## 增量解析

编辑器连续输入不必整篇重来：`processor.parseIncremental(src, { start, oldEnd })` 复用上一次的顶层块，
只重解析从最近一个干净断行处开始的尾部，`processor.incrementalStats` 给出复用与回退次数。

- 断点取「第一个与改动相交的块」再往前一块：改动可能吃掉块间的换行，前一块会懒续行接上后面内容。
- 尾部比保留区大过 60% 时直接走全量——增量此时只是多付一遍位置平移。
- 前缀必须逐字相同；引用式定义与脚注定义是全文档依赖，定义集合一变就退回全量。
- 164k 字符文档在末尾连续输入：全量约 90 ms/次，增量约 12 ms/次（约 8×）；在文档中部改则与全量持平。
- 正确性由 700 轮随机编辑的对比测试守着：增量结果必须与整篇解析逐字相同。**前提是插件的 transform 幂等**——增量路径会复用上一轮的顶层节点对象并再次执行 transform，所以「相对当前状态再改一点」的写法（例如给每个 text 追加标记）会在增量里叠加，与整篇结果不同。内核不检测这件事，只把契约写在 `Transform` 的类型注释与 `processor.run()` 上，并用两条用例（core 与 plugins 各一条非幂等 transform）锁定这个可见后果。返回新树（`Transform` 允许 `=> Root`）的写法天然幂等。

## 健壮性与错误处理

- **渲染深度护栏**：`maxNesting` 只管块级容器，行内结构（嵌套强调、嵌套链接）不受它约束。
  渲染递归另有独立上限（默认 2048 个节点深度，随 `maxNesting` 放大、硬夹 3000），并在入口处把
  调用栈溢出统一翻译成 `NestingLimitError`——它属于 `MdError` 家族，上层可以识别并给出降级提示，
  不会漏出裸 `RangeError`。实测合法深度（500 层引用、300 层强调、CommonMark 全部用例）都远低于该上限。
- **插件挂点错误隔离**：`setup` / 行内规则 / transform / 渲染器 / inlinePostProcess 抛出非内核错误（不是 `MdError` / `RangeError` / `TypeError`）时，
  默认（`strict: false`）只跳过该挂点并写一条 `severity: 'error'` 诊断（可从 `processor.diagnostics` 读取），
  渲染继续——渲染器出错时降级为透传子节点，丢的是那一个节点的样式而不是整页内容。
  需要 fail-fast 时传 `createProcessor({ strict: true })`。内核自身的护栏错误
  （`NestingLimitError` / `MissingRendererError` / `PluginShapeError` 等）在 strict 与非 strict 两种模式下都原样抛出，不会被吞。
- **引用定义提取是线性的**：一个段落里的连续定义只拼接一次文本、按绝对偏移推进；
  此前每条定义都重新拼到段尾，8000 条连续定义要几秒（`guards.test.ts` 有 1500 ms 的时间断言钉住）。
- **合成块不参与增量记账**：插件合成的顶层块（如脚注小节）带 `data.synthetic`，
  `validateTree` 对它的子树豁免「子 ⊆ 父」与同级排序（子节点保留真实源码区间），
  增量解析也不会复用它——每次由 transform 重建，于是一次编辑不会攒出两个小节。

## 官方插件

```ts
import { createProcessor } from '@mdleaf/core';
import { container, headingIds, toc, frontmatter, footnote, math, mermaid, standard } from '@mdleaf/plugins';

createProcessor({ plugins: [...standard(), math(), mermaid()] });
```

- `container()` — `:::note 标题` 提示块，支持嵌套与任意块级内容。
- `headingIds()` — GitHub 风格锚点，中文保留，重名追加 `-1`。
- `toc()` — `[[toc]]` 输出嵌套目录；`extractOutline(tree)` 给编辑器侧栏用。
- `frontmatter()` — 吞掉文档开头的 `---` / `+++`，`extractFrontmatter(tree).fields` 读扁平键值（不解析嵌套 YAML，零依赖约束）。
- `footnote()` — `[^1]: 定义` + 正文 `[^1]`，按引用顺序编号并汇总到文末；`text![^1]` 这种「感叹号紧贴引用」也成立（`!` 保留为字面字符，普通图片语法不受影响）；同一条脚注被多次引用时引用点 id 依次为 `fnref-<label>`、`-2`、`-3`，定义侧对应多个回链；锚点走与内核渲染同一套百分号编码（`#fn-%22%3E…`），label 含 `<`、`"` 时不会退化成 HTML 实体形式。
- `math()` — `$…$` / `$$…$$`，输出带 `data-tex` 的节点，排版引擎由页面接 KaTeX 或覆盖渲染器完成。
- `mermaid()` — ` ```mermaid ` 变成 `<pre class="mermaid">`，页面引入 mermaid.js 即可出图。

## CLI

```bash
mdleaf html README.md --gfm --out docs/
mdleaf html note.md --gfm --plugin container --plugin footnote
mdleaf html note.md --watch --out note.html
mdleaf ast note.md --pretty
cat note.md | mdleaf html --html allow --no-sanitize
```

> 上面的示例假设 `mdleaf` 已在 PATH 中。在仓库内可先 `pnpm build`，再用
> `pnpm --filter @mdleaf/cli exec mdleaf ...` 调用，或直接运行 `node packages/cli/dist/cli.mjs ...`。

`--out` 单个输入时是文件名，多个输入时是目录。`--plugin` 可重复，接受官方插件名
（`container` / `heading-ids` / `toc` / `frontmatter` / `footnote` / `math` / `mermaid`）。
`--html allow` 与 `--no-sanitize` 只在内容完全可信时使用。`--watch` 监听输入文件并重新输出，
适合配合静态服务器做本地预览。

## 编辑器与桌面应用

### 本地运行与构建

```bash
pnpm --filter @mdleaf/editor build
node tooling/serve.mjs apps/editor 5173   # 浏览器打开 http://localhost:5173
pnpm --filter @mdleaf/desktop dev          # Tauri 开发窗口
pnpm --filter @mdleaf/desktop bundle       # 打安装包
pnpm desktop:build                         # Tauri release 构建并同步根目录 mdleaf.exe
pnpm ship "feat: 说明"                     # 检查 + 构建 + 同步 exe + 提交 + 推送本地 Gitea origin 与标签 + 创建/更新 Release 并上传产物
pnpm release:gitea --tag vX.Y.Z            # 手动创建/更新本地 Gitea Release 并上传产物（可加 --skip-assets）
pnpm --filter @mdleaf/desktop exec tauri build --bundles nsis,msi  # 本地打安装包
```

> 根目录的 `mdleaf.exe` 在 `.gitignore` 里，只作为本机启动器。`desktop:build` / `ship` 会先关闭检查：
> 如果应用正在运行，覆盖会失败，请先退出应用。`pnpm ship` 只允许在 `main` 分支执行；只改文档/脚本时可加 `--skip-build`。
>
> `pnpm ship "说明"` 推送到本地 Gitea 的 `origin`（`main` 与版本标签）后，会自动创建/更新本地私有 Gitea Release 并上传
> `mdleaf.exe`、`mdleaf-portable.html`、与当前版本对应的 NSIS/MSI 安装包、`LICENSE`、`THIRD-PARTY-NOTICES.md` 与 `SHA256SUMS.txt`；
> `--skip-build` 跳过桌面端构建与附件上传，仍更新 Release 说明，照常检查、同步 `mdleaf.exe`、提交与推送。Release 上传需要本机
> Gitea 访问令牌：在 Gitea 设置→应用创建 `write:repository` 令牌，保存到 `%USERPROFILE%\.config\mdleaf\gitea-token` 或设置环境变量
> `GITEA_TOKEN`（不要提交到仓库）；也可手动执行 `pnpm release:gitea --tag vX.Y.Z`（`--skip-assets` 只更新说明），详见
> [docs/RELEASE.md](docs/RELEASE.md)。面向用户的安装包与校验和通过购买平台交付，
> 不对外发布源码；需要安装包时按上方手工命令本地构建。

### 功能概览

- 自绘无边框标题栏与应用内菜单；窗口最小化 / 最大化 / 关闭 / 全屏（F11）。
- **多标签页**：Ctrl+T / Ctrl+W / Ctrl+Tab / Ctrl+1..9，关闭前确认，跨启动恢复整个会话。
- **命令面板**（Ctrl+Shift+P）可搜索全部菜单动作；**专注模式**（Ctrl+Shift+F）隐藏顶栏 / 标签栏 / 大纲 / 状态栏。
- 编辑 / 分栏 / 预览三种视图；CodeMirror 6 编辑器（行号、括号匹配、查找替换、Markdown 高亮）。
- 双栏实时预览（增量解析 + 顶层块级 DOM 复用）；预览任务复选框可直接勾选并回写源码。
- 大纲跳转（支持方向键与展开/折叠）、编辑/预览滚动同步、前置元数据面板。
- 富文本工具栏与快捷键（`Ctrl+B/I/E/K/X`、`Alt+1..6`、`Alt+U/O/Q`、`Tab`）。
- **表格可视化编辑**：工具栏表格按钮或命令面板，支持增删行列、逐列对齐、转义管道。
- **CSV 转表格**：编辑菜单「CSV 转表格…」或命令面板把 CSV 文本转换为 GFM Markdown 表格并插入光标处（有选区时替换选区，可撤销），支持引号字段、转义双引号、单元格内换行与实时预览。
- **片段补全与检查提示**：输入 `:note`、`:table` 等触发词时弹出 Markdown 片段补全（Enter / Tab 插入）；实时检查标题空格、空标题、标题层级跳跃、未闭合代码围栏、空链接、引用空格与连续空行，在编辑器内以波浪线提示并在悬停时显示原因，也可从编辑菜单「检查 Markdown…」查看结果并点击跳转。两项功能可在「设置 → 编辑」中分别开关。
- 原生剪切 / 复制 / 粘贴、代码高亮与复制、KaTeX 公式、Mermaid 图表。
- 拖入 Markdown 文档直接打开；图片粘贴/拖入（桌面端写入同目录 `assets/`）。
- 自动保存与会话恢复、最近文件、关闭前确认。
- **文件夹工作区（桌面端）**：通过「文件 → 打开文件夹…」选择目录并记住上次工作区，在左侧栏按目录树浏览其中的 Markdown 文件（`.md` / `.markdown` / `.mdx` / `.txt`），点击即可在标签页中打开；支持在工作区内全文搜索并跳转到匹配行，支持刷新与关闭。
- **翻译**：在「设置 → 翻译与 AI 服务」配置 OpenAI 兼容 API（Base URL / API Key / 模型 / 默认目标语言 / 术语表，内置最新主流服务商预设：DeepSeek / 通义千问 / Kimi / 智谱 GLM / OpenAI / Google Gemini / OpenRouter / Ollama，也可点击「自定义接口」接入任意 OpenAI 兼容端点，模型可从下拉选择也可自由输入）；术语表每行一条「原文=译文」，仅在翻译时作为术语约束发送；编辑菜单「翻译…」可翻译选中内容或全文，预览后复制、新标签页打开或替换编辑器内容；编辑菜单「批量翻译标签页…」可一次选择多个已打开的标签页按顺序批量翻译，并将每个译文在新标签页打开（不修改原稿件）；预览区可切换「原文 / 译文」只读对照，不改写源文件，译文过期时手动重新翻译，生成的译文会缓存在本机 localStorage 以便下次复用（地址、模型或术语表变化时自动失效）；预览工具栏「导出双语」、文件菜单「导出双语对照…」或命令面板可导出左右并排的原文与译文静态 HTML（沿用导出 CSP，不含脚本）。文档内容与术语表仅在用户明确触发翻译时发送到所配置端点，详见 [PRIVACY.md](PRIVACY.md)。
- **AI 写作助手**：复用同一 OpenAI 兼容配置，支持润色、改写、摘要、校对与续写五种动作；可从编辑器右键菜单或命令面板触发，结果可复制、新标签页打开、替换选区/全文或插入到光标后（可撤销）。内容仅在用户明确执行 AI 写作动作时发送到所配置端点，详见 [PRIVACY.md](PRIVACY.md)。
- **本地历史版本**：编辑停顿约 30 秒后自动留存快照，手动保存与恢复前也会各留一份；通过「文件 → 历史版本…」或命令面板查看、预览并恢复到历史版本（可 Ctrl+Z 撤销），每个文档最多保留 30 条，超出后自动淘汰最旧快照。快照只保存在本机 IndexedDB，不会上传。
- **分享为 GitHub Gist**：在「设置 → 分享与发布」配置 GitHub Token（仅保存在本机，需要 gist 权限）；通过文件菜单「分享为 Gist…」或命令面板编辑文件名与描述、选择公开或秘密 Gist，一次点击创建并打开或复制链接。文档内容、描述与 Token 仅在用户点击创建时发送到 `api.github.com`，详见 [PRIVACY.md](PRIVACY.md)。
- **导出主题 HTML**：通过文件菜单「导出主题 HTML…」或命令面板选择「默认（跟随系统）/ 暖纸阅读 / 深色演示」模板，导出带内联样式的单文件 HTML（沿用导出 CSP，不含脚本）；原有「导出 HTML…」/ Ctrl+Shift+E 行为不变。
- 导出独立 HTML（桌面端把本地图片内嵌为 data URL，生成可独立分发的单文件）；应用内打印预览（A4 纵向/横向、纸张随窗口自适应）与打印/保存为 PDF。
- **演示模式**：从「视图 → 开始演示」、命令面板或 F5 把当前文档按分隔线（`---` / `***` / `___`）或一级/二级标题分页，在当前窗口全屏放映；支持方向键、空格、PageUp/PageDown、Home/End 翻页，← / → 按钮与页码、进度条显示，Esc 或「退出演示」退出。
- **语音朗读（TTS）**：通过编辑菜单「朗读」或命令面板「朗读 / 停止朗读」使用本机 Web Speech API 朗读当前选区（没有选区时朗读全文），Markdown 标记、代码块与链接语法会先转成适合朗读的纯文本；底部悬浮控制条可暂停 / 继续或停止（命令面板同样提供「暂停 / 继续朗读」与「停止朗读」），切换标签、退出或关闭窗口时自动停止。语音合成在本机完成，详见 [PRIVACY.md](PRIVACY.md)。
- **窗口置顶（桌面端）**：在「设置 → 桌面窗口」开启「窗口置顶」，让 Mdleaf 窗口始终显示在其他窗口之上。
- **系统托盘常驻（桌面端）**：任务栏托盘常驻 Mdleaf 图标，左键点击托盘图标或托盘菜单「显示 Mdleaf」可恢复窗口，托盘菜单「退出」走既有退出确认流程；在「设置 → 桌面窗口」开启「关闭时最小化到托盘」后，点击窗口关闭按钮会隐藏到托盘而不退出应用，默认关闭保持原有退出确认行为。
- 七套主题（默认浅色/深色、暖纸、青竹、深海、咖啡与跟随系统）与排版设置（阅读宽度、阅读字号 14–22 px、阅读行高 1.4–2.4）；状态栏在有选区时显示选中部分的字数与行数，同时显示当前文档的任务清单完成进度与写作目标完成百分比（字数目标可在「设置 → 编辑」中配置，设为 0 关闭）。
- **自定义主题 CSS**：在「设置 → 外观」粘贴或导入 `.css` 文件，在当前内置主题之上叠加自定义样式（例如覆盖 `:root` 变量），实时生效并保存在本机；出于隐私与安全，应用前会移除 `@import`、外部 `url()`（仅保留 `data:image/` 与 `#` 片段）、`expression()` 与 `behavior:` / `-moz-binding:`，并在界面提示移除数量。自定义样式仅影响编辑器界面，导出 HTML 与打印不受影响；详见 [PRIVACY.md](PRIVACY.md)。

### 增量预览与滚动同步

预览的增量更新按顶层块的稳定 id 比较原始 HTML：没变的块原样保留，代码高亮、KaTeX 输出按源码缓存，Mermaid 仍在滚动到视口附近时才加载运行时。编辑器产物开启压缩（`main.js` 约 1.1 MB）；便携版约 8 MB，其中 Mermaid 12 运行时约占 5.8 MB。
滚动同步靠的是内核给出的源码位置：顶层块打上 `id`，光标偏移二分定位到块，再按块内在比例映射到 DOM。

### 文件读写与安全边界

桌面壳在 Tauri 里走原生文件对话框与读写：对话框由 Rust 侧弹出（`pick_open_path` / `pick_save_path`，前端不再持有 `dialog` 插件权限），文件命令为 `read_text` / `read_binary` / `write_text` / `write_binary`，另有 `open_external` 打开外链、`clipboard-manager` 读写剪贴板与原生 drag-drop 事件；浏览器里退回 File System Access API / 下载，代码同一份。

读写必须落在用户亲手授权过的范围内：用户在系统对话框里选中的文件本身恒被授权；若其父目录已存在（保存对话框的常态）直接授权该父目录为读写目录，只有父目录尚不存在、需要向上回溯时，回溯最多 4 层且落点必须在既有授权范围内，否则降级为仅授权该文件；盘根与用户主目录永远不会作为目录授权。拖放、命令行与文件关联入口只授权该文件本身，父目录仅只读（供文档引用相对图片）。授权清单保存在应用数据目录的 `authorized-folders.txt`，每类最多 64 条、按插入顺序淘汰最旧条目；载入时丢弃已不存在的路径与符号链接 / junction 条目。所有路径先 `canonicalize` 再按路径组件比较，写入在创建目录之前判授权、创建之后再按 canonical 结果复核；文件命令只接受白名单扩展名（Markdown / 文本 / HTML / 常见图片），保存对话框会自动补齐缺失的扩展名，文本上限 32 MB、二进制上限 20 MB。编辑器拼路径时剥掉 `.` / `..` 段，图片引用在解码前后都拒绝 `..`，本地图片 Blob 缓存按总字节 128 MB 上限淘汰最旧条目。

桌面端不再启用 Tauri 的 `asset` 协议，预览图片按需读取字节并转成 Blob URL，CSP 里只保留 `data:` / `blob:` / `https:` 图片源（`script-src 'self'`；开发态 `tooling/serve.mjs` 默认发送 `script-src 'self'; base-uri 'none'; form-action 'none'`，可用 `--no-csp` 或 `MDLEAF_SERVE_CSP=0` 关闭）。开启「允许原始 HTML」需要在确认框里二次确认（菜单与设置面板共用同一入口），取消时不改动设置与存储。导出的独立 HTML 自带 CSP `default-src 'none'`，禁止脚本执行，`style-src 'unsafe-inline'` 放行内联样式，并保留图片 / 字体源（`http:` 图片有意保留，见 [PRIVACY.md](PRIVACY.md)）；便携版 HTML 按逐脚本 sha256 哈希放行自身两段内联脚本，`script-src` 不使用 `'unsafe-inline'`（`style-src` 仍保留 `'unsafe-inline'` 以支持内联样式）。

### 便携模式与会话

桌面端默认是便携模式：WebView2 的用户数据（主题、设置、草稿、最近文件与浏览器缓存）存放在 exe 同目录的 `mdleaf-data/`，只有文档本身会写到用户选择的路径；如果该位置不可写（例如安装到了 Program Files），会自动回退到系统默认的 `%LOCALAPPDATA%`。首次以新版本启动时会把旧位置 `%LOCALAPPDATA%\dev.mdleaf.editor` 的配置复制到便携目录（跳过 WebView2 缓存目录），复制失败不写迁移标记，下次启动重试。
会话存放在 IndexedDB：所有标签页的正文、文件路径、文件名、脏状态、光标与滚动位置都会保存，重启后完整恢复；旧版单文档草稿会自动迁移成一个标签页。IndexedDB 不可用时回退到 localStorage（仅限较小会话）。标签页切换会复用 CodeMirror 的撤销历史，不会因为切走再切回而丢失。

### 窗口与系统集成

桌面壳注册了单实例与窗口状态插件：第二次启动会聚焦已有窗口并把 `.md` 路径转交给它；窗口位置、大小、最大化与全屏状态跨启动保留。安装包在 Windows 上注册 `.md` / `.markdown` / `.mdx` 文件关联；macOS 上 Finder 双击通过 `RunEvent::Opened` 转交前端打开。

### 应用菜单

桌面窗口关闭原生装饰，顶部改为自绘标题栏：品牌、文件名、应用菜单与最小化/最大化/关闭按钮在同一行，空白区域可拖动窗口，窗口主题跟随页面深浅色。应用菜单与网页共用同一套动作函数：

- 文件：新建 Ctrl+N、打开 Ctrl+O、保存 Ctrl+S、另存为 Ctrl+Shift+S、导出 HTML Ctrl+Shift+E、打印预览/PDF Ctrl+P、退出 Ctrl+Q（退出前会确认未保存改动，网页端隐藏退出项）
- 编辑：撤销/重做/全选、剪切/复制/粘贴、查找 Ctrl+F、替换 Ctrl+H
- 格式：加粗、斜体、行内代码、删除线、链接，标题 1–6，无序/有序列表与引用
- 视图：大纲 / 滚动同步 / GFM / 数学公式 / Mermaid / 允许原始 HTML（勾选状态跟设置同步）、编辑/分栏/预览 Ctrl+Shift+1/2/3、全屏 F11、切换深浅色 Ctrl+Shift+L、设置 Ctrl+,、快捷键 Ctrl+/
- 系统窗口关闭按钮仍由 Rust 侧拦截并发出 `close-requested`，前端确认未保存改动后再调用 `quit_app`

菜单 id → 动作的映射在 `apps/editor/src/menu.ts`，有单测覆盖。工具栏在桌面与网页下保持一致，应用菜单只是同一批动作的另一入口。

编辑器 UI 编排保留在 `apps/editor/src/main.ts`；DOM 元素注册、标签栏、大纲、状态栏、命令面板、剪贴板、图片工具、打印预览、三个对话框、菜单、快捷键、窗口控制与分栏拖拽已拆成独立模块（`dom.ts` / `tab-view.ts` / `outline-view.ts` / `status-bar.ts` / `command-palette.ts` / `clipboard.ts` / `image-tools.ts` / `print-preview.ts` / `confirm-dialog.ts` / `link-dialog.ts` / `table-editor.ts` / `menu-controller.ts` / `shortcuts.ts` / `window-controls.ts` / `split-drag.ts`），各自带单元测试。

### 安装包与图标

> 安装包与便携版改为本地构建：使用下方 `tauri build --bundles nsis,msi` 生成 NSIS / MSI 安装包，
> 根目录 `mdleaf.exe` 为便携版；`SHA256SUMS.txt` 在本地对最终产物生成。产物仅作内部留存与购买平台交付，
> 不公开源码；签名与检查清单见 [docs/RELEASE.md](docs/RELEASE.md)。
>
> 本地打安装包时 Tauri 要从 GitHub 下载 WiX/NSIS 工具链。本机若访问不了 github.com 的 release 资产，`tauri build` 会在下载阶段 `timeout: global` 失败；
> 此时 release 可执行文件 `apps/desktop/src-tauri/target/release/mdleaf-desktop.exe` 仍然正常产出，可直接运行，换一台网络可达的机器重跑 `bundle` 即可拿到安装包。
> 图标已生成在 `apps/desktop/src-tauri/icons/`，源图是 `apps/desktop/assets/icon.png`（`pnpm --filter @mdleaf/desktop icons` 重新生成）。

## 测试与已知偏差

- `pnpm test`：完整单元测试（当前 87 个测试文件、989 个用例），含 652 条 CommonMark 0.31.2 规范逐条比对、GFM 官方语料门禁（`gfm-official.test.ts`）、随机测试与增量解析对比测试（都是固定种子、可复现），以及编辑器文本操作、菜单路由、编辑区间推导、预览局部更新 / 装饰缓存、会话存储与迁移、表格与对话框、设置迁移、大纲、统计、标签栏、命令面板、状态栏、剪贴板、图片工具、打印预览、菜单/快捷键/窗口/分栏、桌面桥接、DOM 契约与 HTML 导出的单元测试；另有病态链接输入的时间护栏。
- `pnpm test:e2e`：Playwright + Chromium，共 19 条真实浏览器链路：`e2e/editor.spec.ts` 的 7 条编辑器链路（编辑 → 预览 / 状态栏 / 脏标记同步更新、命令面板新建标签页与切换视图、编辑区与预览区滚动同步、Mermaid 渲染为 SVG、界面语言切到英文并在刷新后保持、设置弹窗按分类切换面板并支持键盘导航、刷新后从会话恢复编辑内容），`e2e/autosave-spellcheck.spec.ts` 的 5 条自动保存与拼写检查链路（拼写检查开关持久化并在标签切换后保持、自动保存防抖写入并在切换标签前补写待保存内容、关闭自动保存取消已排队的写入、慢速保存期间的修改在保存结束后补写、刷新后恢复文件句柄并继续自动保存），`e2e/license.spec.ts` 的 3 条许可链路（试用到期显示只读横幅并拦截编辑、新建与保存，且许可面板显示已结束；试用期内不显示横幅并可正常编辑，许可面板显示剩余天数；许可表单校验授权码格式并显示服务端返回的错误码文案），以及 `e2e/portable-csp.spec.ts` 的 4 条安全链路（开启原始 HTML 需二次确认且取消不留痕、导出物自带 CSP 不执行载荷、便携版 `file://` 的 hash CSP 拦住内联事件处理器，以及去掉 CSP 后同一载荷会执行的对照证明）。
- `pnpm bench`：内核吞吐 + 病态输入 + 增量/全量对比；含 10 万字符病态链接回归样本。`MDLEAF_BENCH_GATE=1` 时不达标即退出码 1，
  `MDLEAF_BENCH_QUICK=1` 减少样本数（预算与判定不变）。
- CommonMark 精确一致率 **652/652（100%）**；开启 GFM 后是 641/652，差异都有明确归属：5 例来自 Autolinks（GFM 语义与 CommonMark 不同），6 例来自 tagfilter——GFM 的 Disallowed Raw HTML 会把 `title` / `textarea` / `style` / `xmp` / `iframe` / `noembed` / `noframes` / `script` / `plaintext` 这九个原始标签的 `<` 转义，与 CommonMark 的原样输出必然不同，属扩展定义而非缺陷。`tooling/test-utils/test/gfm-spec.test.ts` 逐例锁定这个归属，并断言关掉 tagfilter 后仍是 647/652（差异只剩 Autolinks），用来证明这 6 例的减少完全由 tagfilter 解释。
- 原先的固定偏差 #148（HTML 结束块标签）已修复；跨行的引用式定义标题与标签（#196/#208/#541）也已支持。
- **GFM 官方语料一致率**（专用入口 `pnpm gfm:corpus`；`pnpm test` 也会运行同一门禁）：`gfm-spec.txt` **661/670**，`gfm-extensions.txt` **23/30**。引用这组数字时必须带上前提：跑的是 cmark-gfm 上游测试语料 + 官方 runner 语义（恰好 32 个反引号开块、示例编号先自增再判 `disabled`、`→` 两侧替换成 TAB、`<IGNORE>` 判过、`--no-normalize` 精确相等、逐例启用围栏标注的扩展），**不是** GitHub 生产环境的行为认证；且 `spec.txt` 的比较基准是 CommonMark **0.29**，与本项目通过的 0.31.2 固件存在版本差异——剩余 9 例 Emphasis 失败即源于此（已逐例用官方 0.31.2 固件反证，Mdleaf 与 0.31.2 期望逐字节一致）。全部剩余失败连原因登记在 `tooling/test-utils/fixtures/gfm-exclusions.json`；`MEASURED.json` 把数字绑到语料 sha256、内核来源（必须是 `packages/core/src`）与内核内容指纹，改了内核而不重新采样（`pnpm gfm:corpus:sync`）门禁就会红。
- 命名实体：内置 **255 条**（`packages/core/src/inline/entities.ts` 的 `NAMED` 表），**不是** HTML5 全量——上游 cmark-gfm 的实体表是 2125 条（`src/entities.inc` 的 `CMARK_NUM_ENTITIES`），即覆盖率约 12.0%。数字实体按 CommonMark 的位数与码点范围规则处理（十进制 1–7 位、十六进制 1–6 位，越界码点转 U+FFFD）。未识别的实体名按字面输出（与 CommonMark 一致）；内核目前**没有**实体表的替换挂点，需要全量 HTML5 实体请自行在预处理阶段展开。
- 规范跑测刻意使用 `sanitize: false`：这里测的是解析正确性，消毒会改写 URL。

## 尚未做

- 自动下载并安装更新（Tauri updater 签名更新）：安装包代码签名需要发布端的签名密钥/证书与更新托管地址。
- 编辑器 JS 暂不拆分 chunk：便携版要求所有代码内联进单个 HTML，因此 KaTeX 与 highlight.js 仍在首包里；压缩已把 `main.js` 从 1.98 MB 降到约 1.1 MB。
- 浏览器端 E2E 已由 Playwright 覆盖；Tauri WebView2 真实窗口的 GUI 端到端测试（WebDriver）尚未接入，桌面壳仍用单元测试、`cargo check` 与 `cargo clippy -D warnings` 守护。
- 嵌套 YAML/TOML 解析、LaTeX 排版、mermaid 服务端渲染：都按设计留给页面或宿主，内核只产出结构化节点。
- 对外发布 npm 包与 changeset 版本策略（闭源商业分发阶段暂不适用）。

## 隐私与安全

Mdleaf 本地优先，不含账号、遥测或使用统计；许可激活时的数据发送、远程图片（含打开导出的独立 HTML 时由浏览器发出的 `http://` / `https://` 图片请求）、外链与本地数据位置见 [PRIVACY.md](PRIVACY.md)。
安全漏洞请通过项目主页 <https://github.com/xinstarky> 联系，详见 [SECURITY.md](SECURITY.md)。

## 许可证

Mdleaf 为**闭源专有商业软件**，采用**一次性买断**授权，详见 [LICENSE](LICENSE)（Mdleaf 商业软件许可协议）与 [docs/REFUND.md](docs/REFUND.md)（退款政策）。

- **授权**：一次性买断、永久授权，绑定一个购买邮箱；同一授权最多允许 **2 台设备**同时激活，可在设备间解绑 / 转移。
- **试用**：首次启动起 **14 天**全功能试用；到期后进入只读模式，购买激活后恢复完整功能。
- **更新**：现有功能更新**永久免费**（不保证继续开发新功能或无限期维护，更新不额外收费）。
- **退款**：购买后 **7 个自然日**内可无理由申请全额退款（详见 [docs/REFUND.md](docs/REFUND.md)），退款后授权撤销。
- **限制**：不得转售、出租、再分发、公开分享授权码或安装包；不得反编译 / 逆向工程（法律强制允许的除外）；不得移除版权与许可声明。
- **购买渠道**：即将公布（通过项目主页 <https://github.com/xinstarky> 联系）。

随桌面端 / 便携版分发的第三方组件与许可证文本见
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)（`pnpm notices` 重新生成，`pnpm ship` 会自动执行）。
`tooling/test-utils/fixtures/` 下的 CommonMark / GFM 规范语料来自 CommonMark 规范与 [github/cmark-gfm](https://github.com/github/cmark-gfm)，
相关许可与来源记录见 [tooling/test-utils/fixtures/SPECSOURCES.json](tooling/test-utils/fixtures/SPECSOURCES.json)（其中 cmark-gfm 语料为 CC-BY-SA 4.0）。
