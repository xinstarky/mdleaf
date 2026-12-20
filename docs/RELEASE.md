# 发布与上线

面向 Windows 10/11 x64 的商业发布流程。macOS / Linux 暂不在首发范围内。

Mdleaf 为闭源商业软件：源码托管在本地私有 Gitea 仓库，不对外发布源码，也不创建公开的 Release；对外只通过购买平台交付构建后的安装包与便携版。

## 发布产物

每次 `vX.Y.Z` 发布至少包含：

| 产物 | 来源 | 说明 |
| --- | --- | --- |
| `Mdleaf_X.Y.Z_x64-setup.exe` | `bundle/nsis/` | NSIS 安装包，注册文件关联 |
| `mdleaf.exe` | `target/release/mdleaf-desktop.exe` | 便携版，不写注册表 |
| `SHA256SUMS.txt` | `release-gitea.mjs` 本地对最终产物生成 | 校验和 |

发布产物只保留便携版 `mdleaf.exe` 与 NSIS 安装包，不再产出 MSI 与浏览器单文件版。

以上产物会上传到本地私有 Gitea 的 `vX.Y.Z` Release（<http://localhost:3000/xinstarky/mdleaf/releases>，仅本机私有，不对外）；`SHA256SUMS.txt` 由 `release-gitea.mjs` 本地生成并上传。真正对外分发时通过购买平台交付构建后的安装包 / 便携版与校验和（不交付源码）。许可证与第三方组件文本随仓库保留（`LICENSE`、`docs/REFUND.md`、`THIRD-PARTY-NOTICES.md`），并应在购买/交付页面或安装包中向用户提供。

## 版本与标签

版本号唯一来源是根 `package.json`：

```bash
pnpm version:sync          # 同步到各包、Tauri、Cargo、README
pnpm version:check         # 发布前检查
```

版本号遵循语义化版本（SemVer），按发布批次升级，不再每次提交都升版本：

- **主版本号（X）**：不兼容的重大变更或产品里程碑；
- **次版本号（Y）**：新增功能或一批功能改进，如 `1.0.0 → 1.1.0`；
- **修订号（Z）**：错误修复、安全加固与文档/脚本调整，如 `1.1.0 → 1.1.1`。

首个正式发布版本为 `1.0.0`。此前所有内部迭代版本按时间顺序统一编号为 `0.1.0`–`0.57.0`，其中原内部版本 `1.0.0`–`1.2.4` 依次重编号为 `0.19.0`–`0.57.0`，对应 `v0.19.0`–`v0.57.0` 预发布标签与 Gitea Release 保留作历史记录；`1.0.0` 变更记录汇总全部内部迭代内容。发布前确认 `CHANGELOG.md` 与 `README.md` 的版本、测试数量一致。标签格式为 `vX.Y.Z`。

## 本地发布流程（`pnpm ship`）

仓库附带 Gitea Actions 检查工作流（`.gitea/workflows/ci.yml`），但自动发布不使用远程工作流，发布统一在本地通过 `pnpm ship` 完成：

`pnpm ship "说明"` 会执行 lint / typecheck / test / test:e2e / check:specs / no-dom / knip / check:audit / 版本检查、重新生成 `THIRD-PARTY-NOTICES.md`、Rust fmt / clippy / test，然后构建 Tauri release（含 NSIS 安装包，构建时强制要求代码签名并复验产物签名）；签名后会把便携版复制到隔离临时目录，以隐藏窗口完成一次 WebView 启动冒烟，再同步根目录 `mdleaf.exe`、提交、推送 `main` 与 `vX.Y.Z` 标签到本地 Gitea 的 `origin`（`ssh://git@127.0.0.1:2222/xinstarky/mdleaf.git`），并在推送后自动创建/更新 Gitea Release，上传 `mdleaf.exe`、与当前版本对应的 NSIS 安装包、`LICENSE`、`THIRD-PARTY-NOTICES.md` 与 `SHA256SUMS.txt`（旧版本安装包会被忽略），并自动清理不在本次产物清单中的旧 Release 附件；最后把当前版本的安装包、便携版与离线签名的 `latest.json` 更新清单发布到更新服务。

`--skip-build` 跳过桌面端构建与附件上传，仍更新 Release 说明（从 `CHANGELOG.md` 提取对应版本段落），照常执行检查、提交与推送，适合只改文档或脚本时使用；本地存在已构建的 release 可执行文件时也会同步 `mdleaf.exe`，干净工作区则跳过这一步。`--skip-updates` 跳过更新清单发布（例如服务器暂时不可达），构建与 Release 仍照常完成，之后可单独补发。`--skip-local-sync` 照常构建并发布 Release 与更新清单，但不同步根目录 `mdleaf.exe`，留给用户自行更新本地应用。

