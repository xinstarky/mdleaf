# 发布与上线

本文介绍面向 Windows 10/11 x64 的开源发布流程。macOS 和 Linux 暂不在首发范围内。

## 发布产物

每次 `vX.Y.Z` 发布至少包含：

| 产物 | 来源 | 说明 |
| --- | --- | --- |
| `Mdleaf_X.Y.Z_x64-setup.exe` | `bundle/nsis/` | NSIS 安装包，注册文件关联 |
| `mdleaf.exe` | `target/release/mdleaf-desktop.exe` | 便携版，不写注册表 |
| `SHA256SUMS.txt` | 发布脚本或手动生成 | 校验和 |

发布产物只保留便携版 `mdleaf.exe` 和 NSIS 安装包，不再产出 MSI 与浏览器单文件版。

产物可通过 GitHub Releases 对外发布，并随附 `LICENSE` 与 `THIRD-PARTY-NOTICES.md`。

## 版本与标签

版本号的唯一来源是根目录的 `package.json`：

```bash
pnpm version:sync          # 同步到各包、Tauri、Cargo、README
pnpm version:check         # 发布前检查
```

版本号统一固定为 `1.0.x`，每次发布只递增最后一位（修订号），不再提升次版本号或主版本号。例如 `1.0.8 → 1.0.9`。

项目以 `1.0.0` 作为首个 MIT 开源版本，历史版本依次重编号为 `1.0.0`–`1.0.9`，后续按 `1.0.10` 递增。发布前请确认 `CHANGELOG.md` 与 `README.md` 中的版本号一致，标签格式为 `v1.0.x`（如 `v1.0.10`）。

## 检查与构建

仓库自带 GitHub Actions 工作流（`.github/workflows/ci.yml`），会运行 lint / typecheck / test / e2e / build / audit；本地提交前也请运行这些检查。

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm test:e2e
pnpm check:specs
pnpm check:no-dom
pnpm check:unused
pnpm check:audit
pnpm version:check
pnpm build
cargo fmt --manifest-path apps/desktop/src-tauri/Cargo.toml -- --check
cargo clippy --manifest-path apps/desktop/src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml
```

构建桌面端：

```bash
pnpm --filter @mdleaf/desktop exec tauri build --bundles nsis
```

构建时可以选择设置更新清单地址：

```bash
export MDLEAF_UPDATE_API_URL=https://updates.你的域名/updates/latest.json
```

该地址必须使用域名加 HTTPS，不能是裸 IP 或明文 HTTP。未设置时，构建产物不启用更新检查，其余功能不受影响。

## 更新清单发布（可选）

如果需要启用应用内更新，可以使用 `tooling/publish-updates.mjs` 把安装包、便携版和 `latest.json` 上传到静态更新目录：

```bash
node tooling/publish-updates.mjs --tag vX.Y.Z
```

以下环境变量必须指定：

- `MDLEAF_UPDATE_HOST`：目标服务器（如 `user@example.com`）；
- `MDLEAF_UPDATE_DIR`：服务器上的更新目录（如 `/srv/mdleaf/updates`）；
- `MDLEAF_UPDATE_PUBLIC_URL`：对外基础地址（如 `https://updates.example.com/updates`，仅支持域名 + HTTPS）。

可选环境变量：`MDLEAF_UPDATE_SSH_KEY`、`MDLEAF_UPDATE_SIGNING_KEY`；`--skip-upload` 表示只生成并打印清单，不上传文件。

说明：

