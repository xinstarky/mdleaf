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

/** 移除 @import 规则（大小写不敏感，直到 `;` 或行尾）。 */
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
    if (
      ch === '@' &&
      input.slice(i, i + 7).toLowerCase() === '@import' &&
      !isIdentChar(input[i + 7])
    ) {
      let j = i + 7;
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

/** 处理所有 url(...)：只保留 data:image/ 与 #fragment，其余替换为 none。 */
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
    if (input.slice(i, i + 4).toLowerCase() === 'url(' && !isIdentChar(input[i - 1])) {
      let j = i + 4;
      let quote: string | null = null;
      let depth = 1;
      let closed = false;
      while (j < input.length) {
        const current = input[j] ?? '';
        if (quote !== null) {
          if (current === '\\') {
            j += 2;
            continue;
          }
          if (current === quote) quote = null;
          j++;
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
          depth -= 1;
          if (depth === 0) {
            closed = true;
            break;
          }
          j++;
          continue;
        }
        j++;
      }
      if (!closed) {
        out += 'none';
        removed += 1;
        i = input.length;
        continue;
      }
      const full = input.slice(i, j + 1);
      const content = input.slice(i + 4, j);
      if (isSafeUrl(content)) out += full;
      else {
        out += 'none';
        removed += 1;
      }
      i = j + 1;
      continue;
    }
    out += ch;
    i++;
  }
  return { css: out, removed };
}

/** 移除所有 expression(...) 调用（含嵌套括号与字符串）。 */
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
    if (
      (ch === 'e' || ch === 'E') &&
      input.slice(i, i + 10).toLowerCase() === 'expression' &&
      !isIdentChar(input[i - 1])
    ) {
      let j = i + 10;
      while (j < input.length && /\s/.test(input[j] ?? '')) j++;
      if (input[j] === '(') {
        let depth = 0;
        let quote: string | null = null;
        let k = j;
        while (k < input.length) {
          const current = input[k] ?? '';
          if (quote !== null) {
            if (current === '\\') {
              k += 2;
              continue;
            }
            if (current === quote) quote = null;
            k++;
            continue;
          }
          if (current === '"' || current === "'") {
            quote = current;
            k++;
            continue;
          }
          if (current === '\\') {
            k += 2;
            continue;
          }
          if (current === '(') depth += 1;
          else if (current === ')') {
            depth -= 1;
            if (depth === 0) {
              k++;
              break;
            }
          }
          k++;
        }
        removed += 1;
        i = k;
        continue;
      }
    }
    out += ch;
    i++;
  }
  return { css: out, removed };
}

const DANGEROUS_PROPERTIES = ['behavior', '-moz-binding'] as const;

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
    let matchedName: string | null = null;
    for (const name of DANGEROUS_PROPERTIES) {
      if (input.slice(i, i + name.length).toLowerCase() === name && !isIdentChar(input[i - 1])) {
        let j = i + name.length;
        if (isIdentChar(input[j])) continue;
        while (j < input.length && /\s/.test(input[j] ?? '')) j++;
        if (input[j] !== ':') continue;
        // 只匹配声明块内（行首 / `{` 之后 / `;` 之后）的属性名
        let prev = i - 1;
        while (prev >= 0 && /\s/.test(input[prev] ?? '')) prev -= 1;
        if (prev >= 0 && input[prev] !== '{' && input[prev] !== ';') continue;
        matchedName = name;
        break;
      }
    }
    if (matchedName !== null) {
      let j = i + matchedName.length;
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
