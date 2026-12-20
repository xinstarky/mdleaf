import { readLocal, writeLocal } from '../shared/storage.js';
import { applyCustomThemeCss, CUSTOM_THEME_MAX_LENGTH } from './custom-theme.js';

export type ThemeMode =
  | 'light'
  | 'dark'
  | 'paper'
  | 'sage'
  | 'midnight'
  | 'mocha'
  | 'sakura'
  | 'mist'
  | 'dusk'
  | 'forest'
  | 'system';
export type ThemeTone = 'light' | 'dark';
export type ViewMode = 'edit' | 'split' | 'preview';
export type LanguagePreference = 'system' | 'zh' | 'en';

const LANGUAGES: readonly LanguagePreference[] = ['system', 'zh', 'en'];

const THEME_MODES: readonly ThemeMode[] = [
  'light',
  'dark',
  'paper',
  'sage',
  'midnight',
  'mocha',
  'sakura',
  'mist',
  'dusk',
  'forest',
  'system',
];

const DARK_THEMES: ReadonlySet<ThemeMode> = new Set<ThemeMode>([
  'dark',
  'midnight',
  'mocha',
  'dusk',
  'forest',
]);

export interface Settings {
  theme: ThemeMode;
  view: ViewMode;
  language: LanguagePreference;
  gfm: boolean;
  allowHtml: boolean;
  blockRemoteContent: boolean;
  math: boolean;
  mermaid: boolean;
  syncScroll: boolean;
  outline: boolean;
  outlineWidth: number;
  focusMode: boolean;
  alwaysOnTop: boolean;
  closeToTray: boolean;
  autosave: boolean;
  checkUpdates: boolean;
  lineNumbers: boolean;
  spellcheck: boolean;
  snippets: boolean;
  lintHints: boolean;
  editorFontSize: number;
  editorLineHeight: number;
  readingWidth: number;
  readingFontSize: number;
  readingLineHeight: number;
  customCss: string;
  writingGoal: number;
  splitRatio: number;
  translateProvider: string;
  translateBaseUrl: string;
  translateApiKey: string;
  translateModel: string;
  translateTarget: string;
  translateGlossary: string;
  aiPrompts: string;
  docTemplates: string;
  workspaceFolder: string;
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'system',
  view: 'split',
  language: 'system',
  gfm: true,
  allowHtml: false,
  blockRemoteContent: true,
  math: true,
  mermaid: true,
  syncScroll: true,
  outline: true,
  outlineWidth: 252,
  focusMode: false,
  alwaysOnTop: false,
  closeToTray: false,
  autosave: false,
  checkUpdates: true,
  lineNumbers: true,
  spellcheck: false,
  snippets: true,
  lintHints: true,
  editorFontSize: 14,
  editorLineHeight: 1.75,
  readingWidth: 46,
  readingFontSize: 16,
  readingLineHeight: 1.8,
  customCss: '',
  writingGoal: 0,
  splitRatio: 0.5,
  translateProvider: '',
  translateBaseUrl: '',
  translateApiKey: '',
  translateModel: '',
  translateTarget: '',
  translateGlossary: '',
  aiPrompts: '',
  docTemplates: '',
  workspaceFolder: '',
};

const SETTINGS_KEY = 'mdleaf.settings.v2';
const LEGACY_KEY = 'mdleaf.settings';

function clamp(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

/** 写作目标字数：非数字或 NaN 回落到 0，夹紧在 0–1,000,000 并取整。 */
export function normalizeWritingGoal(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_SETTINGS.writingGoal;
  }
  return Math.min(1_000_000, Math.max(0, Math.round(value)));
}

function asBool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function asString(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value.trim() : fallback;
}

function asEnum<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

