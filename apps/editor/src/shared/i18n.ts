/**
 * 界面文案的中英双语支持。
 *
 * 设计：以中文原文作为 key，英文为值。未翻译的字符串原样显示（中文），
 * 这样新增文案不会因为缺 key 而空白。带变量的文案用 `{name}` 占位。
 *
 * 静态界面（index.html）由 translateStaticDom 扫描界面区域后替换文本与
 * title / aria-label / placeholder；动态文案在代码里调用 t()。
 * 语言切换时用 WeakMap 里保存的原文重新翻译，不会叠加。
 */
import type { LanguagePreference } from '../settings/settings.js';
import { EN } from './i18n-en.js';

export type UiLanguage = 'zh' | 'en';

let current: UiLanguage = 'zh';

export function resolveUiLanguage(preference: LanguagePreference): UiLanguage {
  if (preference === 'zh' || preference === 'en') return preference;
  try {
    return navigator.language.toLowerCase().startsWith('zh') ? 'zh' : 'en';
  } catch {
    return 'zh';
  }
}

export function uiLanguage(): UiLanguage {
  return current;
}

export function setUiLanguage(language: UiLanguage): void {
  current = language;
  document.documentElement.lang = language === 'zh' ? 'zh-CN' : 'en';
}

/** 翻译文案；缺英文时回退到中文原文。变量用 {name} 占位。 */
export function t(source: string, vars?: Record<string, string | number>): string {
  const text = current === 'zh' ? source : (EN[source] ?? source);
  if (vars === undefined) return text;
  return text.replace(/\{(\w+)\}/gu, (match, name: string) =>
    name in vars ? String(vars[name]) : match,
  );
}

/** CodeMirror 查找/替换面板的内置 phrases，按当前界面语言返回。 */
export function searchPhrases(): Record<string, string> {
  return {
    Find: t('查找'),
    Replace: t('替换'),
    next: t('下一个'),
    previous: t('上一个'),
    all: t('全选'),
    'match case': t('区分大小写'),
    regexp: t('正则表达式'),
    'by word': t('全词匹配'),
    replace: t('替换'),
    'replace all': t('全部替换'),
    close: t('关闭'),
    'current match': t('当前匹配'),
    'on line': t('行'),
    'replaced match on line $': t('已替换第 $ 行的匹配'),
    'replaced $ matches': t('已替换 $ 处匹配'),
    'Go to line': t('跳转到行'),
    go: t('跳转'),
    'Control character': t('控制字符'),
  };
}

/** 界面区域：只在这里做静态文本替换，避免碰到编辑器与预览里的用户内容。 */
const CHROME_SELECTORS = [
  '#titlebar',
  '.appbar',
  '#update-banner',
  '#notice',
  '#outline-panel .panel-head',
  '#outline-panel .outline-resizer',
  '#outline-panel .outline-search',
  '#workspace-panel .workspace-search',
  '#workspace-replace-bar',
  '.empty-state',
  '.statusbar',
  '#command-dialog',
  '#settings-dialog',
  '#shortcuts-dialog',
  '#print-dialog',
  '#print-job-dialog',
  '#table-dialog',
  '#csv-dialog',
  '#link-dialog',
  '#translate-dialog',
  '#batch-dialog',
  '#ai-dialog',
  '#ai-chat-panel',
  '#prompt-template-dialog',
  '#doc-template-dialog',
  '#history-dialog',
  '#lint-dialog',
  '#export-theme-dialog',
  '#batch-export-dialog',
  '#static-site-dialog',
  '#lan-share-dialog',
  '#image-rename-dialog',
  '#prompt-dialog',
  '#preview-toolbar',
  '#confirm-dialog',
  '#presentation',
  '#focus-exit',
  '#lightbox',
  '#recent-menu',
  '#heading-menu',
  '#tts-bar',
  // 文档信息卡的标题：它自身是静态界面文案，动态内容在同级的 #frontmatter 里
  '#frontmatter-card h3',
  '#frontmatter-hint',
  // 知识卡的标题是静态文案，动态内容在同级的 #knowledge-body 里
  '#knowledge-card h3',
  '#knowledge-graph-dialog',
] as const;

/**
 * 只翻译元素自身的静态属性、**不下探子树**的区域。
 *
 * 这些容器装着用户内容：标签页显示文件名、大纲列显示标题、两个 pane 分别是
 * CodeMirror 与渲染出来的文档。把它们加进 CHROME_SELECTORS 会让
 * 一篇标题叫「保存」的文档在英文界面下被改成「Save」。
 */
const CHROME_ATTR_SELF_SELECTORS = [
  '#tabbar',
  '#outline-panel',
  '#outline',
  '#workspace-search-results',
  '#workspace-tree',
  '#divider',
  '.editor-pane',
  '.preview-pane',
] as const;

const TRANSLATED_ATTRS = ['title', 'aria-label', 'placeholder'] as const;

const originalText = new WeakMap<Text, string>();
const originalAttrs = new WeakMap<Element, Map<string, string>>();

function chromeRoots(root: ParentNode): Element[] {
  const roots: Element[] = [];
  for (const selector of CHROME_SELECTORS) {
    for (const element of root.querySelectorAll(selector)) roots.push(element);
  }
  return roots;
}

/** 翻译一个元素身上的静态属性；WeakMap 记住原文，所以可以反复切换语言。 */
function translateAttributes(element: Element): void {
  const translations = originalAttrs.get(element) ?? new Map<string, string>();
  for (const attr of TRANSLATED_ATTRS) {
    const value = element.getAttribute(attr);
    if (value === null) continue;
    const original = translations.get(attr) ?? value;
    if (!translations.has(attr)) translations.set(attr, original);
    const translated = t(original);
    if (translated !== original) element.setAttribute(attr, translated);
    else if (value !== original) element.setAttribute(attr, original);
  }
  if (translations.size > 0) originalAttrs.set(element, translations);
}

/** 把界面区域的中文换成当前语言；切换语言后可重复调用。 */
export function translateStaticDom(root: ParentNode = document): void {
  for (const chrome of chromeRoots(root)) {
    const walker = document.createTreeWalker(chrome, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const text = node as Text;
      const parent = text.parentElement;
      if (
        parent === null ||
        parent.closest('script, style, textarea, [data-no-translate]') !== null
      ) {
        continue;
      }
      const raw = originalText.get(text) ?? text.nodeValue ?? '';
      if (!originalText.has(text)) originalText.set(text, raw);
      const trimmed = raw.trim();
      if (trimmed === '') continue;
      const translated = t(trimmed);
      if (translated === trimmed) {
        // 切回中文 / 没有译文时恢复原文，而不是停留在上一次的英文
        if (text.nodeValue !== raw) text.nodeValue = raw;
        continue;
      }
      text.nodeValue = raw.replace(trimmed, translated);
    }

    for (const element of [chrome, ...chrome.querySelectorAll('*')]) {
      if (element.closest('[data-no-translate]') !== null) continue;
      translateAttributes(element);
    }
  }
  for (const selector of CHROME_ATTR_SELF_SELECTORS) {
    for (const element of root.querySelectorAll(selector)) translateAttributes(element);
  }
  document.title = t('Mdleaf — Markdown 编辑器');
}
