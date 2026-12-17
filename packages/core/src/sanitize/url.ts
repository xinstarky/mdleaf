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
