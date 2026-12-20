# Mdleaf 授权服务器与发码工具（@mdleaf/license-server）

独立的授权服务器 + 发码/管理 CLI + 密钥生成脚本 + 测试，供 Mdleaf 客户端激活与联网复核使用。

- 无任何第三方依赖，仅使用 Node 内置模块（`node:http`、`node:sqlite`、`node:crypto`、`node:util`）。
- 源码为 TypeScript，由 Node 原生类型擦除直接运行（要求 Node 22.18+ / 24+ / 26+，无需构建步骤）。
- 服务端只保存授权码的 SHA-256 哈希，不保存授权码明文；明文仅在 `issue` 时输出一次。
- 绑定邮箱，同一授权最多 **2 台设备**同时激活；激活成功签发 ECDSA P-256 令牌（默认 30 天有效，`validate` 成功会换发新令牌），客户端可离线验签，并在启动时与运行期间定期联网复核。

## 目录结构

```
tooling/license-server/
├── package.json
├── tsconfig.json
├── README.md
├── scripts/generate-keys.mjs   # 生成密钥对、导出/同步公钥到客户端
├── src/
│   ├── keys.ts                 # 授权码生成/规范化/哈希、密钥加载、令牌签发与验签
│   ├── store.ts                # SQLite 存储层（授权、设备名额）
│   ├── server.ts               # HTTP 服务（createServer / 环境变量启动）
│   └── cli.ts                  # 管理 CLI（issue/list/revoke/devices/release）
├── web/                        # 零依赖浏览器测试页（index.html / styles.css / app.js）
├── admin/                      # 零依赖管理后台（index.html / styles.css / app.js）
├── shop/                       # 自助购买与激活站（可接入测试或正式授权库；server.ts + public/ + admin/）
└── test/                       # vitest 测试（全部使用临时目录/临时 DB/临时密钥）
```

授权签名私钥默认保存在仓库外的 `~/.config/mdleaf/license-keys/`（`generate-keys.mjs` 与服务器默认路径一致，并拒绝把密钥写进仓库目录）；仓库根 `license-data/`（本地数据库）已在 `.gitignore` 中忽略，**禁止在仓库内保存任何私钥或提交生产数据库**。

## 1. 生成签名密钥

```bash
node tooling/license-server/scripts/generate-keys.mjs
```

- 私钥写入 `~/.config/mdleaf/license-keys/private.pem`（PKCS8, EC P-256，POSIX 下权限 `0600`），公钥写入同目录 `public.pem`（SPKI PEM）；`--keys-dir` 指定仓库目录内路径会被拒绝。
- 终端会打印 SPKI 公钥 PEM。
- 私钥已存在且未加 `--force` 时拒绝覆盖。
- `--force`：覆盖重新生成（**旧公钥签发的令牌将全部失效**）。
- `--sync-client`：把公钥写入客户端 `apps/editor/src/license/license-config.ts` 的 `PRODUCTION_LICENSE_PUBLIC_KEY` 常量（兼容旧版 `LICENSE_PUBLIC_KEY` 常量；若文件暂不存在则只提示、不报错；若已存在私钥则使用现有私钥导出公钥，不会重新生成）。
- 可选 `--keys-dir <dir>`、`--config <path>`（默认分别为 `~/.config/mdleaf/license-keys` 与 `apps/editor/src/license/license-config.ts`）。

示例：

```bash
# 首次生成并同步公钥到客户端配置
node tooling/license-server/scripts/generate-keys.mjs --sync-client

# 仅重新导出/同步公钥（不重新生成私钥）
node tooling/license-server/scripts/generate-keys.mjs --sync-client
```

## 2. 启动授权服务

```bash
# 在仓库根目录直接运行（推荐把 LICENSE_DB_PATH 设为绝对路径）
LICENSE_DB_PATH=/var/lib/mdleaf/licenses.db node tooling/license-server/src/server.ts

# 或通过 pnpm 脚本
pnpm --filter @mdleaf/license-server serve

# 本地开发：私钥不存在时自动生成到默认路径
LICENSE_DEV_KEY=1 node tooling/license-server/src/server.ts
```

> 注意：`LICENSE_DB_PATH` 若为相对路径，按**进程当前工作目录**解析（例如通过 `pnpm --filter` 启动时 cwd 是本包目录）。生产环境请使用**绝对路径**，避免数据库落到意外位置。

### 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `LICENSE_PORT` | `8787` | 监听端口 |
| `LICENSE_HOST` | `127.0.0.1` | 监听地址；反代部署保持本机监听即可 |
| `LICENSE_DB_PATH` | `license-data/licenses.db` | SQLite 数据库路径，相对进程 cwd；**建议使用绝对路径** |
| `LICENSE_PRIVATE_KEY_PATH` | `~/.config/mdleaf/license-keys/private.pem`（仓库外） | PKCS8 EC P-256 私钥 PEM；设置后相对 cwd 解析 |
| `LICENSE_DEV_KEY` | 未设置 | 设为 `1` 时，私钥文件缺失会自动生成到上述路径（仅本地开发） |
| `LICENSE_RATE_LIMIT_MAX` | `30` | 每 IP 每窗口最大请求数：`activate` 单独一桶，`validate`/`deactivate` 共用另一桶；`0` 关闭限速 |
| `LICENSE_RATE_LIMIT_WINDOW_MS` | `60000` | 限速窗口（毫秒） |
| `LICENSE_TRUST_PROXY` | 未设置 | 设为 `1` 时取 `X-Forwarded-For` **最后一个**地址作为客户端 IP（Nginx 的 `$proxy_add_x_forwarded_for` 会把真实地址追加在末尾；不要取首项，否则客户端可伪造） |
| `LICENSE_CORS_ORIGINS` | `*` | 允许跨源访问的来源白名单（逗号分隔，如 `http://tauri.localhost,https://license.example.com`；Tauri 桌面端 Origin 通常为 `http://tauri.localhost` 或 `tauri://localhost`，请按实际 WebView 请求头确认）。未设置或设为 `*` 时允许所有来源；配置白名单后仅对匹配的 `Origin` 回显 `Access-Control-Allow-Origin` 与 `Vary: Origin`。仅对公开 API（`/health`、`/api/license/*`）生效，后台与管理接口不返回跨域头 |
| `LICENSE_ADMIN_TOKEN` | 未设置 | 管理后台（`/admin` 与 `/api/admin/*`）的管理员令牌。未设置或去空白后为空时后台接口禁用（返回 `503 admin_disabled`）；设置后请求必须携带 `Authorization: Bearer <token>`。生产环境必须配置长随机令牌（建议 ≥ 32 字符，如 `openssl rand -hex 32` 生成），勿提交到仓库、勿打印到日志或截图；令牌短于 16 字符时启动日志仅打印一次警告，不阻止启动 |

私钥文件缺失且未设置 `LICENSE_DEV_KEY=1` 时，服务启动失败并打印清晰错误后退出。

### 数据库与备份

使用 Node 内置 `node:sqlite`（`DatabaseSync`），首次启动自动建表：

- `licenses(id, key_hash, email, status, note, created_at, revoked_at)`
- `devices(id, license_id, device_id, device_name, activated_at, last_seen_at, released_at)`

有效设备 = `released_at IS NULL` 且所属 license `status = 'active'`，最多 2 台。

备份：停止服务后复制 SQLite 文件即可（`LICENSE_DB_PATH`），建议定期备份到服务目录之外；数据库不含明文授权码，私钥文件请单独离线备份并限制访问权限（0600）。恢复时把数据库文件放回原路径并重新启动服务。

## 3. 管理 CLI（发码/解绑/吊销）

```bash
# 发码（明文授权码仅输出这一次，请立即发给用户）
node tooling/license-server/src/cli.ts issue --email user@example.com --note "订单号 #123"

# 列出授权（可按邮箱过滤）
node tooling/license-server/src/cli.ts list --email user@example.com

# 吊销：不带 --key 吊销该邮箱全部有效授权；带 --key 精确匹配
node tooling/license-server/src/cli.ts revoke --email user@example.com
node tooling/license-server/src/cli.ts revoke --email user@example.com --key MDLF-XXXX-XXXX-XXXX-XXXX

# 查看该邮箱的设备（含已释放）
node tooling/license-server/src/cli.ts devices --email user@example.com

# 释放设备名额（客服解绑/用户换设备）
node tooling/license-server/src/cli.ts release --email user@example.com --device <deviceId>
node tooling/license-server/src/cli.ts release --email user@example.com --all

# 可选：--db <path> 指定数据库（默认取 LICENSE_DB_PATH，否则 ./license-data/licenses.db）
# 可选：--json 输出 JSON，便于脚本或后续接入平台
node tooling/license-server/src/cli.ts --db /var/lib/mdleaf/licenses.db list --json
```

- `issue`：邮箱格式校验并规范化（`trim().toLowerCase()`）；若该邮箱已有 active 授权默认拒绝并提示，确需再发请加 `--force`。
- `revoke`：吊销后客户端 `activate` / `validate` / `deactivate` 返回 `403 license_revoked`。
- `release --device`：释放该设备名额（幂等）；`release --all`：释放该邮箱全部有效设备。
- 文本输出列以制表符分隔，字段稳定；`--json` 输出结构化结果。

### 手工发码与售后流程（当前阶段）

1. 用户下单后，在购买平台订单中确认购买邮箱与订单号。
2. 执行 `issue --email <购买邮箱> --note "<订单号>"`，把输出的明文授权码发给用户（只发一次，不要写入日志/文档）。
3. 用户换设备：先 `devices --email <邮箱>` 找到旧设备 `deviceId`，执行 `release --email <邮箱> --device <deviceId>`；或 `release --email <邮箱> --all` 释放全部名额。
4. 退款/撤销：执行 `revoke --email <邮箱>`（或加 `--key` 精确吊销），同时在 `note` 中保留订单信息便于审计。
5. 后续接入支付平台时，可在服务端增加一个平台 webhook 路由：校验平台签名后调用同一套 `store.issueLicense(...)` 并以订单号作 `note`/幂等键，再通过平台或邮件交付授权码；现有 REST 与 CLI 保持不变。

