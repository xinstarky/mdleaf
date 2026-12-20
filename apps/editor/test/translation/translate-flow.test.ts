// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { installDomFixture } from '../dom-fixture.js';

installDomFixture();

const { createTranslateFlow, isTranslateSettingKey, translatedFileNameFor } = await import(
  '../../src/translation/translate-flow.js'
);
const { DEFAULT_SETTINGS } = await import('../../src/settings/settings.js');

describe('translate-flow helpers', () => {
  it('isTranslateSettingKey 只接受翻译相关设置键', () => {
    for (const key of [
      'translateBaseUrl',
      'translateApiKey',
      'translateModel',
      'translateTarget',
      'translateGlossary',
      'aiPrompts',
    ]) {
      expect(isTranslateSettingKey(key)).toBe(true);
    }
    expect(isTranslateSettingKey('theme')).toBe(false);
    expect(isTranslateSettingKey(undefined)).toBe(false);
  });

  it('translatedFileNameFor 保留基名、清理目标语言并补齐扩展名', () => {
    expect(translatedFileNameFor('notes.md', 'English')).toBe('notes.English.md');
    expect(translatedFileNameFor('a/b.b.MDX', ' 简体 中文 ')).toBe('a/b.b.简体-中文.md');
    expect(translatedFileNameFor('.md', '***')).toBe('未命名.translated.md');
    expect(translatedFileNameFor('notes.md', 'a'.repeat(50))).toBe(
      `${'notes'}.${'a'.repeat(32)}.md`,
    );
  });

  it('translateFlow 读取当前设置并校验服务配置', () => {
    const settings = { ...DEFAULT_SETTINGS };
    const showNotice = vi.fn();
    const promptSettings = vi.fn();
    const flow = createTranslateFlow({
      getSettings: () => settings,
      persistSettings: vi.fn(),
      syncSettingsUI: vi.fn(),
      showNotice,
      promptSettings,
      ensureSafeProcessor: vi.fn(),
      ensureTranslatedProcessor: vi.fn(),
      describeRenderError: (error: unknown) => String(error),
      getPreviewOptions: vi.fn(),
      getPreviewPatchOptions: vi.fn(),
      renderNow: vi.fn(),
      requireLicense: () => true,
      showDocument: vi.fn(async () => undefined),
      getFileName: () => 'doc.md',
      replaceSelection: vi.fn(),
      replaceDocument: vi.fn(),
      openTranslateDialog: vi.fn(),
      openBatchTranslateDialog: vi.fn(),
      syncPreviewTarget: vi.fn(),
      getBatchTabs: () => [],
    } as unknown as Parameters<typeof createTranslateFlow>[0]);

    settings.translateBaseUrl = '';
    settings.translateModel = '';
    expect(flow.ensureTranslationConfigured()).toBe(false);
    expect(promptSettings).toHaveBeenCalledTimes(1);
    expect(promptSettings).toHaveBeenLastCalledWith({
      title: '需要配置翻译服务',
      message: '请先在设置中完成翻译服务配置（缺少：API 地址、模型）。',
      tab: 'translation',
      focus: 'translateBaseUrl',
    });
    expect(showNotice).not.toHaveBeenCalled();

    settings.translateBaseUrl = 'https://api.example.com/v1';
    settings.translateModel = 'model';
    expect(flow.ensureTranslationConfigured()).toBe(false);
    expect(promptSettings).toHaveBeenLastCalledWith({
      title: '需要设置 API Key',
      message: '翻译需要使用 API Key，请先在设置中填写后再试。',
      tab: 'translation',
      focus: 'translateApiKey',
    });

    settings.translateApiKey = 'sk-test';
    expect(flow.ensureTranslationConfigured()).toBe(true);
    expect(promptSettings).toHaveBeenCalledTimes(2);
    expect(flow.translationConfig()).toEqual({
      baseUrl: 'https://api.example.com/v1',
      apiKey: settings.translateApiKey,
      model: 'model',
      glossary: settings.translateGlossary,
    });

    settings.translateTarget = ' 日本語 ';
    expect(flow.currentTargetLanguage()).toBe('日本語');
    settings.translateTarget = '';
    expect(flow.currentTargetLanguage()).toBe('English');
    expect(flow.translatedFileName('日本語')).toBe('doc.日本語.md');
  });

  it('openTranslateDialog 与 openBatchTranslateDialog 未配置时拦截，配置完整时正常打开', () => {
    const settings = { ...DEFAULT_SETTINGS };
    const promptSettings = vi.fn();
    const openTranslateDialog = vi.fn();
    const openBatchTranslateDialog = vi.fn();
    const flow = createTranslateFlow({
      getSettings: () => settings,
      persistSettings: vi.fn(),
      syncSettingsUI: vi.fn(),
      showNotice: vi.fn(),
      promptSettings,
      ensureSafeProcessor: vi.fn(),
      ensureTranslatedProcessor: vi.fn(),
      describeRenderError: String,
      getPreviewOptions: vi.fn(),
      getPreviewPatchOptions: vi.fn(),
      renderNow: vi.fn(),
      requireLicense: () => true,
      showDocument: vi.fn(async () => undefined),
      getFileName: () => 'doc.md',
      replaceSelection: vi.fn(),
      replaceDocument: vi.fn(),
      openTranslateDialog,
      openBatchTranslateDialog,
      syncPreviewTarget: vi.fn(),
      getBatchTabs: () => [],
    } as unknown as Parameters<typeof createTranslateFlow>[0]);

    flow.openTranslateDialog();
    flow.openBatchTranslateDialog();
    expect(promptSettings).toHaveBeenCalledTimes(2);
    expect(openTranslateDialog).not.toHaveBeenCalled();
    expect(openBatchTranslateDialog).not.toHaveBeenCalled();

    // 本地服务无需 API Key
    settings.translateBaseUrl = 'http://127.0.0.1:11434/v1';
    settings.translateModel = 'qwen3';
    flow.openTranslateDialog();
    flow.openBatchTranslateDialog();
    expect(promptSettings).toHaveBeenCalledTimes(2);
    expect(openTranslateDialog).toHaveBeenCalledTimes(1);
    expect(openBatchTranslateDialog).toHaveBeenCalledTimes(1);
  });

  it('blockUiRemoteContent 关闭设置时原样返回，开启时阻断远程图片', () => {
    const settings = { ...DEFAULT_SETTINGS, blockRemoteContent: false };
    const flow = createTranslateFlow({
      getSettings: () => settings,
      persistSettings: vi.fn(),
      syncSettingsUI: vi.fn(),
      showNotice: vi.fn(),
      promptSettings: vi.fn(),
      ensureSafeProcessor: vi.fn(),
      ensureTranslatedProcessor: vi.fn(),
      describeRenderError: String,
      getPreviewOptions: vi.fn(),
      getPreviewPatchOptions: vi.fn(),
      renderNow: vi.fn(),
      requireLicense: () => true,
      showDocument: vi.fn(async () => undefined),
      getFileName: () => 'doc.md',
      replaceSelection: vi.fn(),
      replaceDocument: vi.fn(),
      openTranslateDialog: vi.fn(),
      openBatchTranslateDialog: vi.fn(),
      syncPreviewTarget: vi.fn(),
      getBatchTabs: () => [],
    } as unknown as Parameters<typeof createTranslateFlow>[0]);
    const html = '<p><img src="https://example.com/a.png" alt="a"></p>';
    expect(flow.blockUiRemoteContent(html)).toBe(html);
    settings.blockRemoteContent = true;
    const blocked = flow.blockUiRemoteContent(html);
    expect(blocked).toContain('remote-content-blocked');
    expect(blocked).not.toMatch(/\ssrc="/u);
  });

  it('rememberTranslateTarget 相同目标不重复持久化，应用译文遵守许可门禁', async () => {
    const settings = { ...DEFAULT_SETTINGS, translateTarget: 'English' };
    const persistSettings = vi.fn();
    const syncSettingsUI = vi.fn();
    const syncPreviewTarget = vi.fn();
    const replaceDocument = vi.fn();
    let licensed = false;
    const flow = createTranslateFlow({
      getSettings: () => settings,
      persistSettings,
      syncSettingsUI,
      showNotice: vi.fn(),
      promptSettings: vi.fn(),
      ensureSafeProcessor: vi.fn(),
      ensureTranslatedProcessor: vi.fn(),
      describeRenderError: String,
      getPreviewOptions: vi.fn(),
      getPreviewPatchOptions: vi.fn(),
      renderNow: vi.fn(),
      requireLicense: () => licensed,
      showDocument: vi.fn(async () => undefined),
      getFileName: () => 'doc.md',
      replaceSelection: vi.fn(),
      replaceDocument,
      openTranslateDialog: vi.fn(),
      openBatchTranslateDialog: vi.fn(),
      syncPreviewTarget,
      getBatchTabs: () => [],
    } as unknown as Parameters<typeof createTranslateFlow>[0]);
    flow.rememberTranslateTarget('English');
    expect(persistSettings).not.toHaveBeenCalled();
    flow.rememberTranslateTarget('中文');
    expect(settings.translateTarget).toBe('中文');
    expect(persistSettings).toHaveBeenCalledTimes(1);
    expect(syncPreviewTarget).toHaveBeenCalledTimes(1);

    flow.applyTranslatedText('译文', 'document');
    expect(replaceDocument).not.toHaveBeenCalled();
    licensed = true;
    flow.applyTranslatedText('译文', 'document');
    expect(replaceDocument).toHaveBeenCalledWith('译文');
  });
});
