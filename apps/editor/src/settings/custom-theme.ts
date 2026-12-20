/**
 * 自定义主题 CSS：在现有主题之上叠加用户样式。
 *
 * 出于隐私与安全，应用前会移除 `@import`、外部 `url()`（只保留 `data:image/` 与
 * `#fragment`）、`expression(...)` 以及 `behavior:` / `-moz-binding:` 声明，
 * 避免样式触发外部网络请求或执行旧式脚本。结果只写入 `<style>.textContent`。
 */

export const CUSTOM_THEME_STYLE_ID = 'custom-theme-css';
export const CUSTOM_THEME_MAX_LENGTH = 65536;

export interface SanitizedCss {
  css: string;
  removed: number;
}

const DATA_IMAGE = /^data:image\//i;

function isIdentChar(ch: string | undefined): boolean {
  return ch !== undefined && /[A-Za-z0-9_-]/.test(ch);
}

function consumeString(input: string, start: number): number {
  const quote = input[start];
  let i = start + 1;
  while (i < input.length) {
    const ch = input[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === quote) return i + 1;
    i++;
  }
  return input.length;
}

function consumeComment(input: string, start: number): number {
  const end = input.indexOf('*/', start + 2);
  return end === -1 ? input.length : end + 2;
}

function isIdentStart(input: string, index: number): boolean {
  const ch = input[index];
  if (ch === undefined) return false;
  const prev = input[index - 1];
  if (prev !== undefined && (isIdentChar(prev) || prev === '\\')) return false;
  return isIdentChar(ch) || ch === '\\';
}

/** 解码 index 处的 CSS 转义（`\72`、`\000072 `、`\l`），非法转义返回 null。 */
function decodeCssEscape(input: string, index: number): { value: string; next: number } | null {
  if (input[index] !== '\\' || index + 1 >= input.length) return null;
  const next = input[index + 1]!;
  if (next === '\n' || next === '\r' || next === '\f') return null;
  if (/[0-9a-fA-F]/u.test(next)) {
    let j = index + 1;
    let hex = '';
    while (j < input.length && hex.length < 6 && /[0-9a-fA-F]/u.test(input[j]!)) {
      hex += input[j];
      j += 1;
    }
    // 十六进制转义后可跟一个空白作为分隔符
    if (j < input.length && /\s/u.test(input[j]!)) {
      if (input[j] === '\r' && input[j + 1] === '\n') j += 2;
      else j += 1;
    }
    const code = Number.parseInt(hex, 16);
    const value =
      code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)
        ? '\uFFFD'
        : String.fromCodePoint(code);
    return { value, next: j };
  }
  return { value: next, next: index + 2 };
}

/** 读取一个 CSS 标识符（含反斜杠转义），返回解码后的名字与结束位置。 */
function readCssIdent(input: string, start: number): { name: string; end: number } {
  let i = start;
  let name = '';
  while (i < input.length) {
    const ch = input[i]!;
    if (isIdentChar(ch) || ch.charCodeAt(0) >= 0x80) {
      name += ch;
      i += 1;
      continue;
    }
    if (ch === '\\') {
      const decoded = decodeCssEscape(input, i);
      if (decoded === null) break;
      name += decoded.value;
      i = decoded.next;
      continue;
    }
    break;
  }
  return { name, end: i };
}

/** 从 `(` 位置开始找配对的 `)`，跳过字符串、注释与转义；找不到返回 -1。 */
function findClosingParen(input: string, openIndex: number): number {
  let j = openIndex + 1;
  let depth = 1;
  while (j < input.length) {
    const current = input[j] ?? '';
    if (current === '/' && input[j + 1] === '*') {
      j = consumeComment(input, j);
      continue;
    }
    if (current === '"' || current === "'") {
      j = consumeString(input, j);
      continue;
    }
    if (current === '\\') {
      j += 2;
      continue;
    }
    if (current === '(') depth += 1;
    else if (current === ')') {
      depth -= 1;
      if (depth === 0) return j;
    }
    j += 1;
  }
  return -1;
}

const URL_FUNCTIONS = new Set(['url', 'image-set', '-webkit-image-set', 'src']);