## 4. REST API

- 公开 API 响应为 JSON，统一带 CORS 头：`Access-Control-Allow-Methods: GET, POST, OPTIONS`、`Access-Control-Allow-Headers: Content-Type`；`Access-Control-Allow-Origin` 默认为 `*`，设置 `LICENSE_CORS_ORIGINS` 后只对白名单来源回显（并附 `Vary: Origin`）。后台页面（`/admin*`）与管理接口（`/api/admin/*`）同源访问，**不返回** `Access-Control-Allow-Origin`。
- 公开 API 的 `OPTIONS` 预检返回 `204`（空响应体）；后台路径的 `OPTIONS` 返回 `204` 但不带跨域头。
- 错误响应统一为 `{ code, message }`（`device_limit` 额外带 `maxDevices` 与 `devices`）。

### `GET /health`

`200 { "ok": true }`

### `POST /api/license/activate`

请求：`{ "email": "user@example.com", "key": "MDLF-XXXX-XXXX-XXXX-XXXX", "deviceId": "uuid", "deviceName": "Windows · Mdleaf" }`

- 邮箱规范化 `trim().toLowerCase()`；授权码去空白并转大写后校验格式。
- 已激活设备重复激活：更新 `lastSeenAt` / `deviceName`，不占新名额。
- 成功 `200`：

```json
{
  "token": "mdlf.<payloadB64url>.<sigB64url>",
  "email": "user@example.com",
  "licenseId": "lic_xxx",
  "maxDevices": 2,
  "devices": [
    {
      "deviceId": "uuid",
      "deviceName": "Windows · Mdleaf",
      "activatedAt": "2026-12-17T08:00:00.000Z",
      "lastSeenAt": "2026-12-17T08:00:00.000Z",
      "current": true
    }
  ]
}
```

- 错误：
  - `400 invalid_request`：参数缺失或格式错误（含邮箱、授权码格式、畸形 JSON）。
  - `403 invalid_license`：授权码不存在或邮箱不匹配（同一错误码，避免枚举）。
  - `403 license_revoked`：授权已吊销。
  - `409 device_limit`：有效设备已达 2 台，响应体额外包含 `maxDevices: 2` 与当前有效设备列表 `devices`。
  - `429 rate_limited`：按 IP 限速超限（见环境变量）。

### `POST /api/license/validate`

请求：`{ "email", "key", "deviceId" }`

- 成功 `200`：`{ "valid": true, "email", "licenseId", "maxDevices": 2, "devices": [...] }`，并更新该设备 `lastSeenAt`。
- `403 invalid_license` / `403 license_revoked` / `403 device_inactive`（设备未激活或已释放）/ `400 invalid_request`。

### `POST /api/license/deactivate`

请求：`{ "email", "key", "deviceId" }`

- 释放该设备名额（幂等，即使设备不存在或已释放也返回成功）。
- 成功 `200`：`{ "released": true }`。
- `403 invalid_license` / `403 license_revoked` / `400 invalid_request`。

### 签名令牌

- 算法：ECDSA P-256（prime256v1）+ SHA-256，签名格式 DER。
- 令牌：`mdlf.<base64url(UTF-8 JSON payload)>.<base64url(DER 签名)>`，base64url 无 padding。
- payload：`{ "v": 1, "licenseId": "lic_xxx", "email": "规范化邮箱", "deviceId": "设备 id", "iat": 毫秒时间戳, "exp": 过期毫秒时间戳 }`。令牌默认有效期 30 天（`LICENSE_TOKEN_TTL_MS`，测试可用 `tokenTtlMs` 覆盖）；`validate` 每次成功都会换发新令牌（响应含 `token` 与 `tokenExpiresAt`），客户端据此支持离线使用并在到期后转入只读。
- **签名对象**：payload 的 UTF-8 JSON 字节（即 base64url 解码后的 `payloadBytes`，包含字段顺序 `v, licenseId, email, deviceId, iat`）。
- 客户端验签（WebCrypto）：

```ts
const [prefix, payloadB64, sigB64] = token.split('.');
const payloadBytes = base64urlToBytes(payloadB64);
const sig = base64urlToBytes(sigB64);
const key = await crypto.subtle.importKey(
  'spki',
  pemToDer(LICENSE_PUBLIC_KEY),
  { name: 'ECDSA', namedCurve: 'P-256' },
  false,
  ['verify'],
);
const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, sig, payloadBytes);
```

> 注：Node `crypto.sign`/`crypto.verify` 与 WebCrypto 对 ECDSA 签名编码（DER vs IEEE P1363）的处理可能不同；令牌按契约使用 DER 编码，客户端验签前如使用 WebCrypto，需要按运行环境确认是否需将 DER 转换为 raw r||s（契约约定签名格式为 DER）。

## 5. 后台管理（查看用户激活与解除设备绑定）

授权服务内置一个零依赖、零构建、同源托管的管理后台，用于在浏览器查看全部授权（邮箱、状态、备注、时间）、每台设备的激活/最近活跃/释放历史以及概览统计，并支持**按邮箱解除设备绑定**（释放设备名额）。**发码、吊销仍通过 CLI（第 3 节）完成，后台仅提供解除设备绑定的写操作**。

### 启动示例

```bash
# 设置管理员令牌（生产请使用长随机令牌，勿提交到仓库或打印）
LICENSE_ADMIN_TOKEN="$(openssl rand -hex 32)" \
LICENSE_DB_PATH=/var/lib/mdleaf/licenses.db \
LICENSE_PRIVATE_KEY_PATH=/etc/mdleaf/private.pem \
node tooling/license-server/src/server.ts
```

启动后浏览器访问：`http://127.0.0.1:8787/admin`（生产环境经 HTTPS 反向代理访问 `https://<授权服务地址>/admin`）。

- 未设置 `LICENSE_ADMIN_TOKEN` 时：页面仍可打开，但会提示“后台未启用”，管理接口返回 `503 { code: 'admin_disabled' }`。
- 启动日志只提示后台是否启用及 `/admin` 路径，不会打印令牌；令牌短于 16 字符时会额外打印一次警告。
- 在登录框输入管理员令牌后，令牌仅保存在当前标签页的 `sessionStorage`（键 `mdleaf.license-admin-token`），关闭标签页或点击「退出」即清除；不会写入 `localStorage`。

### 管理接口

#### `GET /api/admin/licenses`

需要请求头 `Authorization: Bearer <LICENSE_ADMIN_TOKEN>`；令牌比较使用常量时间比较。管理接口使用独立按 IP 限速桶（与 `activate` / `validate` 配额互不影响，复用 `LICENSE_RATE_LIMIT_MAX` / `LICENSE_RATE_LIMIT_WINDOW_MS`），限速先于鉴权判定。

- 仅支持 `GET`，其它方法返回 `405 method_not_allowed`。
- 查询参数（可选）：
  - `q`：去空白后最长 200 字符（超长返回 `400 invalid_request`），不区分大小写匹配邮箱或备注（子串匹配）。
  - `status`：`active` 或 `revoked` 或留空；其它值返回 `400 invalid_request`。
- 响应 `200`：

```json
{
  "stats": {
    "totalLicenses": 2,
    "activeLicenses": 2,
    "revokedLicenses": 0,
    "activeDevices": 1,
    "totalDevices": 4
  },
  "maxDevices": 2,
  "generatedAt": "2026-12-17T08:00:00.000Z",
  "licenses": [
    {
      "id": "lic_xxx",
      "email": "user@example.com",
      "status": "active",
      "note": "订单号 #123",
      "createdAt": "2026-12-17T08:00:00.000Z",
      "revokedAt": null,
      "activeDevices": 1,
      "totalDevices": 2,
      "devices": [
        {
          "deviceId": "uuid",
          "deviceName": "Windows · Mdleaf",
          "activatedAt": "2026-12-17T08:00:00.000Z",
          "lastSeenAt": "2026-12-17T08:00:00.000Z",
          "releasedAt": null
        }
      ]
    }
  ]
}
```

- `stats` 始终基于全部数据，不受 `q` / `status` 筛选影响。
- `licenses` 按 `createdAt DESC, id DESC` 排序并应用筛选。
- 口径：`activeDevices` 仅当授权 `status = 'active'` 时统计 `releasedAt === null` 的设备；`totalDevices` 统计该授权下全部设备记录（含已释放）；`stats.activeDevices` 为各有效授权的有效设备数之和，`stats.totalDevices` 为全部设备记录数。
- 授权记录不返回 `keyHash`，设备记录不返回数据库自增 `id` / `licenseId`；不暴露授权码明文或私钥等敏感字段。

错误码：

- `401 unauthorized`：缺少或错误的 Bearer 令牌（附 `WWW-Authenticate: Bearer`）。
- `503 admin_disabled`：服务端未配置 `LICENSE_ADMIN_TOKEN`。
- `429 rate_limited`：按 IP 限速超限（先于鉴权判定，防止暴力猜测令牌）。
- `400 invalid_request`：`q` 超长或 `status` 非 `active` / `revoked`。
- `405 method_not_allowed`：非 `GET` 请求。

#### `POST /api/admin/release`

按邮箱解除该邮箱下全部授权（包含多个关联授权及已吊销授权）的当前有效设备名额，**不改变授权状态**。

需要请求头 `Authorization: Bearer <LICENSE_ADMIN_TOKEN>` 与 `Content-Type: application/json`；鉴权、独立限速与无通配 CORS 规则与 `GET /api/admin/licenses` 一致（限速先于鉴权判定）。