function normalize(raw: unknown): Settings {
  const value = raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    theme: asEnum(value.theme, THEME_MODES, DEFAULT_SETTINGS.theme),
    view: asEnum(value.view, ['edit', 'split', 'preview'] as const, DEFAULT_SETTINGS.view),
    language: asEnum(value.language, LANGUAGES, DEFAULT_SETTINGS.language),
    gfm: asBool(value.gfm, DEFAULT_SETTINGS.gfm),
    allowHtml: asBool(value.allowHtml, DEFAULT_SETTINGS.allowHtml),
    blockRemoteContent: asBool(value.blockRemoteContent, DEFAULT_SETTINGS.blockRemoteContent),
    math: asBool(value.math, DEFAULT_SETTINGS.math),
    mermaid: asBool(value.mermaid, DEFAULT_SETTINGS.mermaid),
    syncScroll: asBool(value.syncScroll, DEFAULT_SETTINGS.syncScroll),
    outline: asBool(value.outline, DEFAULT_SETTINGS.outline),
    outlineWidth: clamp(value.outlineWidth, 200, 480, DEFAULT_SETTINGS.outlineWidth),
    focusMode: asBool(value.focusMode, DEFAULT_SETTINGS.focusMode),
    alwaysOnTop: asBool(value.alwaysOnTop, DEFAULT_SETTINGS.alwaysOnTop),
    closeToTray: asBool(value.closeToTray, DEFAULT_SETTINGS.closeToTray),
    autosave: asBool(value.autosave, DEFAULT_SETTINGS.autosave),
    checkUpdates: asBool(value.checkUpdates, DEFAULT_SETTINGS.checkUpdates),
    lineNumbers: asBool(value.lineNumbers, DEFAULT_SETTINGS.lineNumbers),
    spellcheck: asBool(value.spellcheck, DEFAULT_SETTINGS.spellcheck),
    snippets: asBool(value.snippets, DEFAULT_SETTINGS.snippets),
    lintHints: asBool(value.lintHints, DEFAULT_SETTINGS.lintHints),
    editorFontSize: clamp(value.editorFontSize, 12, 22, DEFAULT_SETTINGS.editorFontSize),
    editorLineHeight: clamp(value.editorLineHeight, 1.3, 2.3, DEFAULT_SETTINGS.editorLineHeight),
    readingWidth: clamp(value.readingWidth, 30, 70, DEFAULT_SETTINGS.readingWidth),
    readingFontSize: clamp(value.readingFontSize, 14, 22, DEFAULT_SETTINGS.readingFontSize),
    readingLineHeight: clamp(value.readingLineHeight, 1.4, 2.4, DEFAULT_SETTINGS.readingLineHeight),
    customCss: asString(value.customCss, DEFAULT_SETTINGS.customCss).slice(
      0,
      CUSTOM_THEME_MAX_LENGTH,
    ),
    writingGoal: normalizeWritingGoal(value.writingGoal),
    splitRatio: clamp(value.splitRatio, 0.2, 0.8, DEFAULT_SETTINGS.splitRatio),
    translateProvider: asString(value.translateProvider, DEFAULT_SETTINGS.translateProvider),
    translateBaseUrl: asString(value.translateBaseUrl, DEFAULT_SETTINGS.translateBaseUrl),
    translateApiKey: asString(value.translateApiKey, DEFAULT_SETTINGS.translateApiKey),
    translateModel: asString(value.translateModel, DEFAULT_SETTINGS.translateModel),
    translateTarget: asString(value.translateTarget, DEFAULT_SETTINGS.translateTarget),
    translateGlossary: asString(value.translateGlossary, DEFAULT_SETTINGS.translateGlossary),
    aiPrompts: asString(value.aiPrompts, DEFAULT_SETTINGS.aiPrompts),
    docTemplates: typeof value.docTemplates === 'string' ? value.docTemplates.trim() : '',
    workspaceFolder: asString(value.workspaceFolder, DEFAULT_SETTINGS.workspaceFolder),
  };
}

export function loadSettings(): Settings {
  const current = readLocal(SETTINGS_KEY);
  if (current !== null) {
    try {
      return normalize(JSON.parse(current));
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }
  const legacy = readLocal(LEGACY_KEY);
  if (legacy !== null) {
    try {
      const parsed: unknown = JSON.parse(legacy);
      return normalize(parsed);
    } catch {
      /* 忽略旧配置损坏 */
    }
  }
  return { ...DEFAULT_SETTINGS };
}

export function saveSettings(settings: Settings): void {
  writeLocal(SETTINGS_KEY, JSON.stringify(settings));
}

function systemPrefersDark(): boolean {
  try {
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  } catch {
    return false;
  }
}

export function resolvedTheme(mode: ThemeMode): ThemeTone {
  if (mode === 'system') return systemPrefersDark() ? 'dark' : 'light';
  return DARK_THEMES.has(mode) ? 'dark' : 'light';
}

/** 直接按已确定的色调应用，供桌面端读取系统窗口主题后同步使用 */
export function applyTone(tone: ThemeTone, palette: ThemeMode = tone): void {
  const root = document.documentElement;
  root.dataset.theme = tone;
  /* 主题色调（明/暗）与具体配色分开：组件只关心色调，配色由 data-palette 覆盖变量 */
  root.dataset.palette = palette;
  root.style.colorScheme = tone;
}

export function applyTheme(mode: ThemeMode): ThemeTone {
  const resolved = resolvedTheme(mode);
  applyTone(resolved, mode === 'system' ? resolved : mode);
  return resolved;
}

export function applyAppearance(settings: Settings): void {
  const root = document.documentElement;
  root.style.setProperty('--editor-font-size', `${settings.editorFontSize}px`);
  root.style.setProperty('--editor-line-height', String(settings.editorLineHeight));
  root.style.setProperty('--reading-width', `${settings.readingWidth}rem`);
  root.style.setProperty('--reading-font-size', `${settings.readingFontSize}px`);
  root.style.setProperty('--reading-line-height', String(settings.readingLineHeight));
  root.style.setProperty('--split-left', `${settings.splitRatio * 100}%`);
  root.style.setProperty('--outline-width', `${settings.outlineWidth}px`);
  applyCustomThemeCss(settings.customCss);
}

export function watchSystemTheme(callback: () => void): () => void {
  const query = window.matchMedia('(prefers-color-scheme: dark)');
  const listener = (): void => callback();
  query.addEventListener('change', listener);
  return () => query.removeEventListener('change', listener);
}