/** image-set / src 等函数的参数里是否出现不安全的外部 URL（字符串或嵌套 url()）。 */
function containsUnsafeUrl(input: string, start: number, end: number): boolean {
  let k = start;
  while (k < end) {
    const ch = input[k] ?? '';
    if (ch === '/' && input[k + 1] === '*') {
      k = Math.min(end, consumeComment(input, k));
      continue;
    }
    if (ch === '"' || ch === "'") {
      const stop = Math.min(end, consumeString(input, k));
      if (!isSafeUrl(input.slice(k, stop))) return true;
      k = stop;
      continue;
    }
    if (isIdentStart(input, k)) {
      const ident = readCssIdent(input, k);
      if (ident.end > k && input[ident.end] === '(') {
        const close = findClosingParen(input, ident.end);
        if (close === -1 || close > end) return true;
        const name = ident.name.toLowerCase();
        if (name === 'url') {
          if (!isSafeUrl(input.slice(ident.end + 1, close))) return true;
        } else if (containsUnsafeUrl(input, ident.end + 1, close)) {
          // 任何嵌套函数（包括 cross-fade 等）都可能包着 url()/字符串，必须递归检查
          return true;
        }
        k = close + 1;
        continue;
      }
      k = Math.max(k + 1, ident.end);
      continue;
    }
    k += 1;
  }
  return false;
}

/** 移除 @import 规则（大小写不敏感、识别 CSS 转义写法，直到 `;` 或行尾）。 */
function stripImports(input: string): { css: string; removed: number } {
  let out = '';
  let i = 0;
  let removed = 0;
  while (i < input.length) {
    const ch = input[i] ?? '';
    if (ch === '/' && input[i + 1] === '*') {
      const stop = consumeComment(input, i);
      out += input.slice(i, stop);
      i = stop;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const stop = consumeString(input, i);
      out += input.slice(i, stop);
      i = stop;
      continue;
    }
    if (ch === '@') {
      const ident = readCssIdent(input, i + 1);
      if (ident.name.toLowerCase() === 'import') {
        let j = ident.end;
        while (j < input.length) {
          const current = input[j] ?? '';
          if (current === '"' || current === "'") {
            j = consumeString(input, j);
            continue;
          }
          if (current === '/' && input[j + 1] === '*') {
            j = consumeComment(input, j);
            continue;
          }
          if (current === ';') {
            j++;
            break;
          }
          if (current === '\n' || current === '\r') break;
          j++;
        }
        removed += 1;
        i = j;
        continue;
      }
    }
    out += ch;
    i++;
  }
  return { css: out, removed };
}

function isSafeUrl(rawContent: string): boolean {
  let inner = rawContent.trim();
  if (inner.length >= 2) {
    const first = inner[0];
    const last = inner[inner.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      inner = inner.slice(1, -1).trim();
    }
  }
  return DATA_IMAGE.test(inner) || inner.startsWith('#');
}

/**
 * 处理所有 url(...) 以及 image-set() 等可加载资源的函数：
 * 只保留 data:image/ 与 #fragment，其余替换为 none。函数名同样按 CSS 转义解码后识别。
 */
function sanitizeUrls(input: string): { css: string; removed: number } {
  let out = '';
  let i = 0;
  let removed = 0;
  while (i < input.length) {
    const ch = input[i] ?? '';
    if (ch === '/' && input[i + 1] === '*') {
      const stop = consumeComment(input, i);
      out += input.slice(i, stop);
      i = stop;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const stop = consumeString(input, i);
      out += input.slice(i, stop);
      i = stop;
      continue;
    }
    if (isIdentStart(input, i)) {
      const ident = readCssIdent(input, i);
      const name = ident.name.toLowerCase();
      if (URL_FUNCTIONS.has(name) && input[ident.end] === '(') {
        const close = findClosingParen(input, ident.end);
        if (close === -1) {
          out += 'none';
          removed += 1;
          i = input.length;
          continue;
        }
        const full = input.slice(i, close + 1);
        const content = input.slice(ident.end + 1, close);
        const safe =
          name === 'url' ? isSafeUrl(content) : !containsUnsafeUrl(input, ident.end + 1, close);
        if (safe) out += full;
        else {
          out += 'none';
          removed += 1;
        }
        i = close + 1;
        continue;
      }
      // 普通标识符整体消费，避免在标识符内部误判函数名（如 myurl(）
      if (ident.end > i) {
        out += input.slice(i, ident.end);
        i = ident.end;
        continue;
      }
    }
    out += ch;
    i++;
  }
  return { css: out, removed };
}