构建发布产物前必须设置授权服务地址（否则 `pnpm ship` 直接失败，避免把无法激活的客户端发出去）：

```bash
export MDLEAF_LICENSE_API_URL=https://license.你的域名   # 必须是域名 + HTTPS，不能是裸 IP
```

更新清单地址默认跟随授权服务域名（`<MDLEAF_LICENSE_API_URL>/updates/latest.json`），如需单独指定可设置 `MDLEAF_UPDATE_API_URL`（同样必须是域名 + HTTPS，不能是裸 IP），构建时会注入客户端。本地/CI 的普通 `pnpm build` 未设置该变量时仍会成功，但构建产物不包含授权地址与更新地址，只用于测试。

### 更新清单发布（`publish-updates.mjs`）

`pnpm ship` 在 Release 之后调用 `node tooling/publish-updates.mjs --tag vX.Y.Z`，把 `Mdleaf_X.Y.Z_x64-setup.exe`、便携版 `mdleaf-X.Y.Z.exe` 与 `latest.json` 上传到授权服务器（默认 `root@mdleaf.xinstarky.cn:/var/www/mdleaf-updates`，由 Nginx 以 `https://mdleaf.xinstarky.cn/updates/` 静态提供）：

- 清单包含版本号、发布时间、`CHANGELOG.md` 对应版本段落的更新说明、安装包 / 便携版的 HTTPS 下载地址与大小 / SHA-256，以及顶层 `signature` 字段；签名算法为 ECDSA P-256 + SHA-256（IEEE P1363 原始 `r||s` 64 字节，Base64 编码），签名对象是按固定字段顺序、带 UTF-8 字节长度前缀拼接的规范化载荷（详见 `apps/editor/src/update/update-signing.ts` 与 `apps/desktop/src-tauri/src/update.rs`），因此清单重新格式化或字段顺序调整不影响验签，但任意字段被改动都会导致验签失败；
- 更新签名私钥默认保存在 `%USERPROFILE%\.config\mdleaf\update-signing-key.pem`（可用 `MDLEAF_UPDATE_SIGNING_KEY` 指定），绝不提交到仓库；对应的公钥 `apps/desktop/src-tauri/update-public-key.pem` 提交到仓库，并在构建时内嵌进桌面端与前端；发布脚本签名后会用仓库公钥自检，防止私钥与客户端公钥不匹配；
- 首次部署或轮换密钥时运行 `node tooling/generate-update-keys.mjs`（`pnpm update:keys`）；该脚本默认不覆盖已有私钥，私钥只能由项目所有者离线备份；丢失私钥后无法再为现有客户端签发更新，只能先由旧私钥签发包含新公钥的过渡版本。私钥绝不要放进仓库、聊天记录或网盘；
- 客户端 Rust（下载/安装路径）与前端（检查路径）都强制验签，缺失签名、签名格式错误、被篡改或与内嵌公钥不匹配的清单会被拒绝；E2E 测试通过 `MDLEAF_E2E=1` 与 `MDLEAF_UPDATE_PUBLIC_KEY` 构建期环境变量注入测试公钥，正式构建拒绝使用该覆盖值（仍以仓库公钥为准）；
- 服务器需预先配置免密 SSH 登录（把本机 `~/.ssh/id_ed25519.pub` 写入 `/root/.ssh/authorized_keys`）；脚本不保存任何密码或令牌；
- Nginx 的 `/updates/latest.json` 与 `/updates/files/` 需返回 `Access-Control-Allow-Origin: *`（以及 `Cross-Origin-Resource-Policy: cross-origin`），否则桌面端 WebView 从 `tauri://localhost` 跨域读取清单会被拦截并显示「无法连接更新服务」；
- 可用 `MDLEAF_UPDATE_HOST`、`MDLEAF_UPDATE_DIR`、`MDLEAF_UPDATE_PUBLIC_URL`、`MDLEAF_UPDATE_SSH_KEY` 覆盖默认值；`--skip-upload` 只生成并打印清单；
- 服务器不可达时 `pnpm ship --skip-updates` 可先完成其余发布，恢复后单独执行 `pnpm publish:updates --tag vX.Y.Z` 补发；
- 验证：`curl https://mdleaf.xinstarky.cn/updates/latest.json` 应返回当前版本清单且包含 `signature` 字段，安装包链接可下载且 SHA-256 与清单一致；`curl -sI -H "Origin: http://tauri.localhost" https://mdleaf.xinstarky.cn/updates/latest.json` 应包含 `Access-Control-Allow-Origin: *`。

提交阶段只暂存已跟踪文件的改动，以及源码 / 文档 / 脚本白名单目录下的新文件；`promo/`、`*.miora` 等未列入白名单的未跟踪文件会给出警告并跳过，避免把素材或本机文件误提交。

