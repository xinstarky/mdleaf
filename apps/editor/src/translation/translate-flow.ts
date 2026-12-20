import type { Processor } from '@mdleaf/core';
import { writeClipboard } from '../app/clipboard.js';
import { decoratePreviewNodes, type PreviewOptions } from '../editor/preview.js';
import { replacePreview } from '../editor/preview-patch.js';
import { blockRemoteContentInHtml } from '../editor/remote-content.js';
import type { Settings } from '../settings/settings.js';
import type { SettingsPrompt } from '../settings/settings-prompt.js';
import { previewEl } from '../shared/dom.js';
import { t, uiLanguage } from '../shared/i18n.js';
import { toast } from '../ui/toast.js';
import { translationSetupPrompt } from './setup-prompt.js';
import type { TranslateDialogOpenPreset, TranslateScope } from './translate-dialog.js';
import {
  effectiveTargetLanguage,
  type TranslationConfig,
  translationConfigured,
} from './translation.js';

export type TranslateSettingKey =
  | 'translateBaseUrl'
  | 'translateApiKey'
  | 'translateModel'
  | 'translateTarget'
  | 'translateGlossary'
  | 'aiPrompts';

export function isTranslateSettingKey(key: string | undefined): key is TranslateSettingKey {
  return (
    key === 'translateBaseUrl' ||
    key === 'translateApiKey' ||
    key === 'translateModel' ||
    key === 'translateTarget' ||
    key === 'translateGlossary' ||
    key === 'aiPrompts'
  );
}