/** 移除所有 expression(...) 调用（含 CSS 转义写法、嵌套括号与字符串）。 */
function stripExpressions(input: string): { css: string; removed: number } {
  let out = '';
  let i = 0;
  let removed = 0;
  while (i < input.length) {
    const ch = input[i] ?? '';
    if (ch === '/' && input[i + 1] === '*') {
      const stop = consumeComment(input, i);
      out += input.slice(i, stop);
      i = stop;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const stop = consumeString(input, i);
      out += input.slice(i, stop);
      i = stop;
      continue;
    }
    if (isIdentStart(input, i)) {
      const ident = readCssIdent(input, i);
      if (ident.name.toLowerCase() === 'expression') {
        let j = ident.end;
        while (j < input.length && /\s/.test(input[j] ?? '')) j++;
        if (input[j] === '(') {
          const close = findClosingParen(input, j);
          removed += 1;
          i = close === -1 ? input.length : close + 1;
          continue;
        }
      }
      if (ident.end > i) {
        out += input.slice(i, ident.end);
        i = ident.end;
        continue;
      }
    }
    out += ch;
    i++;
  }
  return { css: out, removed };
}

const DANGEROUS_PROPERTIES = new Set(['behavior', '-moz-binding']);

/** 移除 behavior: 与 -moz-binding: 声明（直到 `;`、`}` 或输入末尾）。 */
function stripDangerousDeclarations(input: string): { css: string; removed: number } {
  let out = '';
  let i = 0;
  let removed = 0;
  while (i < input.length) {
    const ch = input[i] ?? '';
    if (ch === '/' && input[i + 1] === '*') {
      const stop = consumeComment(input, i);
      out += input.slice(i, stop);
      i = stop;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const stop = consumeString(input, i);
      out += input.slice(i, stop);
      i = stop;
      continue;
    }
    if (isIdentStart(input, i)) {
      const ident = readCssIdent(input, i);
      if (DANGEROUS_PROPERTIES.has(ident.name.toLowerCase())) {
        let j = ident.end;
        while (j < input.length && /\s/.test(input[j] ?? '')) j++;
        if (input[j] === ':') {
          // 只匹配声明块内（行首 / `{` 之后 / `;` 之后）的属性名
          let prev = i - 1;
          while (prev >= 0 && /\s/.test(input[prev] ?? '')) prev -= 1;
          if (prev < 0 || input[prev] === '{' || input[prev] === ';') {
            let quote: string | null = null;
            let depth = 0;
            let comment = false;
            while (j < input.length) {
              const current = input[j] ?? '';
              if (comment) {
                if (current === '*' && input[j + 1] === '/') {
                  comment = false;
                  j += 2;
                  continue;
                }
                j++;
                continue;
              }
              if (quote !== null) {
                if (current === '\\') {
                  j += 2;
                  continue;
                }
                if (current === quote) quote = null;
                j++;
                continue;
              }
              if (current === '/' && input[j + 1] === '*') {
                comment = true;
                j += 2;
                continue;
              }
              if (current === '"' || current === "'") {
                quote = current;
                j++;
                continue;
              }
              if (current === '\\') {
                j += 2;
                continue;
              }
              if (current === '(') {
                depth += 1;
                j++;
                continue;
              }
              if (current === ')') {
                if (depth > 0) depth -= 1;
                j++;
                continue;
              }
              if (depth === 0 && current === ';') {
                j++;
                break;
              }
              if (depth === 0 && current === '}') break;
              j++;
            }
            removed += 1;
            i = j;
            continue;
          }
        }
      }
      if (ident.end > i) {
        out += input.slice(i, ident.end);
        i = ident.end;
        continue;
      }
    }
    out += ch;
    i++;
  }
  return { css: out, removed };
}

export function sanitizeCustomCss(input: string): SanitizedCss {
  const source =
    input.length > CUSTOM_THEME_MAX_LENGTH ? input.slice(0, CUSTOM_THEME_MAX_LENGTH) : input;
  const imports = stripImports(source);
  const urls = sanitizeUrls(imports.css);
  const expressions = stripExpressions(urls.css);
  const declarations = stripDangerousDeclarations(expressions.css);
  return {
    css: declarations.css,
    removed: imports.removed + urls.removed + expressions.removed + declarations.removed,
  };
}

export function applyCustomThemeCss(css: string): SanitizedCss {
  const result = sanitizeCustomCss(css);
  const existing = document.getElementById(CUSTOM_THEME_STYLE_ID);
  if (result.css.trim() === '') {
    existing?.remove();
    return { css: '', removed: result.removed };
  }
  let style: HTMLElement | null = existing;
  if (style === null || style.tagName.toLowerCase() !== 'style') {
    existing?.remove();
    const created = document.createElement('style');
    created.id = CUSTOM_THEME_STYLE_ID;
    document.head.append(created);
    style = created;
  }
  style.textContent = result.css;
  return result;
}