- 清单包含版本号、发布时间、`CHANGELOG.md` 中对应版本的更新说明、安装包和便携版的 HTTPS 下载地址、文件大小与 SHA-256，以及顶层 `signature` 字段。签名算法为 ECDSA P-256 + SHA-256（IEEE P1363 原始 `r||s` 64 字节，Base64 编码）；签名对象是把各字段按固定顺序拼接、并带 UTF-8 字节长度前缀的规范化载荷（详见 `apps/editor/src/update/update-signing.ts` 与 `apps/desktop/src-tauri/src/update.rs`）。
- 更新签名私钥默认保存在 `%USERPROFILE%\.config\mdleaf\update-signing-key.pem`（也可用 `MDLEAF_UPDATE_SIGNING_KEY` 指定），绝不能提交到仓库。对应的公钥 `apps/desktop/src-tauri/update-public-key.pem` 会提交到仓库，并在构建时内嵌到桌面端与前端。发布脚本签名后会用仓库中的公钥自检，防止私钥与客户端公钥不匹配。
- 首次部署或轮换密钥时，运行 `node tooling/generate-update-keys.mjs`（`pnpm update:keys`）。该脚本默认不会覆盖已有私钥，私钥只能由项目所有者离线备份；一旦丢失私钥，就无法再为现有客户端签发更新，只能先用旧私钥签发一个包含新公钥的过渡版本。请勿把私钥放进仓库、聊天记录或网盘。
- 客户端 Rust（下载/安装路径）与前端（检查路径）都会强制验签，缺少签名、签名格式错误、内容被篡改或与内嵌公钥不匹配的清单都会被拒绝。E2E 测试通过构建期环境变量 `MDLEAF_E2E=1` 与 `MDLEAF_UPDATE_PUBLIC_KEY` 注入测试公钥；正式构建不接受这个覆盖值，仍以仓库中的公钥为准。
- 服务器需要预先配置免密 SSH 登录（把本机 `~/.ssh/id_ed25519.pub` 写入 `~/.ssh/authorized_keys`），脚本不会保存任何密码或令牌。
- 更新目录下的 `latest.json` 与 `files/` 需要返回 `Access-Control-Allow-Origin: *`（以及 `Cross-Origin-Resource-Policy: cross-origin`），否则桌面端 WebView 从 `tauri://localhost` 跨域读取清单时会被拦截，并显示「无法连接更新服务」。
- 验证方式：更新服务地址下的 `latest.json` 应返回当前版本清单并包含 `signature` 字段；安装包链接可以下载，且 SHA-256 与清单一致；带 `Origin: http://tauri.localhost` 的请求应返回 `Access-Control-Allow-Origin: *`。

## 代码签名

未签名的 Windows 可执行文件会触发 SmartScreen 警告。发布流水线支持 Authenticode 代码签名：

- Tauri 的 `bundle.windows.signCommand` 会在打包阶段对可执行文件与 NSIS 安装包调用 `node tooling/sign-windows.mjs %1`；配置了签名凭据时，还会复验产物签名。
- `tooling/sign-windows.mjs` 使用 `signtool.exe`（来自 Windows SDK；找不到时可通过 `MDLEAF_SIGNTOOL` 指定），签名摘要与时间戳摘要均为 SHA-256，默认时间戳地址为 `http://timestamp.digicert.com`（可用 `MDLEAF_SIGN_TIMESTAMP_URL` 覆盖）。验签时先执行 `signtool verify /pa /fd sha256`；如果证书链不受系统信任，会核对 Authenticode 状态与签名者指纹，确认产物未被篡改后给出自签名警告。
- 签名凭据按以下优先级读取，都保存在仓库之外，请勿提交证书、密码或私钥：
  1. `MDLEAF_SIGN_CERT_THUMBPRINT`：使用 Windows 证书存储中的代码签名证书（默认从当前用户存储查找，设置 `MDLEAF_SIGN_MACHINE_STORE=1` 可改用机器存储）；
  2. `MDLEAF_SIGN_PFX` + `MDLEAF_SIGN_PFX_PASSWORD`（或 `MDLEAF_SIGN_PFX_PASSWORD_FILE`）：使用 PKCS#12 文件；未设置时默认读取 `%USERPROFILE%\.config\mdleaf\windows-signing.pfx` 与同目录下的 `windows-signing-password.txt`。
