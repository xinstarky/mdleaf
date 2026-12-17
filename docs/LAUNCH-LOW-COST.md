# 低成本上线方案（方案 A）

首版以最低固定成本对外销售 Mdleaf（Windows x64 一次性买断）。核心取舍：**不买代码签名证书、不单独建官网、手工发码**，把固定开销压到服务器一年百元左右，其余成本只在成交时产生。

## 成本清单

| 项目 | 做法 | 成本 |
| --- | --- | --- |
| 销售渠道 | 面包多 / 爱发电商品页（个人可开、无保证金、按成交抽成）；淘宝虚拟店为备选（保证金约 1000 元，可退） | 0 固定 + 成交抽成 |
| 官网 | 不建站，商品页 + README 作为说明页 | 0 |
| 授权服务器 | 阿里云 / 腾讯云轻量应用服务器（2 核 2G，新客活动价约 99 元/年）；或香港轻量机免备案（约 20–30 元/月） | 约 100–300 元/年 |
| HTTPS | Let's Encrypt 免费证书 + Nginx 反向代理 | 0 |
| 发码 | 手工执行 `tooling/license-server/src/cli.ts issue` | 0 |
| 代码签名 | 首版不签名，商品页与交付说明中注明 SmartScreen 提示 | 0 |
| 软件著作权 | 暂不办理，后续可补 | 0 |

> 固定成本 = 服务器约百元/年，其余只在成交时产生平台抽成。
> 域名如已有可复用；使用国内服务器 + 自有域名需提前完成 ICP 备案（免费，周期 1–3 周），想立即上线可选香港轻量机免备案。

## 1. 销售渠道与商品页

1. 在面包多（或爱发电）创建数字商品：
   - 商品标题：`Mdleaf — Windows Markdown 编辑器（一次性买断）`
   - 价格：一次性买断价；说明包含 14 天全功能试用、最多 2 台设备、7 天无理由退款（见 `docs/REFUND.md`）
   - 交付内容：`Mdleaf_1.0.0_x64-setup.exe`、`mdleaf.exe`（便携版）、`mdleaf-portable.html`、`SHA256SUMS.txt`、`LICENSE`、`THIRD-PARTY-NOTICES.md`
2. 在商品页显著位置写明：
   - 激活需填写**购买时使用的邮箱**；
   - 同一授权最多 2 台设备，可在设置中解绑或联系客服释放名额；
   - **未签名提示**：安装/运行 Windows 可能弹出 SmartScreen「Windows 已保护你的电脑」，点击「更多信息 → 仍要运行」即可（见下方新手指引）；
   - 购买后授权码的交付方式（订单留言 / 邮件 / 平台私信）。
3. 记录商品页链接，用于填写客户端 `PURCHASE_URL`。

## 2. 部署授权服务器

### 2.1 服务器准备

- 系统：Ubuntu 22.04/24.04，2 核 2G 即可（授权 API 只有几 KB JSON 流量）。
- 安装 Node.js 22.18+ / 24+ / 26+（`tooling/license-server` 使用 Node 原生类型擦除与 `node:sqlite`，无需构建）。
- 代码：从本机私有 Gitea 拉取仓库，或仅拷贝 `tooling/license-server/` 目录到服务器。
- 私钥与数据库放在仓库目录之外，仅服务用户可读：

```bash
sudo mkdir -p /var/lib/mdleaf /etc/mdleaf
sudo chown -R mdleaf:mdleaf /var/lib/mdleaf /etc/mdleaf
# 将本机 tooling/license-server/keys/private.pem 上传到 /etc/mdleaf/private.pem
sudo chmod 600 /etc/mdleaf/private.pem
```

> **私钥**：使用 `tooling/license-server/keys/private.pem`（与客户端 `LICENSE_PUBLIC_KEY` 匹配）。离线备份到安全位置，绝不放入仓库或公开渠道。若私钥泄露，立即重新生成并发布携带新公钥的客户端。

### 2.2 systemd 服务

`/etc/systemd/system/mdleaf-license.service`：

```ini
[Unit]
Description=Mdleaf License Server
After=network.target

[Service]
Type=simple
User=mdleaf
WorkingDirectory=/opt/mdleaf
Environment=LICENSE_HOST=127.0.0.1
Environment=LICENSE_PORT=8787
Environment=LICENSE_DB_PATH=/var/lib/mdleaf/licenses.db
Environment=LICENSE_PRIVATE_KEY_PATH=/etc/mdleaf/private.pem
Environment=LICENSE_TRUST_PROXY=1
ExecStart=/usr/bin/node /opt/mdleaf/tooling/license-server/src/server.ts
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now mdleaf-license
curl http://127.0.0.1:8787/health   # 应返回 {"ok":true}
```

