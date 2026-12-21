/**
 * 预览与各界面渲染结果的远程内容阻止：
 * 在 DOM 插入前移除 `http://`、`https://` 与协议相对地址的资源引用，
 * 覆盖 `<img>`、媒体/嵌入元素、SVG 资源元素、会静默外发的 `ping`/表单目标/预加载
 * 资源属性以及内联样式中的外部 `url()`，
 * 避免打开不受信任文档或模型输出时产生第三方请求（泄露 IP 与阅读时间）。
 *
 * 导出的 HTML / PDF / EPUB / 静态站点不经过这里，仍保留文档原始远程图片地址
 * （见 PRIVACY.md「网络访问」）。
 */
import { sanitizeCustomCss } from '../settings/custom-theme.js';

export interface RemoteContentOptions {
  /** 被阻止图片的本地化替代文字前缀 */
  readonly label?: string | undefined;
}

/** 任意 http(s) 协议写法（含 `http:host` 这类省略双斜杠、浏览器仍会解析为远程地址的形式） */
const REMOTE_SCHEME = /^https?:/iu;
/** 协议相对地址（含浏览器 URL 解析器会当成斜杠的反斜杠变体，如 `\\host`、`\/host`） */
const PROTOCOL_RELATIVE = /^[\\/]{2}/u;

// biome-ignore lint/suspicious/noControlCharactersInRegex: 需要识别浏览器 URL 解析时会被移除的控制字符
const CONTROL_AND_SPACE = /[\u0000-\u0020\u007f]+/gu;

/** 判断一个 URL 属性值是否指向远程 http(s) 资源（忽略空白/控制字符与控制字符混淆）。 */
function isRemoteResourceUrl(value: string): boolean {
  const cleaned = value.replace(CONTROL_AND_SPACE, '');
  return REMOTE_SCHEME.test(cleaned) || PROTOCOL_RELATIVE.test(cleaned);
}

function srcsetHasRemote(value: string): boolean {
  return value.split(',').some((entry) => {
    const candidate = entry.trim();
    if (candidate === '') return false;
    const url = candidate.split(/\s+/u)[0] ?? '';
    return isRemoteResourceUrl(url);
  });
}

/** `ping` 是空格分隔的 URL 列表，只要其中任一地址指向远程主机就需要整体移除。 */
function pingHasRemote(value: string): boolean {
  return value.split(/\s+/u).some((entry) => entry !== '' && isRemoteResourceUrl(entry));
}

const RESOURCE_ATTRIBUTES: Record<string, readonly string[]> = {
  source: ['src', 'srcset'],
  video: ['src', 'poster'],
  audio: ['src'],
  track: ['src'],
  input: ['src', 'formaction'],
  button: ['formaction'],
  form: ['action'],
  iframe: ['src'],
  frame: ['src'],
  embed: ['src'],
  object: ['data'],
  link: ['href', 'imagesrcset'],
  // SVG 内联脚本的 `<script href>` / `xlink:href` 同样会加载远程脚本
  script: ['src', 'href', 'xlink:href'],
  image: ['href', 'xlink:href'],
  use: ['href', 'xlink:href'],
  feimage: ['href', 'xlink:href'],
  body: ['background'],
  table: ['background'],
  td: ['background'],
  th: ['background'],
};

function sanitizeInlineCss(element: Element): void {
  const style = element.getAttribute('style');
  if (style !== null && style !== '') {
    const cleaned = sanitizeCustomCss(style);
    if (cleaned.removed > 0) {
      if (cleaned.css.trim() === '') element.removeAttribute('style');
      else element.setAttribute('style', cleaned.css);
    }
  }
  if (element.localName.toLowerCase() === 'style') {
    const cleaned = sanitizeCustomCss(element.textContent ?? '');
    if (cleaned.removed > 0) {
      if (cleaned.css.trim() === '') element.remove();
      else element.textContent = cleaned.css;
    }
  }
}

