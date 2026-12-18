import type { SanitizePolicy } from './policy.js';

// biome-ignore lint/suspicious/noControlCharactersInRegex: 这里就是要识别并剥掉控制字符
const CONTROL_AND_SPACE = /[\u0000-\u0020\u007f]+/g;
const PROTOCOL = /^([a-zA-Z][a-zA-Z0-9+.-]*):/;

/**
 * 检查 URL 协议。判定前先剥掉 ASCII 空白与 C0 控制字符，
 * 否则 `java\tscript:` 这类绕过会漏网。相对地址与 `#fragment` 一律放行。
 * 返回 null 表示不允许。
 */
export function sanitizeUrl(url: string, policy: SanitizePolicy): string | null {
  const cleaned = url.replace(CONTROL_AND_SPACE, '');
  const match = PROTOCOL.exec(cleaned);
  if (!match) return url;
  const protocol = match[1]!.toLowerCase();
  return policy.allowedProtocols.has(protocol) ? url : null;
}

const URL_ATTRIBUTES = new Set([
  'href',
  'src',
  'xlink:href',
  'action',
  'formaction',
  'poster',
  'cite',
  'data',
  'background',
]);

/** 浏览器会当作 URL 加载/跳转的属性名（大小写不敏感）。 */
export function isUrlAttribute(name: string): boolean {
  return URL_ATTRIBUTES.has(name.toLowerCase());
}

export function isSrcsetAttribute(name: string): boolean {
  return name.toLowerCase() === 'srcset';
}

/** srcset 的每一项都是「URL [描述符]」，任何一项不安全就整项拒绝。 */
export function sanitizeSrcset(value: string, policy: SanitizePolicy): string | null {
  const candidates = value
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  for (const candidate of candidates) {
    const url = candidate.split(/\s+/u)[0] ?? '';
    if (url === '' || sanitizeUrl(url, policy) === null) return null;
  }
  return value;
}