- 仅支持 `POST`，其它方法返回 `405 method_not_allowed`。
- 请求体为 JSON 对象，仅接受 `email` 字段：

```json
{ "email": "user@example.com" }
```

- `email` 必填字符串，会做 `trim().toLowerCase()` 规范化后校验邮箱格式；缺失或格式非法返回 `400 invalid_request`。
- 若该邮箱在 `licenses` 表中没有任何授权记录，返回 `404 { "code": "not_found", "message": "该邮箱没有授权记录" }`。
- 否则调用存储层释放该邮箱下所有当前未释放（`released_at IS NULL`）的设备记录（同一写事务内查询与更新），返回 `200`：

```json
{
  "email": "user@example.com",
  "released": 2,
  "deviceIds": ["uuid-1", "uuid-2"]
}
```

- 没有有效设备时返回 `{ "email": "user@example.com", "released": 0, "deviceIds": [] }`。
- **幂等**：重复调用不会报错；`released` 只统计本次实际释放的设备，响应不包含 `keyHash` 等敏感字段。
- 被吊销（`status = 'revoked'`）的授权同样会释放其未释放设备，便于清理记录（吊销授权在后台统计中 `activeDevices` 始终为 0）。

curl 示例：

```bash
curl -X POST https://<授权服务地址>/api/admin/release \
  -H "Authorization: Bearer $LICENSE_ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  --data '{"email":"user@example.com"}'
```

错误码：

- `401 unauthorized`：缺少或错误的 Bearer 令牌（附 `WWW-Authenticate: Bearer`）。
- `503 admin_disabled`：服务端未配置 `LICENSE_ADMIN_TOKEN`。
- `429 rate_limited`：按 IP 限速超限（与后台查询共用独立管理限速桶）。
- `400 invalid_request`：请求体非 JSON 对象、缺少/非法 `email` 或请求体超过 64KB。
- `404 not_found`：该邮箱没有授权记录。
- `405 method_not_allowed`：非 `POST` 请求。

### 页面与安全

- 静态页面由授权服务同源托管：`GET /admin`、`GET /admin/`（`index.html`），`GET /admin/app.js`，`GET /admin/styles.css`；白名单之外的文件名返回 `404`，非 `GET` 返回 `405`。静态页面不要求管理员令牌（只是页面壳，数据接口才校验令牌）。
- 后台响应带严格 CSP：`default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`，以及 `Cache-Control: no-store`、`X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer`。
- 页面所有动态数据通过 DOM API / `textContent` 渲染，不使用内联脚本、内联事件处理器或外部资源/CDN/字体。
- 后台路径不返回通配 `Access-Control-Allow-Origin: *`，与公开 API 的跨域策略隔离；请在生产环境经 HTTPS 反向代理访问，避免令牌明文传输。
- 功能：令牌登录与退出、刷新、数据生成时间、概览卡片（授权总数/有效/已吊销/当前有效设备/历史设备总数）、搜索与状态筛选（约 250ms 防抖，回车立即触发，过期请求自动取消）、授权表格与「查看设备/收起」展开设备明细（有效/已释放、时间本地格式化）。
- 按邮箱解除设备绑定：页面提供「按邮箱解除设备绑定」表单（邮箱输入框 + 「解除绑定」按钮），点击后进入二次确认（按钮变为「确认解除绑定」，约 4 秒未确认自动恢复），确认后调用 `POST /api/admin/release`（请求体 `{ email }`）；写请求期间按钮禁用防重复提交，并处理 401（回到登录区并清除令牌）、503、404/400 等错误。成功后自动按当前搜索/状态筛选条件刷新列表与统计（保持已展开行展开状态），并显示成功提示（如「已解除该邮箱下 N 台设备的绑定」）；错误与成功提示分别显示在独立的提示条中。
- 限制：发码与吊销仍通过 CLI（`cli.ts issue` / `cli.ts revoke`）完成；后台不提供单设备选择解绑。

## 6. 浏览器测试页（本地联调）

仓库内置一个零依赖、零构建的静态测试页 `tooling/license-server/web/`，由 `tooling/serve.mjs` 托管，可在浏览器中手工验证 `GET /health`、`POST /api/license/activate`、`POST /api/license/validate`、`POST /api/license/deactivate` 与“邮箱 + 授权码 + 设备绑定”流程。页面不提供发码或管理接口，发码仍通过 CLI 完成；用户无需注册账号，只需填写购买邮箱与授权码激活。

### 启动

```bash
# 终端 1：启动本地授权服务（使用临时数据库与开发密钥，避免污染生产数据）
LICENSE_DEV_KEY=1 LICENSE_DB_PATH=/tmp/mdleaf-license-test.db node tooling/license-server/src/server.ts

# 终端 2：启动静态测试页（等价于在 tooling/license-server 包目录运行 `pnpm web`）
pnpm --filter @mdleaf/license-server web
# → http://127.0.0.1:8790/
```

也可以直接在仓库根目录运行 `node tooling/serve.mjs tooling/license-server/web 8790`。页面默认 Base URL 为 `http://127.0.0.1:8787`，可在页面中修改，去掉末尾 `/` 后保存到本机 `localStorage`。

### CLI 发码示例

在仓库根目录执行（使用临时数据库时追加 `--db /tmp/mdleaf-license-test.db`）：

```bash
node tooling/license-server/src/cli.ts issue --email user@example.com --note "订单号 #123"
```

把输出的明文授权码（只输出一次）与购买邮箱填入页面“授权激活”即可。页面也可实时生成并复制这条命令。

### CORS 注意

- 授权服务默认 `LICENSE_CORS_ORIGINS=*`，`http://127.0.0.1:8790` 可直接跨源调用。
- 若服务端配置了 `LICENSE_CORS_ORIGINS` 白名单，必须把测试页来源加入，例如：
  `LICENSE_CORS_ORIGINS=http://127.0.0.1:8790,http://tauri.localhost`
  否则浏览器会拦截响应，页面会提示网络错误（请求日志中也会记录）。
- 页面由 `tooling/serve.mjs` 托管，默认 CSP 为 `script-src 'self'; base-uri 'none'; form-action 'none'`：脚本只能来自同源外部 `app.js`，页面不使用内联脚本、内联事件处理器或原生表单提交，也不加载任何外部资源/CDN/字体。

### 页面功能

- 服务器连接与健康检查（`GET /health`，10 秒超时，显示 HTTP 状态与响应 JSON）。
- 发码 CLI 命令生成/复制与常用 CLI 命令速查（`list`、`devices`、`release`、`revoke`）。
- 授权激活（`POST /api/license/activate`）：设备 ID 自动生成并持久化，可一键生成新设备 ID 模拟换设备/多设备；错误码给出中文提示，`device_limit` 显示 `maxDevices` 与现有设备列表。
- 令牌展示与解析：截断显示 + 可复制完整令牌；对 `mdlf.<payload>.<sig>` 做 base64url 解码展示 payload（`v`、`licenseId`、`email`、`deviceId`、`iat`、`exp`、本地时间与剩余天数），不验签。
- 授权校验（`POST /api/license/validate`）与二次确认解绑（`POST /api/license/deactivate`，3 秒内再次点击确认）；解绑后保留表单信息并标记令牌已解绑。
- 本地状态展示与「清除本地状态」、请求日志面板（时间、方法、路径、耗时、HTTP 状态、请求/响应体，最多最近 50 条，含网络错误）。

测试页使用独立 `localStorage` 键 `mdleaf.license-test.v1`，不会读写编辑器真实使用的本地存储键；授权码仅用于本机测试，请勿填入生产授权码。

### 可测试场景

1. 正常激活 → 校验续期 → 解绑 → 再次激活；
2. 同一设备重复激活不占新名额；
3. 生成两个新设备 ID 分别激活后，第三个设备激活触发 `device_limit`；
4. 输入错误邮箱或错误授权码触发 `invalid_license`；
5. 连续快速请求触发限速 `rate_limited`（默认 30 次/窗口，可用 `LICENSE_RATE_LIMIT_MAX` 调整）；
6. 执行 CLI `revoke` 后再校验/激活触发 `license_revoked`。

## 7. 客户端配置

客户端配置位于 `apps/editor/src/license/license-config.ts`：

- `LICENSE_API_URL`：正式 HTTPS 授权服务地址。**必须使用自有域名**（如 `https://license.example.com`），不得使用裸 IP：受信任证书通常签发给域名，裸 IP 证书有效期极短，且更换服务器 IP 会让已发布客户端全部无法校验。客户端源码不再内置任何默认地址，构建时通过环境变量 `MDLEAF_LICENSE_API_URL=https://你的域名` 注入（`apps/editor/tsdown.config.ts` 会拒绝裸 IP 与非 HTTPS 地址）；未设置时仍可做本地/CI 测试构建，但产物不包含授权地址、无法激活。`pnpm ship` 在构建前强制要求已设置该变量。更换地址后旧客户端仍需联网迁移或发新版。
- `PRODUCTION_LICENSE_PUBLIC_KEY`：生产授权公钥常量（最终由 `LICENSE_PUBLIC_KEY` 导出；仅 `MDLEAF_E2E=1` 测试构建可通过 `MDLEAF_LICENSE_PUBLIC_KEY` 覆盖），由 `generate-keys.mjs --sync-client` 自动写入。

## 8. 部署建议（Nginx + HTTPS）

