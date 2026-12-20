# 安全策略

## 支持范围

安全修复进入最新的 1.x 版本；旧版本不单独维护。

## 报告方式

请通过购买平台订单渠道联系开发者私下报告；请不要先公开披露漏洞细节。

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

## 更新与发布安全

- 更新清单使用离线私钥做 ECDSA P-256 签名，客户端（Rust 下载/安装与前端更新检查）在信任清单前均使用内嵌公钥验签，拒绝未签名、签名格式错误、内容被篡改或公钥不匹配的清单；清单不跨会话持久化缓存，启动时重新拉取并验签。
- 授权签名私钥默认保存在仓库外的 `~/.config/mdleaf/license-keys/private.pem`，`generate-keys.mjs` 与授权服务默认路径一致并拒绝写入仓库目录；仓库工作区不保存私钥副本。
- Windows 发布产物（便携版与 NSIS 安装包）在构建与发布流程中做 Authenticode 代码签名并验签，签名凭据只保存在仓库外。
- 桌面端翻译/AI API Key 通过 Windows 当前用户 DPAPI 加密后存储；试用锚点使用应用内置密钥与机器标识共同签名，授权设备标识由硬件标识派生并检测跨机复制的本机数据。
- 当前使用的自签名代码签名证书不受 Windows 默认信任，可校验产物完整性但**不能消除 SmartScreen「未知发布者」提示**；取得正式 OV/EV 证书或云签名后即可替换，流程见 [docs/RELEASE.md](docs/RELEASE.md)。