export function translatedFileNameFor(name: string, target: string): string {
  const base = name.replace(/\.(md|markdown|mdx|txt)$/iu, '');
  const safe =
    target
      .trim()
      .replace(/[\\/:*?"<>|\s]+/gu, '-')
      .replace(/^-+|-+$/gu, '')
      .slice(0, 32) || 'translated';
  return `${base === '' ? '未命名' : base}.${safe}.md`;
}

export interface TranslateFlowDeps {
  getSettings(): Settings;
  persistSettings(): void;
  syncSettingsUI(): void;
  showNotice(
    message: string,
    action?: { label: string; run: () => void },
    tone?: 'danger' | 'info',
  ): void;
  promptSettings: SettingsPrompt;
  ensureSafeProcessor(): Processor;
  ensureTranslatedProcessor(): Processor;
  describeRenderError(error: unknown): string;
  getPreviewOptions(): PreviewOptions;
  getPreviewPatchOptions(): { blockRemoteContent: boolean; remoteBlockedLabel: string };
  renderNow(forceFull?: boolean): void;
  requireLicense(): boolean;
  showDocument(
    name: string,
    contents: string,
    path: string | null,
    handle: FileSystemFileHandle | null,
    persisted?: boolean,
  ): Promise<void>;
  getFileName(): string;
  replaceSelection(text: string): void;
  replaceDocument(text: string): void;
  openTranslateDialog(preset?: TranslateDialogOpenPreset): void;
  openBatchTranslateDialog(payload: {
    tabs: { id: string; name: string; contents: string }[];
    defaultTarget: string;
  }): void;
  syncPreviewTarget(target: string, force?: boolean): void;
  getBatchTabs(): { id: string; name: string; contents: string }[];
}

export interface TranslateFlow {
  translationConfig(): TranslationConfig;
  currentTargetLanguage(): string;
  promptTranslationSetup(): void;
  ensureTranslationConfigured(): boolean;
  renderTranslatedPreview(markdown: string): void;
  renderMarkdownFragment(markdown: string): string;
  renderMarkdownSafeFragment(markdown: string): string;
  blockUiRemoteContent(html: string): string;
  renderMarkdownUiFragment(markdown: string): string;
  renderMarkdownSafeUiFragment(markdown: string): string;
  renderOriginalPreview(): void;
  copyTranslationText(text: string): Promise<void>;
  translatedFileNameFor(name: string, target: string): string;
  translatedFileName(target: string): string;
  openTranslatedInNewTab(text: string, target: string): Promise<void>;
  applyTranslatedText(text: string, scope: TranslateScope): void;
  openTranslateDialog(preset?: TranslateDialogOpenPreset): void;
  rememberTranslateTarget(target: string): void;
  openBatchTranslateDialog(): void;
}

export function createTranslateFlow(deps: TranslateFlowDeps): TranslateFlow {
  function translationConfig(): TranslationConfig {
    const settings = deps.getSettings();
    return {
      baseUrl: settings.translateBaseUrl,
      apiKey: settings.translateApiKey,
      model: settings.translateModel,
      glossary: settings.translateGlossary,
    };
  }

  function currentTargetLanguage(): string {
    return effectiveTargetLanguage(deps.getSettings().translateTarget, uiLanguage());
  }

  function promptTranslationSetup(): void {
    deps.promptSettings(translationSetupPrompt(translationConfig(), 'translation'));
  }

  function ensureTranslationConfigured(): boolean {
    if (translationConfigured(translationConfig())) return true;
    promptTranslationSetup();
    return false;
  }

  function renderTranslatedPreview(markdown: string): void {
    const engine = deps.ensureSafeProcessor();
    try {
      const tree = engine.run(engine.parse(markdown));
      const nodes = replacePreview(previewEl, engine.render(tree), deps.getPreviewPatchOptions());
      decoratePreviewNodes(nodes, deps.getPreviewOptions());
      previewEl.dataset.translated = 'true';
    } catch (error) {
      previewEl.removeAttribute('data-translated');
      deps.showNotice(t('译文渲染失败：{error}', { error: deps.describeRenderError(error) }));
      toast(t('译文渲染失败'), 'error', 4200);
    }
  }

  /** 渲染用户自己的文档片段（历史版本、演示、导出等）：遵循 allowHtml 设置 */
  function renderMarkdownFragment(markdown: string): string {
    const engine = deps.ensureTranslatedProcessor();
    const tree = engine.run(engine.parse(markdown));
    return engine.render(tree);
  }

  /**
   * 渲染模型 / 外部输入片段（AI 问答、AI 写作、翻译、CSV 预览等）：
   * 始终转义原始 HTML，不跟随 allowHtml——用户信任的是自己的文档，不是模型输出。
   */
  function renderMarkdownSafeFragment(markdown: string): string {
    const engine = deps.ensureSafeProcessor();
    const tree = engine.run(engine.parse(markdown));
    return engine.render(tree);
  }

  /** 界面内渲染（对话框、演示、AI 回答等）统一应用“阻止远程内容”设置；导出路径不走这里。 */
  function blockUiRemoteContent(html: string): string {
    return deps.getSettings().blockRemoteContent
      ? blockRemoteContentInHtml(html, { label: t('已阻止远程图片') })
      : html;
  }

  function renderMarkdownUiFragment(markdown: string): string {
    return blockUiRemoteContent(renderMarkdownFragment(markdown));
  }

  function renderMarkdownSafeUiFragment(markdown: string): string {
    return blockUiRemoteContent(renderMarkdownSafeFragment(markdown));
  }

  function renderOriginalPreview(): void {
    previewEl.removeAttribute('data-translated');
    deps.renderNow(true);
  }

  async function copyTranslationText(text: string): Promise<void> {
    await writeClipboard(text);
  }

  function translatedFileName(target: string): string {
    return translatedFileNameFor(deps.getFileName(), target);
  }

  async function openTranslatedInNewTab(text: string, target: string): Promise<void> {
    if (!deps.requireLicense()) return;
    await deps.showDocument(translatedFileName(target), text, null, null);
    toast(t('已在新标签页打开译文'), 'success');
  }

  function applyTranslatedText(text: string, scope: TranslateScope): void {
    if (!deps.requireLicense()) return;
    if (scope === 'selection') deps.replaceSelection(text);
    else deps.replaceDocument(text);
    toast(t('已应用译文'), 'success');
  }

  function openTranslateDialog(preset?: TranslateDialogOpenPreset): void {
    if (!deps.requireLicense()) return;
    if (!ensureTranslationConfigured()) return;
    deps.openTranslateDialog(preset);
  }

  function rememberTranslateTarget(target: string): void {
    const settings = deps.getSettings();
    if (settings.translateTarget === target) return;
    settings.translateTarget = target;
    deps.persistSettings();
    deps.syncSettingsUI();
    deps.syncPreviewTarget(currentTargetLanguage(), false);
  }

  function openBatchTranslateDialog(): void {
    if (!deps.requireLicense()) return;
    if (!ensureTranslationConfigured()) return;
    deps.openBatchTranslateDialog({
      tabs: deps.getBatchTabs(),
      defaultTarget: currentTargetLanguage(),
    });
  }

  return {
    translationConfig,
    currentTargetLanguage,
    promptTranslationSetup,
    ensureTranslationConfigured,
    renderTranslatedPreview,
    renderMarkdownFragment,
    renderMarkdownSafeFragment,
    blockUiRemoteContent,
    renderMarkdownUiFragment,
    renderMarkdownSafeUiFragment,
    renderOriginalPreview,
    copyTranslationText,
    translatedFileNameFor,
    translatedFileName,
    openTranslatedInNewTab,
    applyTranslatedText,
    openTranslateDialog,
    rememberTranslateTarget,
    openBatchTranslateDialog,
  };
}
