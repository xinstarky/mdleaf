// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { CUSTOM_THEME_MAX_LENGTH, CUSTOM_THEME_STYLE_ID } from '../../src/settings/custom-theme.js';
import {
  applyAppearance,
  DEFAULT_SETTINGS,
  loadSettings,
  normalizeWritingGoal,
  resolvedTheme,
  saveSettings,
} from '../../src/settings/settings.js';

describe('settings', () => {
  beforeEach(() => {
    localStorage.clear();
    document.getElementById(CUSTOM_THEME_STYLE_ID)?.remove();
  });

  it('没有配置时使用默认值', () => {
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it('迁移旧键 mdleaf.settings', () => {
    localStorage.setItem('mdleaf.settings', JSON.stringify({ theme: 'dark', gfm: false }));
    const settings = loadSettings();
    expect(settings.theme).toBe('dark');
    expect(settings.gfm).toBe(false);
    expect(settings.editorFontSize).toBe(DEFAULT_SETTINGS.editorFontSize);
  });

  it('非法字段回退到默认值，数值夹在允许区间内', () => {
    localStorage.setItem(
      'mdleaf.settings.v2',
      JSON.stringify({
        theme: 'unknown',
        view: 'nope',
        gfm: 'yes',
        language: 'klingon',
        editorFontSize: 999,
        editorLineHeight: -1,
        splitRatio: 0.99,
      }),
    );
    const settings = loadSettings();
    expect(settings.theme).toBe(DEFAULT_SETTINGS.theme);
    expect(settings.view).toBe(DEFAULT_SETTINGS.view);
    expect(settings.gfm).toBe(DEFAULT_SETTINGS.gfm);
    expect(settings.language).toBe(DEFAULT_SETTINGS.language);
    expect(settings.editorFontSize).toBe(22);
    expect(settings.editorLineHeight).toBe(1.3);
    expect(settings.splitRatio).toBe(0.8);
  });

  it('损坏的 JSON 不会让编辑器打不开', () => {
    localStorage.setItem('mdleaf.settings.v2', '{oops');
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it('翻译配置字段缺省为空字符串，非字符串回退默认并去除首尾空白', () => {
    expect(loadSettings()).toMatchObject({
      translateProvider: '',
      translateBaseUrl: '',
      translateApiKey: '',
      translateModel: '',
      translateTarget: '',
    });
    expect(DEFAULT_SETTINGS.translateProvider).toBe('');
    localStorage.setItem(
      'mdleaf.settings.v2',
      JSON.stringify({
        translateProvider: ' custom ',
        translateBaseUrl: ' https://api.example.com/v1 ',
        translateApiKey: 123,
        translateModel: ' gpt-4o-mini ',
        translateTarget: null,
      }),
    );
    const settings = loadSettings();
    expect(settings.translateProvider).toBe('custom');
    expect(settings.translateBaseUrl).toBe('https://api.example.com/v1');
    expect(settings.translateApiKey).toBe('');
    expect(settings.translateModel).toBe('gpt-4o-mini');
    expect(settings.translateTarget).toBe('');

    localStorage.setItem('mdleaf.settings.v2', JSON.stringify({ translateProvider: 42 }));
    expect(loadSettings().translateProvider).toBe('');
  });

  it('术语表缺省为空字符串，非字符串回退默认并去除首尾空白', () => {
    expect(DEFAULT_SETTINGS.translateGlossary).toBe('');
    expect(loadSettings().translateGlossary).toBe('');
    localStorage.setItem(
      'mdleaf.settings.v2',
      JSON.stringify({ translateGlossary: '  OpenAI=OpenAI\n提示块=callout  ' }),
    );
    expect(loadSettings().translateGlossary).toBe('OpenAI=OpenAI\n提示块=callout');

    localStorage.setItem('mdleaf.settings.v2', JSON.stringify({ translateGlossary: 42 }));
    expect(loadSettings().translateGlossary).toBe('');
  });

  it('自定义提示词模板缺省为空字符串，读取字符串并保留多行内容', () => {
    expect(DEFAULT_SETTINGS.aiPrompts).toBe('');
    expect(loadSettings().aiPrompts).toBe('');
    localStorage.setItem(
      'mdleaf.settings.v2',
      JSON.stringify({ aiPrompts: ' 精简润色=请精简内容\n翻译成英文=自定义  ' }),
    );
    expect(loadSettings().aiPrompts).toBe('精简润色=请精简内容\n翻译成英文=自定义');

    localStorage.setItem('mdleaf.settings.v2', JSON.stringify({ aiPrompts: 42 }));
    expect(loadSettings().aiPrompts).toBe('');
  });

  it('自定义文档模板缺省为空字符串，读取字符串并保留多行内容', () => {
    expect(DEFAULT_SETTINGS.docTemplates).toBe('');
    expect(loadSettings().docTemplates).toBe('');
    localStorage.setItem(
      'mdleaf.settings.v2',
      JSON.stringify({
        docTemplates: '  === 会议记录 ===\n# {{title}}\n日期：{{date}}\n参会人：{{attendees}}  ',
      }),
    );
    expect(loadSettings().docTemplates).toBe(
      '=== 会议记录 ===\n# {{title}}\n日期：{{date}}\n参会人：{{attendees}}',
    );

    localStorage.setItem('mdleaf.settings.v2', JSON.stringify({ docTemplates: 42 }));
    expect(loadSettings().docTemplates).toBe('');
  });

  it('工作区目录缺省为空字符串，非字符串回退默认并去除首尾空白', () => {
    expect(loadSettings().workspaceFolder).toBe('');
    localStorage.setItem(
      'mdleaf.settings.v2',
      JSON.stringify({ workspaceFolder: '  C:\\docs\\notes  ', theme: 'dark' }),
    );
    expect(loadSettings().workspaceFolder).toBe('C:\\docs\\notes');

    localStorage.setItem('mdleaf.settings.v2', JSON.stringify({ workspaceFolder: 42 }));
    expect(loadSettings().workspaceFolder).toBe('');
  });

  it('旧数据缺少 workspaceFolder 时回落到空字符串', () => {
    localStorage.setItem('mdleaf.settings', JSON.stringify({ theme: 'paper', outline: false }));
    expect(loadSettings().workspaceFolder).toBe('');
  });

  it('写作目标默认 0，夹紧并取整，非法值回落到 0', () => {
    expect(loadSettings().writingGoal).toBe(0);
    expect(DEFAULT_SETTINGS.writingGoal).toBe(0);

    const stored = (writingGoal: unknown): number => {
      localStorage.setItem('mdleaf.settings.v2', JSON.stringify({ writingGoal }));
      return loadSettings().writingGoal;
    };
    expect(stored(500)).toBe(500);
    expect(stored(120.6)).toBe(121);
    expect(stored(-50)).toBe(0);
    expect(stored(2_000_000)).toBe(1_000_000);
    expect(stored('100')).toBe(0);
    expect(stored(null)).toBe(0);

    expect(normalizeWritingGoal(Number.NaN)).toBe(0);
    expect(normalizeWritingGoal(Number.POSITIVE_INFINITY)).toBe(0);
    expect(normalizeWritingGoal(undefined)).toBe(0);
    expect(normalizeWritingGoal(-3)).toBe(0);
    expect(normalizeWritingGoal(999_999.6)).toBe(1_000_000);
  });

  it('窗口置顶默认关闭，按布尔值归一化', () => {
    expect(DEFAULT_SETTINGS.alwaysOnTop).toBe(false);
    expect(loadSettings().alwaysOnTop).toBe(false);

    const stored = (alwaysOnTop: unknown): boolean => {
      localStorage.setItem('mdleaf.settings.v2', JSON.stringify({ alwaysOnTop }));
      return loadSettings().alwaysOnTop;
    };
    expect(stored(true)).toBe(true);
    expect(stored(false)).toBe(false);
    expect(stored('true')).toBe(false);
    expect(stored(1)).toBe(false);
    expect(stored(null)).toBe(false);
  });

  it('远程内容默认阻止，旧配置缺失该字段时也保持安全默认值', () => {
    expect(DEFAULT_SETTINGS.blockRemoteContent).toBe(true);
    expect(loadSettings().blockRemoteContent).toBe(true);
    localStorage.setItem(
      'mdleaf.settings.v2',
      JSON.stringify({ theme: 'light', blockRemoteContent: false }),
    );
    expect(loadSettings().blockRemoteContent).toBe(false);
  });

  it('关闭时最小化到托盘默认关闭，按布尔值归一化', () => {
    expect(DEFAULT_SETTINGS.closeToTray).toBe(false);
    expect(loadSettings().closeToTray).toBe(false);

    const stored = (closeToTray: unknown): boolean => {
      localStorage.setItem('mdleaf.settings.v2', JSON.stringify({ closeToTray }));
      return loadSettings().closeToTray;
    };
    expect(stored(true)).toBe(true);
    expect(stored(false)).toBe(false);
    expect(stored('true')).toBe(false);
    expect(stored(1)).toBe(false);
    expect(stored(null)).toBe(false);
  });

  it('片段补全与检查提示默认开启，按布尔值归一化', () => {
    expect(DEFAULT_SETTINGS.snippets).toBe(true);
    expect(DEFAULT_SETTINGS.lintHints).toBe(true);
    expect(loadSettings().snippets).toBe(true);
    expect(loadSettings().lintHints).toBe(true);

    const stored = (raw: Record<string, unknown>): { snippets: boolean; lintHints: boolean } => {
      localStorage.setItem('mdleaf.settings.v2', JSON.stringify(raw));
      const settings = loadSettings();
      return { snippets: settings.snippets, lintHints: settings.lintHints };
    };
    expect(stored({ snippets: false, lintHints: false })).toEqual({
      snippets: false,
      lintHints: false,
    });
    expect(stored({ snippets: 'no', lintHints: 0 })).toEqual({
      snippets: true,
      lintHints: true,
    });
    expect(stored({ snippets: true, lintHints: false })).toEqual({
      snippets: true,
      lintHints: false,
    });
  });

  it('深色主题解析为 dark，暖纸解析为 light', () => {
    expect(resolvedTheme('dark')).toBe('dark');
    expect(resolvedTheme('midnight')).toBe('dark');
    expect(resolvedTheme('mocha')).toBe('dark');
    expect(resolvedTheme('dusk')).toBe('dark');
    expect(resolvedTheme('forest')).toBe('dark');
    expect(resolvedTheme('paper')).toBe('light');
    expect(resolvedTheme('sage')).toBe('light');
    expect(resolvedTheme('sakura')).toBe('light');
    expect(resolvedTheme('mist')).toBe('light');
  });

  it('loadSettings 接受新增主题值', () => {
    localStorage.setItem('mdleaf.settings.v2', JSON.stringify({ theme: 'sakura' }));
    expect(loadSettings().theme).toBe('sakura');
    localStorage.setItem('mdleaf.settings.v2', JSON.stringify({ theme: 'forest' }));
    expect(loadSettings().theme).toBe('forest');
  });
  it('阅读字号、阅读行高与自定义 CSS 默认值', () => {
    const settings = loadSettings();
    expect(DEFAULT_SETTINGS.readingFontSize).toBe(16);
    expect(DEFAULT_SETTINGS.readingLineHeight).toBe(1.8);
    expect(DEFAULT_SETTINGS.customCss).toBe('');
    expect(settings.readingFontSize).toBe(16);
    expect(settings.readingLineHeight).toBe(1.8);
    expect(settings.customCss).toBe('');
  });

  it('阅读字号与行高夹紧在允许区间内，非法值回退默认', () => {
    const stored = (raw: Record<string, unknown>) => {
      localStorage.setItem('mdleaf.settings.v2', JSON.stringify(raw));
      return loadSettings();
    };
    expect(stored({ readingFontSize: 999, readingLineHeight: 9 })).toMatchObject({
      readingFontSize: 22,
      readingLineHeight: 2.4,
    });
    expect(stored({ readingFontSize: 1, readingLineHeight: 0 })).toMatchObject({
      readingFontSize: 14,
      readingLineHeight: 1.4,
    });
    expect(stored({ readingFontSize: '18', readingLineHeight: null })).toMatchObject({
      readingFontSize: 16,
      readingLineHeight: 1.8,
    });
  });

  it('自定义 CSS 归一化：去除首尾空白，非字符串回退空串，超长截断', () => {
    const stored = (customCss: unknown): string => {
      localStorage.setItem('mdleaf.settings.v2', JSON.stringify({ customCss }));
      return loadSettings().customCss;
    };
    expect(stored('  :root { --accent: #e11d48; }  ')).toBe(':root { --accent: #e11d48; }');
    expect(stored(42)).toBe('');
    expect(stored(null)).toBe('');
    const long = 'a'.repeat(CUSTOM_THEME_MAX_LENGTH + 100);
    expect(stored(long)).toHaveLength(CUSTOM_THEME_MAX_LENGTH);
  });

  it('侧栏宽度默认 252，越界夹紧在 200–480，可保存并恢复', () => {
    expect(DEFAULT_SETTINGS.outlineWidth).toBe(252);
    expect(loadSettings().outlineWidth).toBe(252);

    const stored = (outlineWidth: unknown): number => {
      localStorage.setItem('mdleaf.settings.v2', JSON.stringify({ outlineWidth }));
      return loadSettings().outlineWidth;
    };
    expect(stored(320)).toBe(320);
    expect(stored(100)).toBe(200);
    expect(stored(999)).toBe(480);
    expect(stored('300')).toBe(252);
    expect(stored(null)).toBe(252);

    const settings = { ...DEFAULT_SETTINGS, outlineWidth: 360 };
    saveSettings(settings);
    expect(loadSettings().outlineWidth).toBe(360);
  });

  it('applyAppearance 设置阅读排版变量并写入/清除自定义主题样式', () => {
    const settings = {
      ...DEFAULT_SETTINGS,
      readingFontSize: 18,
      readingLineHeight: 2.1,
      outlineWidth: 332,
      customCss: ':root { --accent: #e11d48; }',
    };
    applyAppearance(settings);
    const rootStyle = document.documentElement.style;
    expect(rootStyle.getPropertyValue('--reading-font-size')).toBe('18px');
    expect(rootStyle.getPropertyValue('--reading-line-height')).toBe('2.1');
    expect(rootStyle.getPropertyValue('--outline-width')).toBe('332px');
    const style = document.getElementById(CUSTOM_THEME_STYLE_ID);
    expect(style?.textContent).toBe(':root { --accent: #e11d48; }');

    applyAppearance({
      ...settings,
      customCss: '@import url("https://x/a.css"); .a { color: red; }',
    });
    expect(document.getElementById(CUSTOM_THEME_STYLE_ID)?.textContent).toBe(' .a { color: red; }');

    applyAppearance({ ...settings, customCss: '' });
    expect(document.getElementById(CUSTOM_THEME_STYLE_ID)).toBeNull();
  });
});