`release-gitea.mjs` 创建 Release 时不再预先删除远端标签：先直接创建；仅当遇到 tag-only 记录冲突时才删除该记录并重试，重试仍失败会在错误信息里提示用 `git push origin vX.Y.Z` 恢复标签。

也可以手动创建/更新某个标签的 Release 并上传附件（`--skip-assets` 只更新说明，不上传）：

```bash
pnpm release:gitea --tag vX.Y.Z
pnpm release:gitea --tag vX.Y.Z --skip-assets
```

### Gitea Release 令牌与附件配置

- 在本机 Gitea 的「设置 → 应用」创建权限为 `write:repository` 的访问令牌，保存到 `%USERPROFILE%\.config\mdleaf\gitea-token`，或设置环境变量 `GITEA_TOKEN`（不要把令牌提交到仓库）。
- Gitea 需开启附件上传：`[attachment]` 下 `ENABLED=true`、`MAX_SIZE >= 100`（MB）、`MAX_FILES >= 20`（本机已配置）。
- 可用环境变量 `GITEA_URL` / `GITEA_REPO` 覆盖默认的 `http://127.0.0.1:3000` 与仓库 `xinstarky/mdleaf`（`GITEA_REPO` 缺省时从 `git remote origin` 解析）。

`ship` 使用 `tauri build --bundles nsis`，同时产出便携版 `mdleaf.exe` 与 NSIS 安装包；手动构建命令为：

```bash
pnpm --filter @mdleaf/desktop exec tauri build --bundles nsis
```

对外交付前，在本地从上述构建产物中取出安装包 / 便携版并生成 `SHA256SUMS.txt`，再通过购买平台交付给用户，不提供源码或公开下载页。

## 代码签名

未签名的 Windows 可执行文件会触发 SmartScreen 警告。发布流水线已经接入 Authenticode 代码签名：

- Tauri 的 `bundle.windows.signCommand` 在打包阶段对可执行文件与 NSIS 安装包调用 `node tooling/sign-windows.mjs %1`；`pnpm ship` 构建前会设置 `MDLEAF_REQUIRE_SIGNING=1`（没有签名凭据直接失败），构建后再次对便携版 `mdleaf-desktop.exe` 执行 `--verify-only` 校验，并对 `Mdleaf_X.Y.Z_x64-setup.exe` 签名/复验，之后才生成 `SHA256SUMS.txt`、上传 Release 与发布更新清单；
- `tooling/sign-windows.mjs` 使用 `signtool.exe`（Windows SDK，找不到时可用 `MDLEAF_SIGNTOOL` 指定），签名摘要与时间戳摘要均为 SHA-256，默认时间戳地址 `http://timestamp.digicert.com`（`MDLEAF_SIGN_TIMESTAMP_URL` 可覆盖）；验签先执行 `signtool verify /pa /fd sha256`，当证书链不受系统信任时会核对 Authenticode 状态与签名者指纹，确认产物未被篡改后给出自签名警告；
- 签名凭据按优先级读取，均保存在仓库外，绝不提交证书、密码或私钥：
  1. `MDLEAF_SIGN_CERT_THUMBPRINT`：使用 Windows 证书存储中的代码签名证书（证书主体为当前用户存储，设置 `MDLEAF_SIGN_MACHINE_STORE=1` 改用机器存储）；
  2. `MDLEAF_SIGN_PFX` + `MDLEAF_SIGN_PFX_PASSWORD`（或 `MDLEAF_SIGN_PFX_PASSWORD_FILE`）：PKCS#12 文件；未设置时默认使用 `%USERPROFILE%\.config\mdleaf\windows-signing.pfx` 与同目录 `windows-signing-password.txt`；