function blockImage(image: Element, options: RemoteContentOptions): void {
  const src = image.getAttribute('src');
  const srcset = image.getAttribute('srcset');
  if (
    (src === null || !isRemoteResourceUrl(src)) &&
    (srcset === null || !srcsetHasRemote(srcset))
  ) {
    return;
  }
  const originalAlt = image.getAttribute('alt') ?? '';
  image.classList.add('remote-content-blocked');
  if (src !== null) image.setAttribute('data-blocked-remote-src', src);
  image.removeAttribute('src');
  image.removeAttribute('srcset');
  const label = options.label ?? '';
  if (label !== '')
    image.setAttribute('alt', originalAlt === '' ? label : `${label}: ${originalAlt}`);
}

function blockElement(element: Element, options: RemoteContentOptions): void {
  const tag = element.localName.toLowerCase();
  // <base> 会改变同文档相对资源地址的解析基准，可把相对路径悄悄指向远程主机；
  // <meta http-equiv="refresh"> 可在插入预览后触发整页导航。文档预览里都不需要它们。
  if (tag === 'base') {
    element.remove();
    return;
  }
  if (tag === 'meta') {
    const equiv = element.getAttribute('http-equiv');
    if (equiv !== null && equiv.trim().toLowerCase() === 'refresh') {
      element.remove();
      return;
    }
  }
  // 内联样式与 <style> 块在原始 HTML 里可能携带外部 url()/@import
  sanitizeInlineCss(element);
  // srcdoc 可嵌入任意远程页面
  if (element.hasAttribute('srcdoc')) element.removeAttribute('srcdoc');
  if (tag === 'img') {
    blockImage(element, options);
    return;
  }
  const attributes = RESOURCE_ATTRIBUTES[tag] ?? [];
  for (const name of attributes) {
    const value = element.getAttribute(name);
    if (value === null) continue;
    if (name === 'srcset' || name === 'imagesrcset') {
      if (srcsetHasRemote(value)) element.removeAttribute(name);
    } else if (isRemoteResourceUrl(value)) {
      element.removeAttribute(name);
    }
  }
  // <a>/<area> 的 ping 会在点击时静默 POST 到列表中的每个地址
  if (tag === 'a' || tag === 'area') {
    const ping = element.getAttribute('ping');
    if (ping !== null && pingHasRemote(ping)) element.removeAttribute('ping');
  }
  // background 属性在旧式 HTML 中可出现在任意元素上
  const background = element.getAttribute('background');
  if (background !== null && isRemoteResourceUrl(background)) element.removeAttribute('background');
}

function collectElements(root: Element | DocumentFragment): Element[] {
  const elements: Element[] = [];
  if (root instanceof Element) elements.push(root);
  elements.push(...root.querySelectorAll('*'));
  return elements;
}

/** 就地对已解析的 DOM 节点执行远程内容阻止。 */
export function blockRemoteContent(
  root: Element | DocumentFragment,
  options: RemoteContentOptions = {},
): void {
  for (const element of collectElements(root)) {
    blockElement(element, options);
  }
}

/**
 * 快速判断一段 HTML 是否可能包含资源引用。实体编码的远程地址（如 `&#47;&#47;host`、
 * `ht&#116;ps://host`）在原始字符串里看不到 `//` 或协议，因此属性名本身也必须作为
 * 触发条件，不能只匹配 URL 文本，否则会跳过清理让浏览器解码后发出远程请求。
 */
const MAY_CONTAIN_REMOTE =
  /https?:|\/\/|\\\\|<style\b|style\s*=|srcdoc|\bsrc\s*=|\bhref\s*=|\bsrcset\s*=|\bimagesrcset\s*=|\bping\s*=|\bformaction\s*=|\baction\s*=|\bposter\s*=|\bbackground\s*=|\bdata\s*=|\bxlink:href\s*=|\burl\s*\(|@import|\burl\s*=/iu;

/** 对一段 HTML 字符串执行远程内容阻止并返回清理后的 HTML（用于对话框/AI 输出等 innerHTML 场景）。 */
export function blockRemoteContentInHtml(html: string, options: RemoteContentOptions = {}): string {
  if (!MAY_CONTAIN_REMOTE.test(html)) {
    return html;
  }
  const template = document.createElement('template');
  template.innerHTML = html;
  blockRemoteContent(template.content, options);
  return template.innerHTML;
}
