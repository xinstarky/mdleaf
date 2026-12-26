import { type AiChatController, createAiChat } from '../ai/ai-chat.js';
import {
  type AiApplyMode,
  type AiDialog,
  type AiScopeLabel,
  createAiDialog,
} from '../ai/ai-dialog.js';
import type { AiFlow } from '../ai/ai-flow.js';
import {
  createPromptTemplateDialog,
  type PromptTemplateDialog,
} from '../ai/prompt-template-dialog.js';
import type { EditorHandle } from '../editor/editor.js';
import { decoratePreviewNodes, type PreviewOptions } from '../editor/preview.js';
import type { Settings } from '../settings/settings.js';
import {
  aiApply,
  aiCancel,
  aiChatClear,
  aiChatClose,
  aiChatDocName,
  aiChatEmpty,
  aiChatInput,
  aiChatJump,
  aiChatMessages,
  aiChatPanel,
  aiChatResizer,
  aiChatSend,
  aiChatStatus,
  aiChatStop,
  aiChatSuggestions,
  aiChatToggle,
  aiClose,
  aiCopy,
  aiDialog,
  aiDiff,
  aiError,
  aiLoading,
  aiMeta,
  aiNewTab,
  aiResult,
  aiResultActions,
  aiResultPreview,
  aiResultTitle,
  aiRetry,
  aiRun,
  aiRunActions,
  aiSource,
  aiSourceLabel,
  aiSourceText,
  aiViewDiff,
  aiViewResult,
  aiViewTabs,
  batchCancel,
  batchClose,
  batchDialog,
  batchError,
  batchLanguage,
  batchList,
  batchRun,
  batchSelectAll,
  previewExportBilingual,
  previewOriginalButton,
  previewRetranslate,
  previewTranslatedButton,
  previewTranslateLang,
  previewTranslationStatus,
  promptTemplateCancel,
  promptTemplateClose,
  promptTemplateDialog,
  promptTemplatePreview,
  promptTemplateRun,
  promptTemplateSelect,
  settingsDialog,
  translateApiKeyInput,
  translateApiKeyToggle,
  translateApply,
  translateBaseUrlInput,
  translateCancel,
  translateClose,
  translateConfigStatus,
  translateCopy,
  translateDialog,
  translateError,
  translateFetchModelsButton,
  translateForm,
  translateLanguage,
  translateLoading,
  translateModelInput,
  translateModelToggle,
  translateNewTab,
  translatePresetButtons,
  translateProviderWebsiteLink,
  translateProviderWebsiteRow,
  translateResult,
  translateResultActions,
  translateResultPreview,
  translateResultTitle,
  translateRetry,
  translateRun,
  translateRunActions,
  translateScopeDocument,
  translateScopeMeta,
  translateScopeSelection,
  translateSource,
  translateSourceLabel,
  translateSourceText,
  translateStatus,
  translateTestButton,
  translateTestStatus,
} from '../shared/dom.js';
import { errorMessage } from '../shared/errors.js';
import { t } from '../shared/i18n.js';
import {
  type BatchTranslateDialog,
  createBatchTranslateDialog,
} from '../translation/batch-translate-dialog.js';
import {
  createPreviewTranslation,
  type PreviewTranslationController,
} from '../translation/preview-translation.js';
import { createTranslateDialog, type TranslateDialog } from '../translation/translate-dialog.js';
import type { TranslateFlow } from '../translation/translate-flow.js';
import {
  createTranslateSettings,
  type TranslateSettingsController,
} from '../translation/translate-settings.js';
import {
  COMMON_LANGUAGES,
  CUSTOM_PROVIDER_ID,
  type TranslationProvider,
  translateMarkdown,
  translationConfigured,
} from '../translation/translation.js';
import {
  getCachedTranslation,
  setCachedTranslation,
  translationCacheSignature,
} from '../translation/translation-cache.js';
import { createLanguageCombobox, type LanguageCombobox } from '../ui/language-combobox.js';
import { toast } from '../ui/toast.js';
import { openExternal } from './bridge.js';
import { writeClipboard } from './clipboard.js';