- `node tooling/generate-windows-cert.mjs`（`pnpm windows:cert`）可以生成自签名代码签名证书用于本地测试，但**自签名证书不受 Windows 默认信任，无法消除 SmartScreen 的「未知发布者」提示**；取得受信任 CA 签发的 OV/EV 代码签名证书或云签名凭据后替换即可。
- 更新签名私钥只能保存在仓库之外（默认 `~/.config/mdleaf/update-signing-key.pem`），仓库工作区内不得保留私钥副本。
- 桌面端支持应用内更新（启用更新地址时）：用户点击「立即更新」后，应用会通过 Rust/WinHTTP 下载对应产物。安装版下载 NSIS 安装包，并以 `/S /UPDATE` 参数静默覆盖安装；便携版下载 `mdleaf-*.exe`，在退出后替换当前可执行文件并重新启动。下载过程强制使用 HTTPS，并校验更新清单的离线签名、文件大小与 SHA-256，任何一项不符都会拒绝执行。自动检查本身只读取版本信息，不会在后台自动下载或安装。

## 发布检查清单

- [ ] `pnpm release:check --tagged` 通过，确认版本字段、干净工作区和当前版本标签一致
- [ ] `pnpm lint`、`pnpm typecheck`、`pnpm test`、`pnpm check:specs`、`pnpm gfm:corpus`、`pnpm check:no-dom`、`pnpm check:unused`、`pnpm check:audit` 通过
- [ ] `pnpm check:notices` 通过（依赖变动后运行 `pnpm notices`）
- [ ] `pnpm test:e2e` 通过
- [ ] `MDLEAF_BENCH_GATE=1 pnpm bench` 通过（包含病态链接输入）
- [ ] `cargo fmt --check`、`cargo clippy -D warnings`、`cargo test` 通过
- [ ] `pnpm smoke:windows`、`pnpm smoke:windows-installer`、`pnpm smoke:windows-association`、`pnpm smoke:windows-filesystem`、`pnpm smoke:windows-print`、`pnpm smoke:windows-upgrade` 与 `pnpm smoke:windows-window-state` 通过（CI 的 `windows-release-smoke` 任务会构建 NSIS 安装包，并执行启动、静默安装/卸载、文件关联单实例转发、只读/占用/ACL 拒绝路径、WebView2 原生 PDF 落盘、覆盖升级和窗口状态跨重启恢复检查）
- [ ] 在干净的 Windows 10/11 虚拟机上完成安装、打开、保存和卸载
- [ ] 验证 `.md` 文件关联与单实例行为（安装包）
- [ ] 确认 `SHA256SUMS.txt` 与发布的安装包、便携版一致
- [ ] 安装包和便携版都带有 Authenticode 签名，并能通过 `node tooling/sign-windows.mjs --verify-only <file>` 验证（正式签名状态应为 `Valid`；自签名仅能校验完整性）
- [ ] 启用更新服务时，验证 `latest.json` 返回当前版本、包含 `signature`，下载链接可访问且响应带有 CORS 头
- [ ] 发布说明包含变更、已知问题和签名状态（如果使用自签名证书，需明确说明可能出现 SmartScreen 提示）
- [ ] 发布完成后运行 `pnpm release:check --remote`，核对 GitHub/Gitea 提交、标签、Release 资产及 SHA-256；Gitea API 需要认证时设置 `GITEA_TOKEN`，脚本不会输出令牌

## GitHub 发布

1. 确认当前提交已通过全部检查，并已升级版本号；
2. 创建并推送标签：`git tag -a vX.Y.Z -m "Mdleaf vX.Y.Z" && git push origin vX.Y.Z`；
3. 创建 GitHub Release：运行 `gh release create vX.Y.Z --title "Mdleaf vX.Y.Z"`，更新说明粘贴 `CHANGELOG.md` 中对应版本的段落，并上传安装包、便携版、`LICENSE`、`THIRD-PARTY-NOTICES.md` 与 `SHA256SUMS.txt`；
4. 如果启用了更新服务，再按上文发布 `latest.json` 及对应产物。

## 只有项目所有者能完成的事项

- 申请代码签名证书或云签名账号；
- 维护 GitHub 仓库、Security Advisories 与 Release；
- 如果后续支持 macOS：加入 Apple Developer Program，完成签名与公证。