1. 服务器安装 Node 22.18+（或 24/26），把私钥文件放到仅服务用户可读的位置（权限 0600），数据库放到如 `/var/lib/mdleaf/licenses.db`。
2. 服务仅监听 `127.0.0.1:8787`（默认），由 Nginx 终止 TLS 并反向代理。
3. 用 systemd 等守护进程管理并设置环境变量（至少 `LICENSE_DB_PATH` 绝对路径、`LICENSE_PRIVATE_KEY_PATH`、`LICENSE_TRUST_PROXY=1`）。
4. systemd 单元示例：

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
Environment=LICENSE_ADMIN_TOKEN=<至少32字符的随机令牌>
ExecStart=/usr/bin/node /opt/mdleaf/tooling/license-server/src/server.ts
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
```

5. Nginx 示例（证书路径与 `server_name` 按实际域名或 IP 填写）：

```nginx
server {
    listen 443 ssl http2;
    server_name _;

    ssl_certificate     /etc/ssl/mdleaf/fullchain.pem;
    ssl_certificate_key /etc/ssl/mdleaf/privkey.pem;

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
    server_name _;
    return 301 https://$host$request_uri;
}
```

6. 健康检查：`curl https://<授权服务地址>/health` 应返回 `{"ok":true}`。
7. 定期备份数据库文件；私钥离线备份，切勿放入代码仓库或公开渠道。若私钥泄露，立即用 `generate-keys.mjs --force` 轮换密钥并重新发布携带新公钥的客户端。

## 9. 自助购买与激活站（shop）

`tooling/license-server/shop/` 提供一个零第三方依赖、零构建的自助购买站与管理后台，用于「邮箱注册/登录 → 下单 → 模拟支付 → 自动发码 → 复制授权码（在 Mdleaf 桌面端激活）」流程，并给管理员提供同源后台查看用户、订单、授权码与设备激活记录。站点默认可按独立测试环境联调，也可直接接入正式授权库与正式授权服务：

- 邮箱 + 密码注册/登录 + 邮箱验证码/找回密码：页面提供「注册」/「登录」/「找回密码」三个模式。注册需校验邮箱格式、输入邮箱验证码（默认必填，`SHOP_EMAIL_VERIFICATION=0` 可关闭）并输入两次密码；登录输入邮箱与密码；找回密码通过邮箱验证码设置新密码。密码长度 8–128 位（按 Unicode 字符计，不 trim），使用 Node 内置 `node:crypto` 的 scrypt（`N=16384, r=8, p=1`，16 字节随机盐，32 字节派生密钥）哈希为 `scrypt$16384$8$1$<saltBase64url>$<hashBase64url>` 存入 `shop_customers.password_hash`，不保存明文；任何响应、管理后台与日志均不包含明文密码或密码哈希。HTTP 服务使用异步 scrypt（libuv 线程池）避免阻塞事件循环；不存在邮箱的登录也会执行一次等价 scrypt，抹平耗时差异。会话通过 `HttpOnly; SameSite=Lax; Path=/shop` Cookie 保持 7 天；重置密码会清除该账号全部旧会话。
- 邮箱验证码发送（SMTP）：通过内置零依赖 SMTP 客户端（支持隐式 TLS / STARTTLS，默认优先 AUTH PLAIN / LOGIN）发送 6 位数字验证码。验证码仅以带 `SHOP_SECRET` 的 SHA-256 哈希存库，10 分钟有效、单次使用、最多尝试 5 次，旧验证码在重发时作废；同一邮箱同一用途默认 60 秒冷却、每小时最多 5 次。未配置 `SHOP_SMTP_HOST` 时发送验证码接口返回 `503 email_not_configured`（`SHOP_EMAIL_VERIFICATION=0` 时仍可免验证码注册，找回密码仍需 SMTP 或管理员 CLI 重置）。
- 老账号兼容与防接管：旧商店库启动时检测 `shop_customers` 缺少 `password_hash` 列会自动 `ALTER TABLE` 追加（幂等，不删除或修改已有账号、订单与邮箱）。`password_hash` 为 `NULL` 的历史免密账号**不再允许任意首次登录者直接设置密码**：登录统一返回 `403 { code: 'password_setup_required', message: '该账号尚未设置密码，请使用“找回密码”通过邮箱验证码设置密码' }`；必须通过「找回密码」流程验证邮箱验证码后设置新密码（或由服务器管理员使用 `tooling/license-server/shop/cli.ts reset-password --email <email>` 人工重置），之后按正常密码登录。
- 真实支付回调（HMAC 签名）：`SHOP_PAYMENT_MODE=webhook` 关闭模拟支付，开启 `POST /shop/api/payments/webhook` 接收支付平台服务端回调；请求必须带 `X-Mdleaf-Timestamp` 与 `X-Mdleaf-Signature: sha256=<hex>`，签名对象为 `${timestamp}.${原始请求体}`，密钥为 `SHOP_PAYMENT_WEBHOOK_SECRET`（至少 16 字符）；校验时间戳窗口（默认 5 分钟）、HMAC-SHA256、订单号、金额与币种，按 `eventId` 幂等去重，成功后签发授权码并把订单置为已支付；已验证但订单已支付时幂等返回，不重复签发。默认 `SHOP_PAYMENT_MODE=mock` 保留本机/内测模拟支付（仅 mock 模式可用 `/pay`）。
- 审计日志：SQLite `shop_audit_logs` 记录注册、登录成功/失败、旧账号登录拦截、验证码发送/限流/发送失败、找回密码成功/失败、订单创建、模拟支付/支付回调结果、金额不符、管理员鉴权失败与解除设备绑定等事件，包含时间、动作、邮箱、客户端 IP 与简短详情（不记录密码、验证码、授权码明文或管理员令牌）；默认保留 90 天（`SHOP_AUDIT_RETENTION_DAYS=0` 关闭清理），管理员可通过 `GET /shop/api/admin/audit` 与后台页面「审计日志」查看/搜索。
- 请求防护与限流：所有 `/shop/api/*` 的写请求校验 `Origin`（若存在必须与 `Host` 同源）并拒绝 `Sec-Fetch-Site: cross-site`，JSON 接口要求 `Content-Type: application/json`；公开 API 与会话接口按 IP 分别限速（默认 120 次/分钟、20 次/分钟，超限返回 `429 rate_limited`），反向代理部署开启 `SHOP_TRUST_PROXY=1` 时取 `X-Forwarded-For` 最后一个合法地址作为客户端 IP。
- 购买与模拟支付：创建 pending 订单后点击「模拟支付并获取授权码」，服务端直接调用 `LicenseStore.issueLicense(...)` 在授权库签发真实授权记录（`note` 为订单号），不会产生真实扣款。
- 授权码安全：授权码明文仅以 AES-256-GCM 密文（密钥由 `SHOP_SECRET` 派生）存入商店库，仅在已登录且属于当前用户的订单响应、以及带管理员令牌的后台接口中解密返回；日志与错误不输出授权码或 `SHOP_SECRET`。
- 网页端不提供设备激活：普通用户在前台页面查看与复制授权码，并在「我的设备」中查看自己邮箱下的授权设备、复制完整设备 ID 与自助解绑；激活需在 Mdleaf 桌面端「设置 → 许可」输入购买邮箱与授权码完成，设备激活记录也可在管理员后台查看 / 管理，公开激活代理接口 `/shop/api/license/*` 已移除（统一返回 404）。
- **可独立测试也可接入正式环境**：使用独立的 SQLite 商店库；联调时指向独立测试授权库与测试授权服务实例（不影响生产授权库与生产数据库），上线时通过环境变量指向正式授权库与正式授权服务（见下文「接入正式授权库 / 正式授权服务」）。

目录：

```
tooling/license-server/shop/
├── server.ts          # 零依赖 HTTP 服务（Node 22.18 原生 TS 运行）
├── password.ts        # 零依赖密码哈希与校验（scrypt + 随机盐 + timingSafeEqual，含异步版本）
├── mail.ts            # 零依赖 SMTP 客户端（隐式 TLS / STARTTLS / AUTH PLAIN·LOGIN）
├── cli.ts             # 管理员 CLI：reset-password 人工重置密码（清除会话并写审计日志）
├── public/
│   ├── index.html     # 商店单页（中文界面，无内联脚本/样式）
│   ├── styles.css
│   └── app.js         # 注册/登录（双模式 + 校验）/订单/模拟支付/授权码复制/我的设备查看与自助解绑（全部使用 DOM API）
└── admin/
    ├── index.html     # 商店管理后台单页（中文界面，无内联脚本/样式）
    ├── styles.css
    └── app.js         # 管理员令牌登录、统计、搜索筛选、展开订单/设备、按邮箱解绑
```

### 本地联调启动

```bash
# 终端 1：启动开发模式授权服务实例（独立端口 8789 + 临时库，避免污染生产数据）
LICENSE_DEV_KEY=1 \
LICENSE_PORT=8789 \
LICENSE_HOST=127.0.0.1 \
LICENSE_DB_PATH=/tmp/mdleaf-test/licenses.db \
node tooling/license-server/src/server.ts

# 终端 2：启动商店测试站（同一临时授权库 + 独立商店库）
SHOP_LICENSE_API_URL=http://127.0.0.1:8789 \
SHOP_DB_PATH=/tmp/mdleaf-test/shop.db \
SHOP_LICENSE_DB_PATH=/tmp/mdleaf-test/licenses.db \
SHOP_SECRET="$(openssl rand -hex 24)" \
SHOP_ADMIN_TOKEN="$(openssl rand -hex 32)" \
SHOP_PORT=8791 \
node tooling/license-server/shop/server.ts
# 或：pnpm --filter @mdleaf/license-server shop
```

浏览器访问 `http://127.0.0.1:8791/shop/`；管理后台访问 `http://127.0.0.1:8791/shop/admin`。两个进程同时打开同一个测试授权库 `licenses.db`（SQLite WAL + 5 秒 busy timeout）；shop 签发后测试授权服务的激活接口可立即查到该授权。以上为独立测试环境示例，继续保留用于本地联调。

### 接入正式授权库 / 正式授权服务

