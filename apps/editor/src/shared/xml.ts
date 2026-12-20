/** 去掉 XML 1.0 不允许出现的字符（控制字符与 U+FFFE/U+FFFF）。 */
export function sanitizeXmlText(text: string): string {
  let result = '';
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    const invalid =
      code <= 8 ||
      code === 11 ||
      code === 12 ||
      (code >= 14 && code <= 31) ||
      code === 0xfffe ||
      code === 0xffff;
    if (!invalid) result += char;
  }
  return result;
}

/** 转义 XML 文本与属性值（含单双引号，可安全用于属性）。 */
export function escapeXml(text: string): string {
  return sanitizeXmlText(text)
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
    .replace(/"/gu, '&quot;')
    .replace(/'/gu, '&apos;');
}

/** 转义 XHTML 文本节点内容；引号在文本节点中无需转义。 */
export function escapeXmlContent(text: string): string {
  return sanitizeXmlText(text)
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;');
}
