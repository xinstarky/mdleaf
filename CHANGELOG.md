# Changelog

## 1.0.0（2026-12-21）

首个 MIT 开源版本。项目重新从 1.0.0 开始编号。

### 开源与清理

- **MIT License**：项目以 MIT 许可证开源，所有包 `license` 元数据为 `MIT`。
- **移除授权限制**：删除许可校验、计时锚点、到期只读模式、旧许可设置页与欢迎弹窗；编辑器编辑、新建/保存、导出、翻译、AI、历史版本、工作区文件操作均不受限制。
- **移除服务端与旧工具**：删除旧授权服务、管理后台、站点工具与发布脚本及其测试与文档。
- **本地优先与隐私**：无账号体系、无遥测、无使用统计、无设备指纹或硬件标识采集，不收集用户数据。
- **更新检查可选**：更新清单地址仅由构建环境变量 `MDLEAF_UPDATE_API_URL` 指定；未设置时不启用更新检查，其余功能不受影响。
- **文档整理**：重新整理 README、README.en、PRIVACY、SECURITY、docs/RELEASE 与第三方许可证清单。

### 内核与工具链

- 零运行时依赖的 TypeScript Markdown 内核（CommonMark 0.31.2 + GFM），统一 AST 微内核与插件挂点。
- 官方插件：`container`、`heading-ids`、`toc`、`frontmatter`、`footnote`、`math`、`mermaid`、`wikilink`。
- CLI 支持 `html` / `ast` 子命令、监听模式、多插件启用与输出冲突检测。

### 编辑器

- 分栏实时预览（增量更新、KaTeX、Mermaid、代码高亮与复制）、多标签与会话恢复、命令面板与专注模式。
- 大纲、文档信息（Frontmatter）、知识图谱、工作区文件树、搜索与批量替换。
- 翻译与双语导出、AI 写作与文档问答、本地历史版本、文档模板、演示模式与 TTS 朗读。
- HTML / PDF / DOCX / EPUB 3 导出、静态站点导出与局域网分享。
- 十套内置主题、自定义 CSS、远程内容保护、可选的应用内更新。

### 测试与验证

- `pnpm test`：127 个测试文件、1456 个用例。
- `pnpm test:e2e`：34 条 Playwright 端到端用例。
- Rust 侧 85 个测试通过；lint、typecheck、build、依赖审计与第三方许可证检查通过。