将商店接入正式授权库与正式授权 API 时，只需把两个环境变量指向正式实例（以下为 Windows 示例，正式授权库路径与授权服务端口按实际部署填写）：

```powershell
$env:SHOP_LICENSE_DB_PATH = 'D:\mdleaf\data\licenses.db'
$env:SHOP_LICENSE_API_URL = 'http://127.0.0.1:8787'
$env:SHOP_SECRET = '<至少16字符随机串，例如 openssl rand -hex 24>'
$env:SHOP_ADMIN_TOKEN = '<长随机令牌，例如 openssl rand -hex 32>'
node tooling/license-server/shop/server.ts
```

Linux 等环境下等价写法为 `SHOP_LICENSE_DB_PATH=/var/lib/mdleaf/licenses.db` 与 `SHOP_LICENSE_API_URL=http://127.0.0.1:8787`（或经本机反代的正式 HTTPS 授权服务地址）。要点：

- `SHOP_LICENSE_DB_PATH` 必须指向正式授权服务实例实际使用的 `LICENSE_DB_PATH`；shop 与正式授权服务应使用同一系统用户运行，确保对 SQLite WAL 文件有读写权限。商店后台直接读取该授权库中的授权与设备记录。
- `SHOP_LICENSE_API_URL` 仍接受 http/https 地址校验，但商店前台已不再代理调用授权服务（公开激活代理接口已移除）；授权由 Mdleaf 桌面端直接与授权服务交互。
- 接入正式环境后，商店签发的是**正式授权码**，用户可在 Mdleaf 桌面端「设置 → 许可」输入购买邮箱与授权码激活；`GET /shop/api/config` 中 `testEnvironment` 为 `false`。
- **模拟支付仅用于内测阶段**：当前支付接口不接入真实支付渠道，不会产生真实扣款，也没有支付签名校验。公开运营前必须先接入真实支付（服务端校验平台 webhook 签名后再发码），否则应增加访问控制（仅内网 / VPN / 白名单 / 反向代理认证等），避免被任意用户免费领取正式授权码。

### 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `SHOP_HOST` | `127.0.0.1` | 商店监听地址；反向代理部署保持本机监听 |
| `SHOP_PORT` | `8791` | 商店监听端口（0–65535 整数；0 表示随机端口） |
| `SHOP_DB_PATH` | `license-data/shop.db` | 商店库（customers / sessions / orders）路径，相对进程 cwd 解析 |
| `SHOP_LICENSE_DB_PATH` | `license-data/licenses.db` | 授权库路径，相对进程 cwd 解析；应与授权服务实例的 `LICENSE_DB_PATH` 使用同一文件（测试实例或正式授权库，如 `D:\mdleaf\data\licenses.db`） |
| `SHOP_LICENSE_API_URL` | `http://127.0.0.1:8789` | 保留兼容的参数（必须是 http/https URL）；商店不再代理调用授权服务 |
| `SHOP_SECRET` | 无（必填） | 加密落库授权码的密钥材料，trim 后至少 16 字符；**不得泄露或提交到仓库**。直接启动时缺失或过短会启动失败，不会打印该值 |
| `SHOP_ADMIN_TOKEN` | 无（未设置则后台接口禁用） | 商店管理后台管理员令牌，trim 后保存；未设置或空白时 `/shop/api/admin/*` 返回 `503 admin_disabled`，`/shop/admin` 页面仍可打开但提示后台未启用。生产建议使用长随机令牌（例如 `openssl rand -hex 32`），**不要提交到仓库、不要打印或写入日志**；长度不足 16 字符时启动日志会打印一次警告（不打印令牌值）。后台地址 `https://<域名>/shop/admin` |
| `SHOP_PRICE_CENTS` | `2990` | 商品价格（分），非负整数（默认 ¥29.90） |
| `SHOP_SECURE_COOKIES` | 未设置 | 设为 `1` 时给会话 Cookie 追加 `Secure`；经 HTTPS 反代对外部署时必须设为 `1` |
| `SHOP_TRUST_PROXY` | 未设置 | 设为 `1` 时取 `X-Forwarded-For` **最后一个合法地址**作为客户端 IP（供限速分桶使用；Nginx 的 `$proxy_add_x_forwarded_for` 会把真实地址追加在末尾）。反向代理部署必须开启，否则所有请求会共用反代地址的配额 |
| `SHOP_SESSION_RATE_LIMIT_MAX` | `20` | 会话/认证接口 `/shop/api/session` 每 IP 每窗口限速次数上限；`0` 表示关闭 |
| `SHOP_SESSION_RATE_LIMIT_WINDOW_MS` | `60000` | 会话接口限速窗口（毫秒，正整数） |
| `SHOP_API_RATE_LIMIT_MAX` | `120` | 其他公开 `/shop/api/*` 接口每 IP 每窗口限速次数上限；`0` 表示关闭。管理后台接口 `adminRateLimitMax` 另有独立配额 |
| `SHOP_API_RATE_LIMIT_WINDOW_MS` | `60000` | 公开 API 限速窗口（毫秒，正整数） |
| `SHOP_EMAIL_VERIFICATION` | 启用 | 设为 `0` 时注册可免邮箱验证码（不推荐；找回密码仍需验证码或管理员重置）。默认注册必须邮箱验证码 |
| `SHOP_EMAIL_CODE_TTL_MS` | `600000` | 邮箱验证码有效期（毫秒，正整数） |
| `SHOP_EMAIL_CODE_COOLDOWN_MS` | `60000` | 同一邮箱同一用途重发验证码冷却（毫秒，非负整数；`0` 表示不限制） |
| `SHOP_EMAIL_CODE_HOURLY_MAX` | `5` | 同一邮箱每小时最多发送验证码次数（正整数） |
| `SHOP_SMTP_HOST` | 无（未设置时无法发送验证码） | SMTP 服务器主机名；设置后才启用 `POST /shop/api/email/send-code` 邮件发送。其他 `SHOP_SMTP_*` 配置存在但未设置本项会启动失败 |
| `SHOP_SMTP_PORT` | `465`（secure=1）或 `587` | SMTP 端口（1–65535） |
| `SHOP_SMTP_SECURE` | 未设置 | 设为 `1` 使用隐式 TLS（常见 465 端口）；未设置时连接后优先 STARTTLS，服务器不支持时默认拒绝明文发送（除非设置 `SHOP_SMTP_ALLOW_INSECURE=1`） |
| `SHOP_SMTP_USER` / `SHOP_SMTP_PASS` | 无 | SMTP 认证账号与密码，必须同时设置或同时留空；密码不写入日志 |
| `SHOP_SMTP_FROM` | 同 `SHOP_SMTP_USER` | 发件邮箱地址（需为合法邮箱） |
| `SHOP_SMTP_FROM_NAME` | `Mdleaf 商店` | 发件人显示名称 |
| `SHOP_SMTP_ALLOW_INSECURE` | 未设置 | 设为 `1` 允许在服务器不支持 STARTTLS 时明文发送（仅建议本地/可信内网中继） |
| `SHOP_PAYMENT_MODE` | `mock` | `mock`：启用模拟支付 `/pay`；`webhook`：关闭模拟支付，使用带 HMAC 签名的真实支付回调 |
| `SHOP_PAYMENT_WEBHOOK_SECRET` | 无 | 支付回调 HMAC 密钥（至少 16 字符）；`webhook` 模式必填。请使用长随机串（如 `openssl rand -hex 32`）并只保存在权限 0600 的环境文件中 |
| `SHOP_PAYMENT_WEBHOOK_TOLERANCE_MS` | `300000` | 支付回调时间戳允许偏差（毫秒，正整数，默认 5 分钟） |
| `SHOP_AUDIT_RETENTION_DAYS` | `90` | 审计日志保留天数（非负整数；`0` 表示不自动清理） |

### HTTP 接口

所有路径均以 `/shop` 前缀设计（Nginx `proxy_pass http://127.0.0.1:8791;` 不剥离前缀即可）。静态页面带严格 CSP：`default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`，以及 `Cache-Control: no-store`、`X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer`。请求体上限 64KB，JSON 接口的 `Content-Type` 不是 `application/json` 返回 `400 invalid_request`，畸形 JSON 返回 `400 invalid_request`，跨站写请求返回 `403 forbidden_origin`，超过限速返回 `429 rate_limited`，验证码错误返回 `400 invalid_code`、发送过频返回 `429 code_rate_limited`、未配置邮件返回 `503 email_not_configured` / `502 mail_failed`，支付回调未配置返回 `503 payment_not_configured`、签名无效/过期返回 `401 invalid_signature`、金额不符返回 `400 amount_mismatch`，方法不匹配返回 `405 method_not_allowed`，内部异常返回 `500 internal_error`，不泄漏堆栈或密钥。除 `/shop/api/config`、`/shop/api/session`、`/shop/api/logout` 以及 `/shop/api/admin/*` 外，`/shop/api/*` 均要求有效会话，否则返回 `401 { code: 'unauthorized', message: '请先登录' }`。

静态：

- `GET /shop` → `301` 到 `/shop/`；`GET /shop/` → `index.html`；`GET /shop/styles.css`、`GET /shop/app.js`（仅 GET，白名单之外返回 404）。
- `GET /shop/admin` → `301` 到 `/shop/admin/`；`GET /shop/admin/` → 管理后台 `index.html`；`GET /shop/admin/styles.css`、`GET /shop/admin/app.js`（仅 GET，白名单之外返回 404，复用同样严格 CSP 与安全头）。

API：