### 2.3 Nginx + HTTPS（Let's Encrypt）

将正式域名（示例 `license.example.com`）解析到服务器公网 IP，安装 Nginx 与 certbot：

```bash
sudo apt install -y nginx certbot python3-certbot-nginx
sudo certbot --nginx -d license.example.com
```

Nginx 站点配置参考：

```nginx
server {
    listen 443 ssl http2;
    server_name license.example.com;

    # 证书路径由 certbot 自动写入
    location / {
        proxy_pass http://127.0.0.1:8787;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}

server {
    listen 80;
    server_name license.example.com;
    return 301 https://$host$request_uri;
}
```

验证：`curl https://license.example.com/health` 返回 `{"ok":true}`。

### 2.4 数据库备份

- 数据库为单个 SQLite 文件 `/var/lib/mdleaf/licenses.db`，不含明文授权码。
- 定期停止服务后复制该文件到服务目录之外（建议每周一次，并验证可恢复）。
- 私钥单独离线备份并限制访问权限（0600）。

## 3. 客户端配置修改

修改 `apps/editor/src/license-config.ts`：

```ts
export const LICENSE_API_URL = 'https://license.example.com';
export const PURCHASE_URL = '<面包多/爱发电商品页链接>';
```

改完后必须重新构建全部产物（当前根目录 `mdleaf.exe` 与 NSIS 安装包是旧配置构建的）：

```bash
pnpm ship "release: configure license api and purchase url"
# 本地打安装包（需要 NSIS；MSI 可选）
pnpm --filter @mdleaf/desktop exec tauri build --bundles nsis
```

## 4. 打包与交付物

对外交付目录至少包含：

| 文件 | 说明 |
| --- | --- |
| `Mdleaf_1.0.0_x64-setup.exe` | NSIS 安装包（注册 `.md` 文件关联） |
| `mdleaf.exe` | 便携版，不写注册表 |
| `mdleaf-portable.html` | 浏览器单文件版 |
| `SHA256SUMS.txt` | 对最终交付产物本地生成 |
| `LICENSE` | Mdleaf 商业软件许可协议（一次性买断） |
| `docs/REFUND.md` | 退款政策 |
| `THIRD-PARTY-NOTICES.md` | 第三方组件许可证声明 |
| `PRIVACY.md` / `SECURITY.md` | 隐私说明与漏洞报告渠道 |

生成校验和：

```bash
sha256sum Mdleaf_1.0.0_x64-setup.exe mdleaf.exe mdleaf-portable.html > SHA256SUMS.txt
```

## 5. 上线前必改的文档项

以下位置的 GitHub 链接需替换为商品页 / 联系邮箱 / 官网地址：

- `README.md`（2 处）
- `README.en.md`（2 处）
- `SECURITY.md`（1 处）
- `PRIVACY.md`（1 处）
- `docs/REFUND.md`（1 处）

同时确认：

- `CHANGELOG.md` 1.0.0 的测试数字与实际一致（当前写 81 文件 / 917 用例，实际 87 文件 / 989 用例）。

## 6. 未签名说明与新手安装指引（放商品页）

```
首次运行提示「Windows 已保护你的电脑 / 未知发布者」属正常现象：
本版本尚未购买代码签名证书。请点击「更多信息」→「仍要运行」。
校验文件完整性：用 certutil -hashfile Mdleaf_1.0.0_x64-setup.exe SHA256
对比商品页/SHA256SUMS.txt 中的哈希值。
```

## 7. 发码与售后 SOP（手工）

```bash
# 1) 用户下单后，在平台订单中确认购买邮箱与订单号
node tooling/license-server/src/cli.ts issue --email user@example.com --note "面包多订单 #123"

# 2) 把明文授权码发给用户（只输出一次，不要写入日志/文档）

# 3) 用户换设备：查看并释放旧设备名额
node tooling/license-server/src/cli.ts devices --email user@example.com
node tooling/license-server/src/cli.ts release --email user@example.com --device <deviceId>
node tooling/license-server/src/cli.ts release --email user@example.com --all

# 4) 退款/撤销：吊销授权
node tooling/license-server/src/cli.ts revoke --email user@example.com
```

