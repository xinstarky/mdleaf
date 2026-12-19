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

发布前确认 `CHANGELOG.md` 与 `README.md` 的版本、测试数量一致。标签格式为 `vX.Y.Z`。

## 本地发布流程（`pnpm ship`）

仓库附带 Gitea Actions 检查工作流（`.gitea/workflows/ci.yml`），但自动发布不使用远程工作流，发布统一在本地通过 `pnpm ship` 完成：

`pnpm ship "说明"` 会执行 lint / typecheck / test / test:e2e / check:specs / no-dom / knip / check:audit / 版本检查、重新生成 `THIRD-PARTY-NOTICES.md`、Rust fmt / clippy / test，然后构建 Tauri release（含 NSIS 安装包）、同步根目录 `mdleaf.exe`、提交、推送 `main` 与 `vX.Y.Z` 标签到本地 Gitea 的 `origin`（`ssh://git@127.0.0.1:2222/xinstarky/mdleaf.git`），并在推送后自动创建/更新 Gitea Release，上传 `mdleaf.exe`、与当前版本对应的 NSIS 安装包、`LICENSE`、`THIRD-PARTY-NOTICES.md` 与 `SHA256SUMS.txt`（旧版本安装包会被忽略），并自动清理不在本次产物清单中的旧 Release 附件；最后把当前版本的安装包、便携版与 `latest.json` 更新清单发布到更新服务。

`--skip-build` 跳过桌面端构建与附件上传，仍更新 Release 说明（从 `CHANGELOG.md` 提取对应版本段落），照常执行检查、提交与推送，适合只改文档或脚本时使用；本地存在已构建的 release 可执行文件时也会同步 `mdleaf.exe`，干净工作区则跳过这一步。`--skip-updates` 跳过更新清单发布（例如服务器暂时不可达），构建与 Release 仍照常完成，之后可单独补发。`--skip-local-sync` 照常构建并发布 Release 与更新清单，但不同步根目录 `mdleaf.exe`，留给用户自行更新本地应用。

构建发布产物前必须设置授权服务地址（否则 `pnpm ship` 直接失败，避免把无法激活的客户端发出去）：

```bash
export MDLEAF_LICENSE_API_URL=https://license.你的域名   # 必须是域名 + HTTPS，不能是裸 IP
```

更新清单地址默认跟随授权服务域名（`<MDLEAF_LICENSE_API_URL>/updates/latest.json`），如需单独指定可设置 `MDLEAF_UPDATE_API_URL`（同样必须是域名 + HTTPS，不能是裸 IP），构建时会注入客户端。本地/CI 的普通 `pnpm build` 未设置该变量时仍会成功，但构建产物不包含授权地址与更新地址，只用于测试。

### 更新清单发布（`publish-updates.mjs`）

`pnpm ship` 在 Release 之后调用 `node tooling/publish-updates.mjs --tag vX.Y.Z`，把 `Mdleaf_X.Y.Z_x64-setup.exe`、便携版 `mdleaf-X.Y.Z.exe` 与 `latest.json` 上传到授权服务器（默认 `root@mdleaf.xinstarky.cn:/var/www/mdleaf-updates`，由 Nginx 以 `https://mdleaf.xinstarky.cn/updates/` 静态提供）：

- 清单只包含版本号、发布时间、`CHANGELOG.md` 对应版本段落的更新说明，以及安装包 / 便携版的 HTTPS 下载地址、大小与 SHA-256；
- 服务器需预先配置免密 SSH 登录（把本机 `~/.ssh/id_ed25519.pub` 写入 `/root/.ssh/authorized_keys`）；脚本不保存任何密码或令牌；
- Nginx 的 `/updates/latest.json` 与 `/updates/files/` 需返回 `Access-Control-Allow-Origin: *`（以及 `Cross-Origin-Resource-Policy: cross-origin`），否则桌面端 WebView 从 `tauri://localhost` 跨域读取清单会被拦截并显示「无法连接更新服务」；
- 可用 `MDLEAF_UPDATE_HOST`、`MDLEAF_UPDATE_DIR`、`MDLEAF_UPDATE_PUBLIC_URL`、`MDLEAF_UPDATE_SSH_KEY` 覆盖默认值；`--skip-upload` 只生成并打印清单；
- 服务器不可达时 `pnpm ship --skip-updates` 可先完成其余发布，恢复后单独执行 `pnpm publish:updates --tag vX.Y.Z` 补发；
- 验证：`curl https://mdleaf.xinstarky.cn/updates/latest.json` 应返回当前版本清单，安装包链接可下载且 SHA-256 与清单一致；`curl -sI -H "Origin: http://tauri.localhost" https://mdleaf.xinstarky.cn/updates/latest.json` 应包含 `Access-Control-Allow-Origin: *`。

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

未签名的 Windows 可执行文件会触发 SmartScreen 警告。对外交付前应完成签名：

- 准备代码签名证书（OV/EV）或 Azure Trusted Signing 等云签名服务；
- 在本机发布流程中使用 `signtool` 对 `mdleaf.exe` 与 NSIS 安装包签名（或调用云签名服务）；
- 签名后再生成 `SHA256SUMS.txt`，保证校验和对应最终产物；
- 不要把证书、密码或私钥提交到仓库。

桌面端支持应用内更新：点击「立即更新」后通过 Rust/WinHTTP 下载对应产物（安装版下载 NSIS 安装包并以 `/S /UPDATE` 静默覆盖安装，便携版下载 `mdleaf-*.exe` 并在退出后替换当前可执行文件重新启动），下载过程强制 HTTPS、校验大小与 SHA-256，任意一项不符都会拒绝执行；自动检查本身仍只读取版本信息，不会后台自动下载或安装。浏览器版保留跳转下载链接作为回退。

## 发布检查清单

- [ ] `pnpm version:check` 通过，CHANGELOG / README 已同步
- [ ] `MDLEAF_LICENSE_API_URL` 已设置为正式授权服务的域名 + HTTPS 地址（`pnpm ship` 会校验）
- [ ] `pnpm lint`、`pnpm typecheck`、`pnpm test`、`pnpm check:specs`、`pnpm gfm:corpus`、`pnpm check:no-dom`、`pnpm check:unused`、`pnpm check:audit` 通过
- [ ] `pnpm check:notices` 通过（依赖变动后运行 `pnpm notices`；`pnpm ship` 会自动生成）
- [ ] `pnpm test:e2e` 通过
- [ ] `MDLEAF_BENCH_GATE=1 pnpm bench` 通过（含病态链接输入）
- [ ] `cargo fmt --check`、`cargo clippy -D warnings`、`cargo test` 通过
- [ ] 在干净的 Windows 10/11 虚拟机上安装、打开、保存、卸载
- [ ] 验证 `.md` 文件关联与单实例（安装包）
- [ ] 检查 `SHA256SUMS.txt` 与计划交付的安装包 / 便携版一致
- [ ] `curl https://mdleaf.xinstarky.cn/updates/latest.json` 返回当前版本且下载链接可访问，响应带 `Access-Control-Allow-Origin: *`
- [ ] 交付说明（购买平台页面）包含变更、已知问题和签名状态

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
2. 自动更新；
3. macOS / Linux 构建与签名；
4. 崩溃/匿名使用统计（默认关闭，需隐私政策）。
