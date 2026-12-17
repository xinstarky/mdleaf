# 发布与上线

面向 Windows 10/11 x64 的商业发布流程。macOS / Linux 暂不在首发范围内。

Mdleaf 为闭源商业软件：源码托管在本地私有 Gitea 仓库，不对外发布源码，也不创建公开的 Release；对外只通过购买平台交付构建后的安装包与便携版。

## 发布产物

每次 `vX.Y.Z` 发布至少包含：

| 产物 | 来源 | 说明 |
| --- | --- | --- |
| `Mdleaf_X.Y.Z_x64-setup.exe` | `bundle/nsis/` | NSIS 安装包，注册文件关联 |
| `Mdleaf_X.Y.Z_x64_en-US.msi` | `bundle/msi/` | MSI 安装包（如 WiX 构建成功） |
| `mdleaf.exe` | `target/release/mdleaf-desktop.exe` | 便携版，不写注册表 |
| `mdleaf-portable.html` | `apps/editor/dist/` | 浏览器单文件版 |
| `SHA256SUMS.txt` | `release-gitea.mjs` 本地对最终产物生成 | 校验和 |

以上产物会上传到本地私有 Gitea 的 `vX.Y.Z` Release（<http://localhost:3000/xinstarky/mdleaf/releases>，仅本机私有，不对外）；`SHA256SUMS.txt` 由 `release-gitea.mjs` 本地生成并上传。真正对外分发时通过购买平台交付构建后的安装包 / 便携版与校验和（不交付源码）。许可证与第三方组件文本随仓库保留（`LICENSE`、`docs/REFUND.md`、`THIRD-PARTY-NOTICES.md`），并应在购买/交付页面或安装包中向用户提供。

## 版本与标签

版本号唯一来源是根 `package.json`：

```bash
pnpm version:sync          # 同步到各包、Tauri、Cargo、README
pnpm version:check         # 发布前检查
```

发布前确认 `CHANGELOG.md` 与 `README.md` 的版本、测试数量一致。标签格式为 `vX.Y.Z`。

## 本地发布流程（`pnpm ship`）

仓库不再使用远程 CI 或自动发布工作流，发布统一在本地通过 `pnpm ship` 完成：

`pnpm ship "说明"` 会执行 lint / typecheck / test / check:specs / no-dom / knip / 版本检查、重新生成 `THIRD-PARTY-NOTICES.md`、Rust fmt / clippy / test，然后构建 Tauri release、同步根目录 `mdleaf.exe`、提交、推送 `main` 与 `vX.Y.Z` 标签到本地 Gitea 的 `origin`（`ssh://git@127.0.0.1:2222/xinstarky/mdleaf.git`），并在推送后自动创建/更新 Gitea Release，上传 `mdleaf.exe`、`mdleaf-portable.html`、与当前版本对应的 NSIS/MSI 安装包、`LICENSE`、`THIRD-PARTY-NOTICES.md` 与 `SHA256SUMS.txt`（旧版本安装包会被忽略）。

`--skip-build` 跳过桌面端构建与附件上传，仍更新 Release 说明（从 `CHANGELOG.md` 提取对应版本段落），照常执行检查、同步 `mdleaf.exe`、提交与推送，适合只改文档或脚本时使用。

也可以手动创建/更新某个标签的 Release 并上传附件（`--skip-assets` 只更新说明，不上传）：

```bash
pnpm release:gitea --tag vX.Y.Z
pnpm release:gitea --tag vX.Y.Z --skip-assets
```

### Gitea Release 令牌与附件配置

- 在本机 Gitea 的「设置 → 应用」创建权限为 `write:repository` 的访问令牌，保存到 `%USERPROFILE%\.config\mdleaf\gitea-token`，或设置环境变量 `GITEA_TOKEN`（不要把令牌提交到仓库）。
- Gitea 需开启附件上传：`[attachment]` 下 `ENABLED=true`、`MAX_SIZE >= 100`（MB）、`MAX_FILES >= 20`（本机已配置）。
- 可用环境变量 `GITEA_URL` / `GITEA_REPO` 覆盖默认的 `http://127.0.0.1:3000` 与仓库 `xinstarky/mdleaf`（`GITEA_REPO` 缺省时从 `git remote origin` 解析）。

当前 `ship` 使用 `tauri build --no-bundle`，只产出便携版；需要安装包时在本地执行：

```bash
pnpm --filter @mdleaf/desktop exec tauri build --bundles nsis,msi
```

对外交付前，在本地从上述构建产物中取出安装包 / 便携版并生成 `SHA256SUMS.txt`，再通过购买平台交付给用户，不提供源码或公开下载页。

## 代码签名

未签名的 Windows 可执行文件会触发 SmartScreen 警告。对外交付前应完成签名：

- 准备代码签名证书（OV/EV）或 Azure Trusted Signing 等云签名服务；
- 在本机发布流程中使用 `signtool` 对 `mdleaf.exe`、NSIS 安装包和 MSI 签名（或调用云签名服务）；
- 签名后再生成 `SHA256SUMS.txt`，保证校验和对应最终产物；
- 不要把证书、密码或私钥提交到仓库。

自动更新（Tauri updater）需要单独的签名密钥与更新地址。

## 发布检查清单

- [ ] `pnpm version:check` 通过，CHANGELOG / README 已同步
- [ ] `pnpm lint`、`pnpm typecheck`、`pnpm test`、`pnpm check:specs`、`pnpm gfm:corpus`、`pnpm check:no-dom`、`pnpm check:unused`、`pnpm check:audit` 通过
- [ ] `pnpm check:notices` 通过（依赖变动后运行 `pnpm notices`；`pnpm ship` 会自动生成）
- [ ] `pnpm test:e2e` 通过
- [ ] `MDLEAF_BENCH_GATE=1 pnpm bench` 通过（含病态链接输入）
- [ ] `cargo fmt --check`、`cargo clippy -D warnings`、`cargo test` 通过
- [ ] 在干净的 Windows 10/11 虚拟机上安装、打开、保存、卸载
- [ ] 验证 `.md` 文件关联与单实例（安装包）
- [ ] 检查 `SHA256SUMS.txt` 与计划交付的安装包 / 便携版一致
- [ ] 交付说明（购买平台页面）包含变更、已知问题和签名状态

## 本地 Gitea 位置与备份

仓库自 v0.18.0 起以单一干净初始提交重建，旧历史中的废弃主机地址与账号引用已移除。源码仓库现托管在本机私有 Gitea：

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
