# 安全策略

## 支持范围

安全修复进入最新的 1.x 版本；旧版本不单独维护。

## 报告方式

请通过项目主页 <https://github.com/xinstarky> 联系开发者私下报告；请不要先公开披露漏洞细节。

报告时尽量包含：

- 受影响的版本与平台；
- 复现步骤或最小 Markdown 输入；
- 影响（例如预览 XSS、解析卡死、越权读写文件）；
- 是否已在公开渠道披露。

## 响应

- 目标是在 7 天内确认并给出初步判断；
- 修复发布后会在更新说明中致谢（除非你要求匿名）；
- 这是个人独立开发的商业软件，没有漏洞赏金。

## 重点关注

- Markdown/HTML 渲染导致的脚本执行；
- 文件读写边界、符号链接与路径处理；
- 病态输入导致的解析或预览拒绝服务；
- 外部链接协议绕过与命令注入。

## 依赖与第三方运行时

- 发布前用 npm 官方源审计依赖：`pnpm audit --registry=https://registry.npmjs.org`，当前无已知漏洞。
- Mermaid 以官方预编译的 `mermaid.min.js` 随应用分发（`apps/editor/vendor/`），其中内置 DOMPurify 3.4.17 与 KaTeX。上游剩余的 DOMPurify 公告只在启用 `SAFE_FOR_TEMPLATES`、`IN_PLACE` 或自定义 hook 时触发，Mermaid 与 Mdleaf 均未使用这些选项；升级 Mermaid 时仍应重新检查内置版本。
- 预览默认开启 HTML 过滤，Mermaid 使用 `securityLevel: 'strict'`。

## 已知限制

Windows 发布产物目前未做代码签名，首次运行可能触发 SmartScreen 提示；签名流程见 [docs/RELEASE.md](docs/RELEASE.md)。
