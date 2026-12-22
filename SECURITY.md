# 安全策略

## 支持范围

安全修复会进入最新的 1.x 版本；旧版本不再单独维护。

## 报告方式

请通过 GitHub 仓库的 Security Advisories 私下报告。如果该功能未启用，请先通过 Issues 联系维护者，获取私下沟通的方式。请不要先公开披露漏洞细节。

报告时请尽量包含以下信息：

- 受影响的版本与平台；
- 复现步骤或最小化的 Markdown 输入；
- 漏洞影响（例如预览 XSS、解析卡死、越权读写文件）；
- 是否已经在公开渠道披露。

## 响应

- 目标是在 7 天内确认问题并给出初步判断；
- 修复发布后，会在更新说明中致谢（除非你要求匿名）；
- 这是个人开源项目，没有漏洞赏金。

## 重点关注

- Markdown/HTML 渲染导致的脚本执行；
- 文件读写边界、符号链接与路径处理；
- 病态输入导致的解析或预览拒绝服务；
- 外部链接协议绕过与命令注入。

## 依赖与第三方运行时

- 发布前使用 npm 官方源审计依赖：`pnpm audit --registry=https://registry.npmjs.org`，当前没有已知漏洞。
- Mermaid 以官方预编译的 `mermaid.min.js` 随应用分发（位于 `apps/editor/vendor/`），其中内置了 DOMPurify 3.4.17 与 KaTeX。DOMPurify 上游剩余的公告仅在启用 `SAFE_FOR_TEMPLATES`、`IN_PLACE` 或自定义 hook 时才会触发，而 Mermaid 与 Mdleaf 都未使用这些选项；不过升级 Mermaid 时仍应重新检查其内置版本。
- 预览默认开启 HTML 过滤，Mermaid 使用 `securityLevel: 'strict'`。

## 更新与发布安全

- 更新清单使用离线私钥进行 ECDSA P-256 签名。客户端（Rust 下载/安装逻辑与前端更新检查）在信任清单之前，都会用内嵌公钥验签，拒绝未签名、签名格式错误、内容被篡改或公钥不匹配的清单。清单不会跨会话持久化缓存，每次启动时都会重新拉取并验签。
- Windows 发布产物（便携版与 NSIS 安装包）在构建和发布流程中都会进行 Authenticode 代码签名并验签，签名凭据只保存在仓库之外。
- 桌面端的翻译/AI API Key 在 Windows 上通过当前用户的 DPAPI 加密后存储。非 Windows 平台目前不支持系统凭据加密（`secret_protect` 返回错误），API Key 会作为普通设置项明文保存在本地存储中；当前正式发布仅面向 Windows 10/11。
- 当前使用的自签名代码签名证书不受 Windows 默认信任，可以校验产物完整性，但**不能消除 SmartScreen 的「未知发布者」提示**。取得受信任 CA 签发的正式 OV/EV 证书或云签名凭据后即可替换，流程见 [docs/RELEASE.md](docs/RELEASE.md)。