| 方法与路径 | 说明 |
| --- | --- |
| `GET /shop/api/config` | 商品配置：`{ productName, priceCents, currency: 'CNY', mockPayment, paymentMode: 'mock' \| 'webhook', emailVerificationRequired, testEnvironment: false }`（`mockPayment` 仅 `paymentMode=mock` 时为 `true`） |
| `POST /shop/api/session` | body `{ email, password, mode: 'register' \| 'login', code? }`。先校验 `mode`、密码（8–128 字符）与邮箱格式；`register` 时邮箱已存在返回 `409 { code: 'email_taken', message: '该邮箱已注册，请直接登录' }`（不覆盖原密码），开启邮箱验证时需校验并消费 6 位 `code`（无效返回 `400 invalid_code`），成功后创建账号、会话并返回 `200 { ok: true, mode: 'register', registered: true, customer: { email, createdAt } }`；`login` 时邮箱不存在或密码错误统一返回 `401 { code: 'invalid_credentials', message: '邮箱或密码不正确' }`（不区分两类错误、不创建会话），历史免密账号（`password_hash` 为 `NULL`）返回 `403 { code: 'password_setup_required', message }`（必须先通过找回密码或管理员重置设置密码，不再允许首次登录直接设置），密码正确返回 `200 { ok: true, mode: 'login', registered: false, passwordSet: false, customer }`；成功均创建会话并 `Set-Cookie` |
| `POST /shop/api/email/send-code` | 公共接口；body `{ email, purpose: 'register' \| 'reset' }`。校验邮箱与用途；`register` 用途邮箱已存在返回 `409 email_taken`；`reset` 用途邮箱不存在返回 `200 { ok: true }` 但不发送邮件（不暴露注册状态）；成功发送返回 `200 { ok: true, expiresInSeconds }`，不返回验证码；未配置邮件返回 `503 email_not_configured`；同一邮箱冷却/小时上限触发返回 `429 code_rate_limited`；发送失败返回 `502 mail_failed` |
| `POST /shop/api/password/reset` | 公共接口；body `{ email, code, password }`。校验密码长度（8–128）、邮箱格式与 6 位验证码（`reset` 用途）；验证码无效/过期/超次数/已使用返回 `400 invalid_code`；成功后更新 `password_hash`、删除该账号全部会话并返回 `200 { ok: true }`（不自动登录）。历史免密账号通过该接口设置首个密码 |
| `POST /shop/api/payments/webhook` | 支付平台服务端回调（无会话/Cookie）；JSON body `{ eventId, type: 'payment.succeeded', orderNo, amountCents, currency?: 'CNY', transactionId? }`；必须带 `X-Mdleaf-Timestamp`（Unix 秒）与 `X-Mdleaf-Signature: sha256=<hex>`，签名值为 `HMAC-SHA256(SHOP_PAYMENT_WEBHOOK_SECRET, \`${timestamp}.${rawBody}\`)`；校验通过后按 `eventId` 幂等处理，金额与订单一致则签发授权码并将订单置为已支付，返回 `200 { ok: true, orderNo, status: 'paid' }`；重复事件返回 `200 { ok: true, duplicate: true }`；订单已支付返回 `200 { ..., alreadyPaid: true }`（不重复发码）；未配置密钥返回 `503 payment_not_configured` |
| `POST /shop/api/logout` | 删除当前会话并清 Cookie，返回 `{ ok: true }`（无会话也返回 ok） |
| `GET /shop/api/me` | 返回 `{ customer: { email, createdAt } }` |
| `POST /shop/api/orders` | 创建 pending 订单，返回 `{ order: OrderDetail }`；订单号格式 `MD-YYYYMMDD-XXXXXX`，金额取 `SHOP_PRICE_CENTS`，产品名 `Mdleaf 永久授权` |
| `GET /shop/api/orders` | 返回当前用户订单 `{ orders: OrderDetail[] }`（按创建时间倒序）；`licenseKey` 仅对已支付订单解密返回 |
| `POST /shop/api/orders/:orderNo/pay` | 模拟支付：pending → 生成授权码、计算哈希、写入授权库并加密保存明文，更新订单为 `paid`，返回 `{ order: OrderDetail }`；已支付订单重复调用幂等返回同一订单与授权码，不重复签发。订单不属于当前用户或不存在返回 404 |
| `GET /shop/api/devices` | 需有效会话；返回当前会话邮箱的授权与设备：`{ maxDevices: 2, licenses: [{ licenseId, email, licenseStatus: 'active' \| 'revoked', orderNo, activeDevices, totalDevices, devices: [{ deviceId, deviceName, activatedAt, lastSeenAt, releasedAt }] }] }`。数据来自 `LicenseStore.listLicenses({ email })` 与 `listDevices(licenseId)`：授权按创建时间倒序，设备包含已释放记录（`releasedAt` 非空）且按 `id ASC`；`orderNo` 通过商店库订单的 `license_id` 关联（无订单为 `null`）；不返回 `keyHash`、密钥或管理字段 |
| `POST /shop/api/devices/unbind` | 需有效会话；body `{ licenseId, deviceId }`（均 trim 后非空且 ≤128 字符）。仅可解绑当前会话邮箱授权下的设备：成功返回 `200 { released: boolean, licenseId, deviceId }`（设备不存在或已释放时 `released: false`，幂等，不改变授权状态，不影响其他授权）；授权不存在或不属于当前账号返回 `404 { code: 'not_found', message: '设备不存在或不属于当前账号' }`；参数非法 / 畸形 JSON / 超 64KB 返回 `400 invalid_request`；非 `POST` 返回 `405 method_not_allowed`；未登录返回 `401 unauthorized` |
| `GET /shop/api/admin/data` | 管理后台数据（需 `Authorization: Bearer <SHOP_ADMIN_TOKEN>`），详见下文「商店管理后台」 |
| `GET /shop/api/admin/audit` | 审计日志（需管理员令牌）；查询参数 `limit`（1–500，默认 100）、`q`（匹配 action/email/detail）；返回 `{ logs: [{ id, createdAt, action, email, ip, detail }] }` |
| `POST /shop/api/admin/release` | 管理后台按邮箱解除设备绑定（需 `Authorization: Bearer <SHOP_ADMIN_TOKEN>`），详见下文「商店管理后台」 |

`POST /shop/api/session` 详细规则：

- 请求体：`{ email, password, mode, code? }`；`Content-Type` 必须为 `application/json`，畸形 JSON / 非对象 / 超过 64KB / 非法字段均返回 `400 { code: 'invalid_request', message }`。校验顺序为 `mode`（仅 `register` / `login`）→ 密码（字符串且长度 8–128）→ 邮箱格式；`register` 且开启邮箱验证时必须带 6 位 `code`。会话、发送验证码与找回密码接口共用按客户端 IP 的认证限速桶（默认 20 次/分钟，可通过 `SHOP_SESSION_RATE_LIMIT_MAX` 调整），超限在读取请求体与 scrypt 计算之前直接返回 `429 rate_limited`。
- 密码规则：字符串类型，按 Unicode 字符计长度 8–128，不 trim 密码本身（首尾空格保留并参与长度计算与哈希）；不满足返回 `400 { code: 'invalid_request', message: '密码长度需为 8–128 个字符' }`。
- 邮箱规则（商店注册/登录专用，不改变 license-server 全局 `isValidEmail`）：trim + 小写后长度 1–254；恰好一个 `@`；local part 1–64 字符，仅允许 `[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]`，不能以 `.` 开头/结尾、不能出现 `..`；域名至少两个标签、每标签 1–63 字符且仅字母数字/连字符、不能以 `-` 开头/结尾；TLD 至少 2 个字母或 `xn--` 形式字母数字；拒绝空白/控制字符。非法返回 `400 { code: 'invalid_request', message: '邮箱格式不正确' }`。
- 注册（`mode: 'register'`）：邮箱已存在（无论是否已设置密码）返回 `409 email_taken`，不覆盖已有账号；开启邮箱验证时先校验并消费 `register` 用途验证码（无效返回 `400 invalid_code`）；新邮箱写入 `shop_customers`（`id / email / created_at / password_hash`）、创建会话并 `Set-Cookie`，返回 `200 { ok: true, mode: 'register', registered: true, customer: { email, createdAt } }`。
- 登录（`mode: 'login'`）：邮箱不存在与密码错误统一返回 `401 invalid_credentials`，不创建会话（邮箱不存在时同样执行一次等价 scrypt，避免通过响应耗时枚举已注册邮箱）；`password_hash` 为 `NULL` 的历史免密账号返回 `403 password_setup_required`，必须先走找回密码/管理员重置；密码正确返回 `200 { ok: true, mode: 'login', registered: false, passwordSet: false, customer: { email, createdAt } }`。
- 哈希与校验：格式 `scrypt$16384$8$1$<saltBase64url>$<hashBase64url>`；校验时解析参数并限制上限（`N ≤ 2^20`、2 的幂、`r ≤ 32`、`p ≤ 16`、内存上限 256MB），重新计算后使用 `timingSafeEqual` 比较，格式非法返回 `false`。响应、日志和管理后台数据均不包含 `password`、`password_hash` 或哈希字符串。

`OrderDetail`：`{ orderNo, product, amountCents, currency, status: 'pending' | 'paid', createdAt, paidAt, licenseId, licenseKey, maxDevices: 2, activeDevices }`；`activeDevices` 按授权库当前有效设备数计算。公开激活代理接口 `/shop/api/license/activate`、`/shop/api/license/validate`、`/shop/api/license/deactivate` 已移除，访问统一返回 `404 { code: 'not_found', message: '接口不存在' }`。

用户设备接口说明：`GET /shop/api/devices` 与 `POST /shop/api/devices/unbind` 仅要求普通商店会话（`/shop/api/session` 登录后的 Cookie），不使用管理员令牌；服务端始终按当前会话邮箱限定，用户只能查看与解绑自己邮箱下的授权设备，无法访问或解绑其他用户的授权（越权按 `404 not_found` 处理，不泄露授权是否存在）。解绑仅释放设备名额、不吊销或改变授权状态；解绑后设备 `releasedAt` 置为当前时间，客户端使用该设备联网校验将返回 `403 device_inactive`，释放名额后可重新激活其他设备（同一授权最多 2 台）。

