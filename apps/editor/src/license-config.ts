/** 授权服务地址；必须使用自有域名 + HTTPS（由 Nginx 反向代理终结 TLS）。
 * 由构建环境变量 MDLEAF_LICENSE_API_URL 注入（见 apps/editor/tsdown.config.ts），
 * 不再内置裸 IP 兜底：未配置时客户端明确提示“未配置授权服务”，而不是向一个
 * 无法稳定签发受信任证书的裸 IP 发请求。发布脚本 pnpm ship 会在构建前强制校验。 */
declare const __MDLEAF_LICENSE_API_URL__: string | undefined;
const BUILD_LICENSE_API_URL: string =
  typeof __MDLEAF_LICENSE_API_URL__ === 'string' ? __MDLEAF_LICENSE_API_URL__.trim() : '';
export const LICENSE_API_URL: string = BUILD_LICENSE_API_URL;
/** ECDSA P-256 SPKI 公钥 PEM；由 tooling/license-server/scripts/generate-keys.mjs --sync-client 写入 */
export const LICENSE_PUBLIC_KEY =
  '-----BEGIN PUBLIC KEY-----\nMFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE/kuqgwbRx472FDzO5JMrULA2iCXK\nP6z4gXau8KMDJ7QWMaxYcKVKws7Y4tajqxssNg5xk23/s0nn58OVRValuQ==\n-----END PUBLIC KEY-----\n';
/** 购买页面链接；暂未接入支付平台，留空时界面隐藏/提示 */
export const PURCHASE_URL = '';
export const TRIAL_DAYS = 14;
/** 授权令牌有效期（天）：有效期内允许离线使用，联网校验成功会换取新令牌 */
export const TOKEN_TTL_DAYS = 30;
export const MAX_DEVICES = 2;