在服务器上执行时，按需加 `--db /var/lib/mdleaf/licenses.db`。

## 8. 发版与升级 SOP（手动，首版）

客户端暂未接入自动更新，新版本通过销售平台替换交付文件 + 通知用户覆盖安装。

### 8.1 发布新版本

1. 升版本号（只有用户明确要求「更新版本」时才升）：
   ```bash
   # 修改根 package.json 的 version
   pnpm version:sync
   pnpm version:check
   ```
2. 更新 `CHANGELOG.md`（新增对应版本段落）与 README 中的版本/测试数字。
3. 跑发布检查：
   ```bash
   pnpm lint && pnpm typecheck && pnpm test && pnpm test:e2e
   pnpm ship "release: vX.Y.Z"
   ```
4. 本地打安装包（需要 NSIS；MSI 可选）：
   ```bash
   pnpm --filter @mdleaf/desktop exec tauri build --bundles nsis
   ```
5. 从构建产物取出并重新生成校验和：
   - `Mdleaf_X.Y.Z_x64-setup.exe`
   - `mdleaf.exe`（便携版）
   - `mdleaf-portable.html`
   - `SHA256SUMS.txt`（用第 4 节命令对最终产物生成）

### 8.2 上架与通知用户

1. 在销售平台把商品交付文件替换为新版（旧版可保留一个版本，便于回退）。
2. 通过平台订单留言 / 邮件 / 私信通知已购用户：新版本号、主要变更（从 CHANGELOG 提取）、下载方式、是否需要重新激活（正常不需要）。
3. 建议在商品页/公告保留当前最新版本号与 `SHA256SUMS.txt`，便于用户核对。

### 8.3 升级兼容性约定

- 用户的授权状态保存在本机 `localStorage`（`mdleaf.license.v1`），授权与设备名额在授权服务器端；**覆盖安装/升级不需要重新购买或激活**。
- 升级不要改动 `localStorage` 中许可证存储结构；如必须改动需做迁移并兼容旧键。
- 授权服务 API（`/api/license/*`）保持 v1 向后兼容；新增字段可加，不要删除或改名已有字段。
- 客户端升级后若修改了 `LICENSE_PUBLIC_KEY`，旧令牌会失效，需用户重新激活——无特殊原因不要轮换公钥。

### 8.4 回退

- 用户在销售平台可重新下载上一版本覆盖安装；
- 服务端只需保留旧版对应的 API 兼容性，数据库结构变更前先备份 `/var/lib/mdleaf/licenses.db`。

### 8.5 自动更新的前置条件（后续）

接入 Tauri updater 前需要：固定 HTTPS 域名、更新签名密钥对（`tauri signer generate`，私钥不入库）、静态托管 `latest.json` 与安装包（OSS/COS 或服务器静态目录）、并改为每次发版升版本号（版本号比较是自动更新的依据）。NSIS 支持自动更新，MSI 仍仅手动分发。

## 9. 上线检查清单

- [ ] 轻量服务器就绪，Node 22.18+ / 24+ / 26+ 已安装
- [ ] 私钥已上传并设为 600，离线备份完成
- [ ] systemd 服务运行，`/health` 本机返回 `{"ok":true}`
- [ ] 域名解析完成，Nginx + Let's Encrypt 生效，`https://<域名>/health` 返回 `{"ok":true}`
- [ ] `LICENSE_API_URL`、`PURCHASE_URL` 已填写并重新构建
- [ ] `pnpm version:check`、`pnpm lint`、`pnpm typecheck`、`pnpm test`、`pnpm test:e2e` 通过
- [ ] 新构建的安装包 / 便携版在干净 Windows 机器上完成安装、激活、保存、卸载验证
- [ ] `SHA256SUMS.txt` 与交付产物一致
- [ ] 商品页包含：价格、设备限制、退款政策、未签名提示、交付物清单
- [ ] 文档中 8 处 GitHub 链接已替换
- [ ] 手工发码 / 解绑 / 吊销流程自测一次（用测试邮箱）

## 10. 后续升级路径（非首版必需）

1. 购买 OV 代码签名证书（代理比价可到千元出头），签名后消除 SmartScreen 提示；
2. 销售平台订单 webhook 接入授权服务，自动发码；
3. 补办软件著作权登记；
4. 建中英双语官网与购买下载页；
5. 自动更新（Tauri updater）；
6. macOS / Linux 构建与签名。