### 页面功能

- 顶部显示产品与价格（来自 `/shop/api/config`）、「正式授权码」与支付模式徽标（mock 模式显示「模拟支付（不产生真实扣款）」，webhook 模式显示「在线支付」）；购买区与提示文案按 `mockPayment` 动态切换，webhook 模式下待支付订单显示「刷新支付状态」而非模拟支付按钮。
- 未登录显示邮箱 + 密码注册/登录/找回密码卡片，带「注册」/「登录」/「找回密码」三个模式切换（`role="tablist"` / `aria-selected`，支持鼠标与方向键切换，切换时清空敏感字段、错误提示并显示/隐藏对应字段，默认「注册」）：
  - 注册模式：邮箱、确认邮箱、邮箱验证码（含「发送验证码」按钮与 60 秒重发倒计时）、密码、确认密码，按钮「注册并登录」；提示「请输入邮箱验证码并设置 8–128 位密码（两次输入需一致）」。
  - 登录模式：邮箱、密码（`autocomplete="current-password"`），按钮「登录」，提示「已有账号请输入邮箱和密码；忘记密码请切换到『找回密码』」。
  - 找回密码模式：邮箱、邮箱验证码（含发送按钮）、新密码、确认新密码，按钮「重置密码」；提示「通过邮箱验证码验证身份后设置新密码；重置成功后请重新登录」。
  - 前端提交前校验（不发请求）：邮箱格式、两次邮箱一致、6 位验证码（注册启用验证时与找回密码必填）、密码长度 8–128、两次密码一致及空值提示；错误显示在 `#auth-error`（`role="alert"`），非法输入框标记 `aria-invalid`。
  - 发送验证码：`POST /shop/api/email/send-code` 带 `{ email, purpose }`；成功提示「验证码已发送至 xxx，请在 10 分钟内输入」并启动冷却；`email_not_configured`、`code_rate_limited`、`mail_failed`、`email_taken` 等给出对应提示。
  - 提交注册/登录 `POST /shop/api/session`；找回密码提交 `POST /shop/api/password/reset` 成功提示「密码已重置，请使用新密码登录」并切回登录模式；老账号登录返回 `password_setup_required` 时自动切换到找回密码模式并保留邮箱。登录/注册成功进入已登录视图并清空密码、验证码与确认字段；`invalid_credentials` 提示「邮箱或密码不正确」；`invalid_code` 提示「验证码无效或已过期，请重新获取」；`email_taken` 提示「该邮箱已注册，请直接登录」并自动切换到登录模式（保留邮箱）；网络错误沿用通用错误提示。
  - 登录后显示账号栏与退出登录；退出后保留邮箱、清空密码与验证码并切回登录模式。
- 购买区：创建订单后展示待支付订单卡片，点击「模拟支付并获取授权码」显示授权码与复制按钮，并提示「授权码已签发，请在 Mdleaf 桌面端 设置 → 许可 输入购买邮箱与授权码完成激活」。
- 我的订单：订单号、状态（待支付/已支付）、金额、创建/支付时间、授权 ID、授权码与复制按钮；待支付订单可直接继续模拟支付。前台不提供网页设备激活表单或令牌展示；用户可在「我的设备」查看已绑定设备并自助解绑，设备激活记录也可在管理员后台查看 / 管理。
- 我的设备（查看与自助解绑）：登录 / 刷新后自动调用 `GET /shop/api/devices`；按授权展示（有 `orderNo` 显示订单号，否则授权 ID）、授权状态（有效 / 已吊销 / —）、有效设备数 / 上限（如 `1 / 2`）；每台设备显示完整 `deviceId`（不截断，带复制按钮）、设备名称、激活时间、最近活跃、状态徽标（有效 / 已释放）与释放时间。仅 `releasedAt === null` 的有效设备显示「解除绑定」按钮，点击进入二次确认（文本变为「确认解除绑定」，约 4 秒自动恢复），确认后调用 `POST /shop/api/devices/unbind` 并刷新设备列表与订单，成功提示「已解除设备绑定，名额已释放」；`released: false` 提示「该设备已处于解绑状态」并刷新；错误显示独立提示，401 回到登录区。空状态显示「暂无已绑定设备，请在 Mdleaf 桌面端激活授权」，卡片文案说明同一授权最多 2 台设备、换机可先解绑旧设备、新设备需在 Mdleaf 桌面端激活。
- 刷新页面通过 `/shop/api/me` 恢复会话；401 时回到登录区。

### 商店管理后台（`/shop/admin`）

管理后台与商店同源提供（静态页 `/shop/admin`、接口 `/shop/api/admin/*`），只读 + 按邮箱解除设备绑定，不提供发码 / 吊销 / 修改金额。

**登录方式**：浏览器访问 `https://<域名>/shop/admin`，输入服务端 `SHOP_ADMIN_TOKEN` 配置的管理员令牌后点击「进入后台」。令牌只保存在当前标签页 `sessionStorage`（键 `mdleaf.shop-admin-token`），刷新页面自动取数，点击「退出」清除；服务端未配置 `SHOP_ADMIN_TOKEN` 时页面仍可打开但提示后台未启用，接口返回 `503 admin_disabled`。

**审计日志**：后台页面底部「审计日志」卡片调用 `GET /shop/api/admin/audit?limit=100&q=...` 展示最近操作（时间、动作、邮箱、IP、详情），支持按动作/邮箱/详情搜索；日志不包含密码、验证码、授权码明文与管理员令牌，默认保留 90 天。

**功能**：

- 概览卡片：注册用户数、订单总数、已支付订单、待支付订单、模拟支付收入（基于 `revenueCents` 显示 ¥）、当前有效设备、历史设备总数。
- 按邮箱解除设备绑定：输入邮箱后点击「解除绑定」，4 秒内再次点击确认；调用 `POST /shop/api/admin/release` 释放该邮箱下全部当前有效设备，成功后刷新数据并提示「已解除该邮箱下 N 台设备的绑定」，错误单独提示。
- 搜索 / 筛选：搜索框匹配邮箱或订单号（防抖约 250ms，回车立即触发），订单状态下拉支持全部 / 已支付（`paid`）/ 待支付（`pending`）；请求使用 `AbortController` 取消过期响应。
- 用户与订单列表：按注册时间倒序显示注册用户（含 0 订单用户），展示邮箱、注册时间、订单数 / 已支付数、当前有效设备数；点击展开 / 收起查看订单。订单展示订单号、状态徽标、金额、创建 / 支付时间、授权 ID、授权状态（有效 / 已吊销 / —）、授权码（已支付显示完整文本 + 复制按钮，待支付显示 `—`）、设备（有效 / 总）以及设备明细表（设备 ID 完整展示原始值 + 复制按钮、设备名称、激活时间、最近活跃、状态 有效 / 已释放、释放时间）。桌面端激活提交的 `deviceId` 为本机硬件派生标识（`SHA-256("mdleaf-device-v1:" + MachineGuid)`，64 位十六进制），后台不做截断或掩码，直接展示授权库原始值并提供复制按钮便于客服核对。已展开用户按 email 记录并在刷新数据 / 重新登录后保持展开。
- 设备激活信息仅管理员可见 / 可管理；页面全部动态内容使用 DOM API 与 `textContent`（无 `innerHTML` / `eval`），复用商店同样严格 CSP。

**`GET /shop/api/admin/data?q=&orderStatus=`**

- 鉴权顺序：按 IP 独立限速（默认 60 次 / 60 秒，超限 `429 rate_limited`）→ 后台是否启用（`503 admin_disabled`）→ `Authorization: Bearer <token>`（缺失 / 错误 `401 unauthorized`，带 `WWW-Authenticate: Bearer`）→ 路由 / 方法 / 参数。
- 查询参数：`q` trim 后最长 200 字符（超长 `400 invalid_request`），不区分大小写匹配邮箱或订单号（子串）；`orderStatus` 为空 / `paid` / `pending`，其它返回 `400 invalid_request`。
- 响应 `200`：

```json
{
  "stats": {
    "customers": 2,
    "orders": 3,
    "paidOrders": 2,
    "pendingOrders": 1,
    "revenueCents": 5980,
    "activeDevices": 1,
    "totalDevices": 3
  },
  "priceCents": 2990,
  "generatedAt": "2026-12-20T08:00:00.000Z",
  "customers": [
    {
      "email": "user@example.com",
      "createdAt": "2026-12-20T08:00:00.000Z",
      "orders": [
        {
          "orderNo": "MD-20261220-ABC123",
          "product": "Mdleaf 永久授权",
          "amountCents": 2990,
          "currency": "CNY",
          "status": "paid",
          "createdAt": "2026-12-20T08:00:00.000Z",
          "paidAt": "2026-12-20T08:01:00.000Z",
          "licenseId": "lic_...",
          "licenseKey": "MDLF-...",
          "licenseStatus": "active",
          "activeDevices": 1,
          "totalDevices": 2,
          "devices": [
            {
              "deviceId": "...",
              "deviceName": "Windows · Mdleaf",
              "activatedAt": "2026-12-20T08:02:00.000Z",
              "lastSeenAt": "2026-12-20T08:02:00.000Z",
              "releasedAt": null
            }
          ]
        }
      ]
    }
  ]
}
```

