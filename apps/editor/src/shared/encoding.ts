/** 字节数组与 Base64 的浏览器端转换工具。 */

/** 把字节数组编码为 Base64；分块拼接，避免大数组展开导致调用栈溢出。 */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}