- **当前状态与限制**：本机尚未取得受信任 CA 的代码签名证书或 Azure Trusted Signing 账号，目前已运行 `node tooling/generate-windows-cert.mjs`（`pnpm windows:cert`）生成自签名代码签名证书（RSA 3072 / SHA-256 / 3 年，位于 `%USERPROFILE%\.config\mdleaf\`，证书 SHA-1 指纹 `3327663AC51C78B4884BFC25CA813FA3FD8FBDBA`）。流水线会真实写入并校验自签名，可检测产物是否被篡改，但**自签名证书不受 Windows 默认信任，不能消除 SmartScreen「未知发布者」提示**；
- **替换为正式签名**：购买 OV/EV 代码签名证书并导入证书存储后设置 `MDLEAF_SIGN_CERT_THUMBPRINT`，或把正式 PFX 放到 `MDLEAF_SIGN_PFX` 并设置密码/密码文件，然后重新执行 `pnpm ship` 即可；若使用 Azure Trusted Signing 等云签名服务，需要在发布机上提供对应的签名命令/凭据并让 `tooling/sign-windows.mjs`（或改用独立 signCommand 封装）调用它。正式签名后再验证 `Get-AuthenticodeSignature` 状态为 `Valid`；
- 授权签名私钥与更新签名私钥一样只能保存在仓库外：默认位于 `~/.config/mdleaf/license-keys/private.pem`（`generate-keys.mjs` 会拒绝写入仓库目录内），服务器通过 `LICENSE_PRIVATE_KEY_PATH` 或默认路径读取。仓库工作区内不得保留 `keys/` 或其它私钥副本；
- 桌面端支持应用内更新：点击「立即更新」后通过 Rust/WinHTTP 下载对应产物（安装版下载 NSIS 安装包并以 `/S /UPDATE` 静默覆盖安装，便携版下载 `mdleaf-*.exe` 并在退出后替换当前可执行文件重新启动），下载过程强制 HTTPS、校验更新清单离线签名、校验大小与 SHA-256，任意一项不符都会拒绝执行；自动检查本身仍只读取版本信息，不会后台自动下载或安装。浏览器版保留跳转下载链接作为回退。

## 发布检查清单

- [ ] `pnpm version:check` 通过，CHANGELOG / README 已同步
- [ ] `MDLEAF_LICENSE_API_URL` 已设置为正式授权服务的域名 + HTTPS 地址（`pnpm ship` 会校验）
- [ ] `pnpm lint`、`pnpm typecheck`、`pnpm test`、`pnpm check:specs`、`pnpm gfm:corpus`、`pnpm check:no-dom`、`pnpm check:unused`、`pnpm check:audit` 通过
- [ ] `pnpm check:notices` 通过（依赖变动后运行 `pnpm notices`；`pnpm ship` 会自动生成）
- [ ] `pnpm test:e2e` 通过
- [ ] `MDLEAF_BENCH_GATE=1 pnpm bench` 通过（含病态链接输入）
- [ ] `cargo fmt --check`、`cargo clippy -D warnings`、`cargo test` 通过
- [ ] `pnpm smoke:windows` 与 `pnpm smoke:windows-installer` 通过（CI 的 `windows-release-smoke` 任务会构建 NSIS 安装包并执行启动、静默安装、安装版启动和卸载检查）
- [ ] 在干净的 Windows 10/11 虚拟机上安装、打开、保存、卸载
- [ ] 验证 `.md` 文件关联与单实例（安装包）
- [ ] 检查 `SHA256SUMS.txt` 与计划交付的安装包 / 便携版一致
- [ ] 安装包与便携版均带 Authenticode 签名且可被 `node tooling/sign-windows.mjs --verify-only <file>` 验证（正式签名状态应为 `Valid`；自签名仅完整性校验）
- [ ] `curl https://mdleaf.xinstarky.cn/updates/latest.json` 返回当前版本、包含 `signature` 且下载链接可访问，响应带 `Access-Control-Allow-Origin: *`
- [ ] 交付说明（购买平台页面）包含变更、已知问题和签名状态（若仍为自签名，需明确说明可能出现 SmartScreen 提示）

## 本地 Gitea 位置与备份

源码仓库托管在本机私有 Gitea，旧历史中的废弃主机地址与账号引用已移除：

- Web 地址：<http://localhost:3000/xinstarky/mdleaf>
- 数据目录：`D:\gitea`
- 本地 git remote：`origin` → `ssh://git@127.0.0.1:2222/xinstarky/mdleaf.git`

仓库承载闭源商业软件，请保持：

- 不公开源码，不发布公开下载或远程 Release；
- 检查文档、提交记录与 Gitea 数据目录中是否含内网地址、token 或个人信息；
- 定期备份 `D:\gitea` 的仓库数据与配置，备份存放到与工作机分离的安全位置，并验证可恢复；
- 确认 `LICENSE`、`docs/REFUND.md`、`PRIVACY.md`、`SECURITY.md` 与第三方许可证声明已随交付产物或购买平台页面提供给用户。

## 只有项目所有者能完成的事项

- 申请代码签名证书或云签名账号；
- 注册并托管官网域名与购买 / 下载页面（通过购买平台交付安装包与便携版，不提供源码或公开下载）；
- 维护商业许可协议（`LICENSE`）、退款政策（`docs/REFUND.md`）与授权服务器；
- 维护私密漏洞报告渠道（详见 `SECURITY.md`）；
- 若后续支持 macOS：加入 Apple Developer Program，完成签名与公证。

## 后续阶段

1. 官网（中英双语）与购买 / 下载页（通过购买平台交付）；
2. macOS / Linux 构建与签名；
3. 崩溃/匿名使用统计（默认关闭，需隐私政策）。
