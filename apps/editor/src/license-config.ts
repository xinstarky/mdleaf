/** 授权服务地址；正式部署应为域名 + HTTPS（由 Nginx 反向代理终结 TLS）。
 * 构建时可通过环境变量 MDLEAF_LICENSE_API_URL 覆盖（见 apps/editor/tsdown.config.ts），
 * 便于切换域名而不改动源码；裸 IP 无法长期稳定签发受信任证书，不应作为正式地址。 */
declare const __MDLEAF_LICENSE_API_URL__: string | undefined;
const BUILD_LICENSE_API_URL: string =
  typeof __MDLEAF_LICENSE_API_URL__ === 'string' ? __MDLEAF_LICENSE_API_URL__.trim() : '';
export const LICENSE_API_URL: string =
  BUILD_LICENSE_API_URL !== '' ? BUILD_LICENSE_API_URL : 'https://189.105.68.114';
/** ECDSA P-256 SPKI 公钥 PEM；由 tooling/license-server/scripts/generate-keys.mjs --sync-client 写入 */
export const LICENSE_PUBLIC_KEY =
  '-----BEGIN PUBLIC KEY-----\nMFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE/kuqgwbRx472FDzO5JMrULA2iCXK\nP6z4gXau8KMDJ7QWMaxYcKVKws7Y4tajqxssNg5xk23/s0nn58OVRValuQ==\n-----END PUBLIC KEY-----\n';
/** 购买页面链接；暂未接入支付平台，留空时界面隐藏/提示 */
export const PURCHASE_URL = '';
export const TRIAL_DAYS = 14;
/** 授权令牌有效期（天）：有效期内允许离线使用，联网校验成功会换取新令牌 */
export const TOKEN_TTL_DAYS = 30;
export const MAX_DEVICES = 2;