export interface TranslateAiDialogsDeps {
  editor: EditorHandle;
  getSettings(): Settings;
  hasStoredApiKey(): boolean;
  setTranslateApiKey(value: string): void;
  persistSettings(): void;
  syncSettingsUi(): void;
  getTranslateFlow(): TranslateFlow;
  getAiFlow(): AiFlow;
  getFileName(): string;
  getDocumentKey(): string;
  getPreviewOptions(): PreviewOptions;
  confirmAsk(message: string, okText?: string, title?: string): Promise<boolean>;
  showDocument(
    name: string,
    contents: string,
    path: string | null,
    handle: FileSystemFileHandle | null,
    persisted?: boolean,
  ): Promise<void>;
  exportBilingual(): void;
}

export interface TranslateAiDialogs {
  previewTranslation: PreviewTranslationController;
  translateDialogBox: TranslateDialog;
  batchDialogBox: BatchTranslateDialog;
  translateSettingsController: TranslateSettingsController;
  aiDialogBox: AiDialog;
  promptTemplateDialogBox: PromptTemplateDialog;
  aiChatBox: AiChatController;
  openAiChat(): void;
  initLanguagePickers(): void;
  initModelPicker(): void;
}

/** 翻译与 AI 相关对话框、预览翻译控制器和模型选择器的装配。 */
export function createTranslateAiDialogs(deps: TranslateAiDialogsDeps): TranslateAiDialogs {
  const { editor, getSettings, persistSettings, syncSettingsUi, getTranslateFlow, getAiFlow } =
    deps;
  const translateModelOptions: string[] = [];
  let modelPicker: LanguageCombobox | null = null;

  function initLanguagePickers(): void {
    for (const wrapper of document.querySelectorAll<HTMLElement>(
      '.language-picker:not(.model-picker)',
    )) {
      const input = wrapper.querySelector<HTMLInputElement>('input');
      const toggle = wrapper.querySelector<HTMLButtonElement>('.language-picker-toggle');
      if (input === null || toggle === null) continue;
      createLanguageCombobox({ input, toggle, languages: COMMON_LANGUAGES });
    }
  }

  function initModelPicker(): void {
    modelPicker = createLanguageCombobox({
      input: translateModelInput,
      toggle: translateModelToggle,
      languages: translateModelOptions,
      emptyMessage: () =>
        translateModelOptions.length === 0
          ? t('尚未获取模型，可点击「获取模型」或直接输入模型 ID')
          : t('没有匹配的模型，可直接输入自定义模型'),
    });
  }

  const previewTranslation = createPreviewTranslation({
    elements: {
      originalButton: previewOriginalButton,
      translatedButton: previewTranslatedButton,
      languageInput: previewTranslateLang,
      statusEl: previewTranslationStatus,
      retryButton: previewRetranslate,
      exportButton: previewExportBilingual,
    },
    getSource: () => editor.getValue(),
    getTarget: () => getTranslateFlow().currentTargetLanguage(),
    setTarget: (target) => {
      const settings = getSettings();
      settings.translateTarget = target;
      persistSettings();
      syncSettingsUi();
    },
    isConfigured: () => translationConfigured(getTranslateFlow().translationConfig()),
    onNotConfigured: getTranslateFlow().promptTranslationSetup,
    translate: (text, target, signal) =>
      translateMarkdown({
        config: getTranslateFlow().translationConfig(),
        targetLanguage: target,
        text,
        signal,
      }),
    renderTranslated: getTranslateFlow().renderTranslatedPreview,
    renderOriginal: getTranslateFlow().renderOriginalPreview,
    notify: (message, kind) => toast(message, kind ?? 'info', kind === 'error' ? 4200 : 2400),
    getCachedTranslation: (source, target) =>
      getCachedTranslation(
        source,
        target,
        translationCacheSignature(getTranslateFlow().translationConfig()),
      ),
    storeTranslation: (source, target, markdown) =>
      setCachedTranslation(
        source,
        target,
        translationCacheSignature(getTranslateFlow().translationConfig()),
        markdown,
      ),
    onExport: () => deps.exportBilingual(),
  });

  const translateDialogBox = createTranslateDialog({
    elements: {
      dialog: translateDialog,
      closeButton: translateClose,
      form: translateForm,
      languageInput: translateLanguage,
      scopeSelectionInput: translateScopeSelection,
      scopeDocumentInput: translateScopeDocument,
      scopeMetaEl: translateScopeMeta,
      sourceEl: translateSource,
      sourceLabelEl: translateSourceLabel,
      sourceTextEl: translateSourceText,
      statusEl: translateStatus,
      errorEl: translateError,
      loadingEl: translateLoading,
      resultEl: translateResult,
      resultTitleEl: translateResultTitle,
      resultPreviewEl: translateResultPreview,
      runActionsEl: translateRunActions,
      actionsEl: translateResultActions,
      cancelButton: translateCancel,
      runButton: translateRun,
      retryButton: translateRetry,
      copyButton: translateCopy,
      newTabButton: translateNewTab,
      applyButton: translateApply,
    },
    getSelectedText: () => editor.getSelectedText(),
    getDocumentText: () => editor.getValue(),
    getDefaultTarget: () => getTranslateFlow().currentTargetLanguage(),
    getConfig: () => getTranslateFlow().translationConfig(),
    renderMarkdown: (markdown) => getTranslateFlow().renderMarkdownSafeUiFragment(markdown),
    copyText: (text) => getTranslateFlow().copyTranslationText(text),
    onApply: (text, scope) => getTranslateFlow().applyTranslatedText(text, scope),
    onOpenInNewTab: (text, target) => void getTranslateFlow().openTranslatedInNewTab(text, target),
    onTargetUsed: (target) => getTranslateFlow().rememberTranslateTarget(target),
    notify: (message, kind) => toast(message, kind ?? 'info'),
  });

  const batchDialogBox = createBatchTranslateDialog({
    elements: {
      dialog: batchDialog,
      closeButton: batchClose,
      languageInput: batchLanguage,
      selectAllInput: batchSelectAll,
      listEl: batchList,
      errorEl: batchError,
      cancelButton: batchCancel,
      runButton: batchRun,
    },
    translate: (text, target, signal) =>
      translateMarkdown({
        config: getTranslateFlow().translationConfig(),
        targetLanguage: target,
        text,
        signal,
      }),
    onTranslated: async (tab, markdown, target) => {
      await deps.showDocument(
        getTranslateFlow().translatedFileNameFor(tab.name, target),
        markdown,
        null,
        null,
      );
    },
    onTargetUsed: (target) => getTranslateFlow().rememberTranslateTarget(target),
    notify: (message, kind) => toast(message, kind ?? 'info', kind === 'error' ? 4200 : 2400),
  });

  const translateSettingsController = createTranslateSettings({
    elements: {
      presetButtons: translatePresetButtons,
      websiteRow: translateProviderWebsiteRow,
      websiteLink: translateProviderWebsiteLink,
      baseUrlInput: translateBaseUrlInput,
      modelInput: translateModelInput,
      apiKeyInput: translateApiKeyInput,
      apiKeyToggle: translateApiKeyToggle,
      configStatus: translateConfigStatus,
      testButton: translateTestButton,
      fetchModelsButton: translateFetchModelsButton,
      testStatus: translateTestStatus,
      dialog: settingsDialog,
    },
    applyPreset: (provider: TranslationProvider, model: string) => {
      const settings = getSettings();
      settings.translateProvider = provider.id;
      settings.translateBaseUrl = provider.baseUrl;
      settings.translateModel = model.trim();
      // 切换服务商时控制器会清空旧 Key 的输入框，这里同步持久化
      if (translateApiKeyInput.value === '') deps.setTranslateApiKey('');
      persistSettings();
      syncSettingsUi();
    },
    applyCustom: (baseUrl: string, model: string) => {
      const settings = getSettings();
      settings.translateProvider = CUSTOM_PROVIDER_ID;
      settings.translateBaseUrl = baseUrl.trim();
      settings.translateModel = model.trim();
      persistSettings();
      syncSettingsUi();
    },
    getProviderId: () => getSettings().translateProvider,
    getTarget: () => getTranslateFlow().currentTargetLanguage(),
    hasStoredApiKey: () => deps.hasStoredApiKey(),
    onModelOptionsChange: (models) => {
      translateModelOptions.length = 0;
      translateModelOptions.push(...models);
    },
    onModelsFetched: () => {
      modelPicker?.open();
    },
    openWebsite: (url) => {
      void openExternal(url).catch((error: unknown) => {
        toast(t('无法打开链接：{error}', { error: errorMessage(error) }), 'error', 3200);
      });
    },
  });

  const aiDialogBox = createAiDialog({
    elements: {
      dialog: aiDialog,
      closeButton: aiClose,
      metaEl: aiMeta,
      sourceEl: aiSource,
      sourceLabelEl: aiSourceLabel,
      sourceTextEl: aiSourceText,
      loadingEl: aiLoading,
      errorEl: aiError,
      resultEl: aiResult,
      resultTitleEl: aiResultTitle,
      viewTabs: aiViewTabs,
      viewResult: aiViewResult,
      viewDiff: aiViewDiff,
      resultPreviewEl: aiResultPreview,
      diffEl: aiDiff,
      runActionsEl: aiRunActions,
      actionsEl: aiResultActions,
      cancelButton: aiCancel,
      runButton: aiRun,
      retryButton: aiRetry,
      copyButton: aiCopy,
      newTabButton: aiNewTab,
      applyButton: aiApply,
    },
    getConfig: () => getTranslateFlow().translationConfig(),
    renderMarkdown: (markdown) => getTranslateFlow().renderMarkdownSafeUiFragment(markdown),
    copyText: (text) => writeClipboard(text),
    onApply: (text, applyMode) => getAiFlow().applyAiResult(text, applyMode),
    onOpenInNewTab: (text, actionKey) => void getAiFlow().openAiResultInNewTab(text, actionKey),
    notify: (message, kind) => toast(message, kind ?? 'info'),
  });

  const promptTemplateDialogBox = createPromptTemplateDialog({
    elements: {
      dialog: promptTemplateDialog,
      closeButton: promptTemplateClose,
      select: promptTemplateSelect,
      preview: promptTemplatePreview,
      cancelButton: promptTemplateCancel,
      runButton: promptTemplateRun,
    },
    onRun: (template) => {
      const selected = editor.getSelectedText();
      const hasSelection = selected.trim() !== '';
      const text = hasSelection ? selected : editor.getValue();
      const scopeLabel: AiScopeLabel = hasSelection ? 'selection' : 'document';
      const applyMode: AiApplyMode = hasSelection ? 'replace-selection' : 'replace-document';
      if (text.trim() === '') {
        toast(t('编辑区为空，没有可写作的内容'), 'info', 2400);
        return;
      }
      aiDialogBox.open({ template, text, scopeLabel, applyMode });
    },
  });

  const aiChatBox = createAiChat({
    panel: aiChatPanel,
    messagesEl: aiChatMessages,
    inputEl: aiChatInput,
    sendButton: aiChatSend,
    stopButton: aiChatStop,
    clearButton: aiChatClear,
    closeButton: aiChatClose,
    statusEl: aiChatStatus,
    emptyEl: aiChatEmpty,
    suggestionsEl: aiChatSuggestions,
    jumpButton: aiChatJump,
    resizerEl: aiChatResizer,
    docNameEl: aiChatDocName,
    getDocumentName: () => deps.getFileName(),
    getDocumentKey: () => deps.getDocumentKey(),
    getSelectionText: () => editor.getSelectedText(),
    confirmClear: () => deps.confirmAsk(t('确认清空当前对话吗？'), t('清空'), t('清空对话')),
    confirmDeleteHistory: (title) =>
      deps.confirmAsk(t('确认删除对话“{title}”吗？', { title }), t('删除'), t('删除对话历史')),
    confirmClearHistory: () =>
      deps.confirmAsk(t('确认清空当前文档的全部对话历史吗？'), t('清空'), t('清空对话历史')),
    returnFocus: () => editor.focus(),
    ensureReady: () => getAiFlow().ensureAiServiceConfigured(),
    getDocumentText: () => editor.getValue(),
    getConfig: () => getTranslateFlow().translationConfig(),
    renderAssistant: (markdown, container) => {
      container.innerHTML = getTranslateFlow().renderMarkdownSafeUiFragment(markdown);
      decoratePreviewNodes([container], deps.getPreviewOptions());
    },
    notify: (message, kind) => toast(message, kind ?? 'info'),
    onOpenChange: (open) => {
      aiChatToggle.setAttribute('aria-pressed', String(open));
    },
  });

  function openAiChat(): void {
    if (!getAiFlow().ensureAiServiceConfigured()) return;
    aiChatBox.open();
  }

  aiChatToggle.addEventListener('click', () => {
    if (aiChatBox.isOpen()) aiChatBox.close();
    else openAiChat();
  });
  aiChatToggle.setAttribute('aria-pressed', String(aiChatBox.isOpen()));

  return {
    previewTranslation,
    translateDialogBox,
    batchDialogBox,
    translateSettingsController,
    aiDialogBox,
    promptTemplateDialogBox,
    aiChatBox,
    openAiChat,
    initLanguagePickers,
    initModelPicker,
  };
}