- `stats` 始终基于全部数据（不受 `q` / `orderStatus` 过滤影响）：`revenueCents` 为 paid 订单金额之和；`activeDevices` 为 active 授权下未释放设备数之和；`totalDevices` 为全部设备记录数。
- 过滤规则：`q` 匹配邮箱时保留该用户全部订单（再按 `orderStatus` 过滤）；否则仅保留订单号匹配 `q` 的订单；`orderStatus` 非空时过滤订单状态。过滤后没有订单且邮箱不匹配 `q`（或设置了 `orderStatus` 且无匹配订单）的用户不返回；无任何过滤时返回全部注册用户（含 0 订单用户）。`customers` 按 `created_at DESC`、订单按 `created_at DESC, id DESC`、设备按 `id ASC` 排序。
- 响应不包含 `SHOP_ADMIN_TOKEN`、`SHOP_SECRET`、`key_hash`、数据库内部自增 id 等敏感字段；`licenseKey` 仅对 paid 订单解密返回（pending 为 `null`），授权状态为 `active | revoked | null`。

```bash
curl -sS -H "Authorization: Bearer $SHOP_ADMIN_TOKEN" \
  "https://<域名>/shop/api/admin/data?q=user@example.com&orderStatus=paid"
```

**`POST /shop/api/admin/release`**

- 请求体仅接受 `{ "email": "user@example.com" }`（复用邮箱规范化与校验；缺失 / 非法、畸形 JSON、超过 64KB 返回 `400 invalid_request`）。
- 若该邮箱在授权库中没有任何记录，返回 `404 { code: 'not_found', message: '该邮箱没有授权记录' }`。
- 否则释放该邮箱下全部当前未释放设备（含已吊销授权下的设备），返回 `200 { email, released, deviceIds }`；重复调用幂等，无有效设备时 `released` 为 `0`、`deviceIds` 为空数组。
- 仅支持 `POST`（其它方法 `405 method_not_allowed`）；未知 `/shop/api/admin/*` 返回 `404 not_found`。

```bash
curl -sS -X POST -H "Authorization: Bearer $SHOP_ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"email":"user@example.com"}' \
  https://<域名>/shop/api/admin/release
```

**安全说明**：

- `SHOP_ADMIN_TOKEN` 只通过 `Authorization: Bearer` 传递，服务端使用 SHA-256 后 `timingSafeEqual` 常量时间比较；令牌不会出现在任何响应、页面、日志或错误信息中。启动日志只打印后台是否启用与地址（不打印令牌值），长度不足 16 字符时打印一次警告。
- 管理接口独立按 IP 限速（默认 60 次 / 60 秒，先于鉴权判定，防止暴力猜测令牌），不占用公开 API 配额；不新增 CORS 头，仅同源访问。
- 后台静态页复用商店同样严格 CSP（仅同源 `admin/app.js`、`admin/styles.css`，无内联脚本 / 事件处理器 / 外链资源），动态内容全部使用 DOM API / `textContent`，令牌只存 `sessionStorage` 并提供退出清除。
- 请通过 HTTPS 反向代理访问 `/shop/admin`；疑似泄露时立即轮换 `SHOP_ADMIN_TOKEN`。后台只提供查询与按邮箱解绑，发码与吊销仍通过授权服务 CLI 完成。

### 生产 / 测试服务器部署示例（独立测试环境）

以下保留独立的测试授权服务实例（8789）与商店实例（8791）部署示例：二者仅监听 `127.0.0.1`，使用独立数据目录与测试签名密钥，互不影响正式授权服务（8787）。`SHOP_LICENSE_DB_PATH` 必须指向测试授权服务实例的 `LICENSE_DB_PATH`，两个服务使用同一系统用户运行以便并发访问 SQLite WAL 文件。若部署为接入正式授权库 / 正式授权服务的站点，参照上文「接入正式授权库 / 正式授权服务」替换 `SHOP_LICENSE_DB_PATH` 与 `SHOP_LICENSE_API_URL`，并先落实真实支付或访问控制。

```ini
# /etc/systemd/system/mdleaf-license-test.service
[Unit]
Description=Mdleaf License Server (test instance)
After=network.target

[Service]
Type=simple
User=mdleaf
WorkingDirectory=/opt/mdleaf
Environment=LICENSE_HOST=127.0.0.1
Environment=LICENSE_PORT=8789
Environment=LICENSE_DB_PATH=/var/lib/mdleaf-test/licenses.db
Environment=LICENSE_PRIVATE_KEY_PATH=/etc/mdleaf-test/private.pem
Environment=LICENSE_TRUST_PROXY=1
ExecStart=/usr/bin/node /opt/mdleaf/tooling/license-server/src/server.ts
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
```

```ini
# /etc/systemd/system/mdleaf-shop.service
[Unit]
Description=Mdleaf Shop (self-service test store)
After=network.target mdleaf-license-test.service

[Service]
Type=simple
User=mdleaf
WorkingDirectory=/opt/mdleaf
Environment=SHOP_HOST=127.0.0.1
Environment=SHOP_PORT=8791
Environment=SHOP_DB_PATH=/var/lib/mdleaf-test/shop.db
Environment=SHOP_LICENSE_DB_PATH=/var/lib/mdleaf-test/licenses.db
Environment=SHOP_LICENSE_API_URL=http://127.0.0.1:8789
Environment=SHOP_PRICE_CENTS=2990
Environment=SHOP_SECURE_COOKIES=1
Environment=SHOP_TRUST_PROXY=1
Environment=SHOP_PAYMENT_MODE=mock
# 正式收款时改为 SHOP_PAYMENT_MODE=webhook 并配置 SHOP_PAYMENT_WEBHOOK_SECRET
# Environment=SHOP_SMTP_HOST=smtp.example.com
# Environment=SHOP_SMTP_PORT=465
# Environment=SHOP_SMTP_SECURE=1
# Environment=SHOP_SMTP_USER=noreply@example.com
# Environment=SHOP_SMTP_PASS=<SMTP 密码或授权码>
# Environment=SHOP_SMTP_FROM=noreply@example.com
Environment=SHOP_SECRET=<至少16字符（建议32+字符）随机串，例如 openssl rand -hex 24>
Environment=SHOP_ADMIN_TOKEN=<长随机令牌，例如 openssl rand -hex 32>
ExecStart=/usr/bin/node /opt/mdleaf/tooling/license-server/shop/server.ts
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
```

> 建议把 `SHOP_SECRET` 与 `SHOP_ADMIN_TOKEN` 放到仅服务用户可读的 `EnvironmentFile`（权限 0600），不要写进仓库或日志。

Nginx（挂载在现有 HTTPS 站点的 `/shop/` 路径下；`proxy_pass` 不带尾部路径以保留 `/shop/...` 前缀）：

```nginx
location = /shop {
    return 301 /shop/;
}

location /shop/ {
    proxy_pass http://127.0.0.1:8791;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

可选：如测试授权服务也需要独立后台或健康检查，可在同一 Nginx 中用其它内部路径（如 `/test-license/`）反代到 `127.0.0.1:8789`，但不要暴露其 `/api/license/*` 给公网测试站以外的来源。上线后访问 `https://<域名>/shop/` 验证完整流程。

### 安全说明

- `SHOP_SECRET` 用于派生 AES-256-GCM 密钥加密落库授权码；泄露后可解密商店库内的全部授权码。请使用长随机串、限制文件权限、勿写入日志/截图/仓库；轮换后旧密文将无法解密，测试环境可直接清空商店库重新开始。
- `SHOP_ADMIN_TOKEN` 是商店管理后台唯一凭据，泄露后他人可查看全部注册用户、订单、授权码与设备记录，并可按邮箱解除设备绑定。请使用长随机令牌（建议 `openssl rand -hex 32`）、仅通过 HTTPS 访问 `/shop/admin`、放入权限 0600 的 `EnvironmentFile`，不要提交或打印；疑似泄露时立即轮换。
- 普通用户设备接口严格按会话邮箱隔离：只能查看 / 解绑本人邮箱授权下的设备，解绑仅释放设备名额、不吊销或改变授权状态；该能力不提供网页激活，新设备仍需在 Mdleaf 桌面端激活。
- 商店已采用邮箱 + 密码认证，密码以 scrypt + 随机盐哈希存储；已提供邮箱验证码注册、邮箱验证码找回密码、历史免密账号禁止首次登录直接设置密码（必须验证码重置或管理员 CLI 人工重置）、公开与认证接口按 IP 限流、写请求同源 Origin 校验、`Content-Type: application/json` 校验、异步 scrypt、支付回调 HMAC 签名校验与幂等去重，以及数据库审计日志与后台查看。生产部署务必配置 `SHOP_SMTP_HOST` 等 SMTP 参数，否则无法发送验证码；未配置 SMTP 时历史免密账号需由管理员运行 `node tooling/license-server/shop/cli.ts reset-password --email <email>` 人工设置密码。
- 模拟支付仅用于本地/内测：`SHOP_PAYMENT_MODE=mock` 时 `/shop/api/orders/:orderNo/pay` 会直接发码；正式收款前必须设置 `SHOP_PAYMENT_MODE=webhook` 并配置 `SHOP_PAYMENT_WEBHOOK_SECRET`，由支付平台服务端按上述 HMAC 规范回调 `POST /shop/api/payments/webhook`（若平台使用 RSA/官方 SDK 验签，可在 `handlePaymentWebhook` 的验签入口替换为对应逻辑，金额校验、事件幂等与发码复用同一流程）。
- 生产 HTTPS 部署务必设置 `SHOP_SECURE_COOKIES=1`，并确保商店只监听 `127.0.0.1`、由 Nginx 终止 TLS。

## 10. 测试

```bash
# 仓库根目录
pnpm test
pnpm lint
pnpm typecheck
pnpm check:unused
```

测试覆盖密钥生成/签名/验签、存储层设备名额与吊销、HTTP API（真实端口 + fetch + CORS/畸形 JSON/限速）、CLI（直接调用与子进程）以及 `generate-keys.mjs --sync-client`。所有测试使用 `mkdtemp` 临时目录/临时 DB/临时密钥，不会写入仓库 `license-data/` 或默认的仓库外密钥目录。