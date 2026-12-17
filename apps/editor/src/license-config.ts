/** 授权服务地址；部署后改为正式 HTTPS 地址 */
export const LICENSE_API_URL = 'https://compatible-laden-bloomberg-plains.trycloudflare.com';
/** ECDSA P-256 SPKI 公钥 PEM；由 tooling/license-server/scripts/generate-keys.mjs --sync-client 写入 */
export const LICENSE_PUBLIC_KEY =
  '-----BEGIN PUBLIC KEY-----\nMFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE/kuqgwbRx472FDzO5JMrULA2iCXK\nP6z4gXau8KMDJ7QWMaxYcKVKws7Y4tajqxssNg5xk23/s0nn58OVRValuQ==\n-----END PUBLIC KEY-----\n';
/** 购买页面链接；暂未接入支付平台，留空时界面隐藏/提示 */
export const PURCHASE_URL = '';
export const TRIAL_DAYS = 14;
export const MAX_DEVICES = 2;
