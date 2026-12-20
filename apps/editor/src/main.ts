import { createAiChat } from './ai/ai-chat.js';
import { type AiApplyMode, type AiScopeLabel, createAiDialog } from './ai/ai-dialog.js';
import { createAiFlow } from './ai/ai-flow.js';
import { createPromptTemplateDialog } from './ai/prompt-template-dialog.js';
import {
  desktopCreateWorkspace,
  desktopCreateWorkspaceDir,
  desktopCreateWorkspaceFile,
  desktopDeleteWorkspaceEntry,
  desktopDeviceFingerprint,
  desktopFileStamp,
  desktopInitialFile,
  desktopLicenseAnchorRead,
  desktopLicenseAnchorWrite,
  desktopListen,
  desktopListWorkspace,
  desktopListWorkspaceDirs,
  desktopOnFileDrop,
  desktopPickFolder,
  desktopRead,
  desktopRenameWorkspaceEntry,
  desktopReplaceWorkspace,
  desktopSave,
  desktopSearchWorkspace,
  desktopSecretProtect,
  desktopSecretUnprotect,
  desktopSignalReady,
  desktopStopLanShare,
  inDesktop,
  nameOf,
  openExternal,
} from './app/bridge.js';
import { createClipboardActions, writeClipboard } from './app/clipboard.js';
import { createContextEntries } from './app/context-entries.js';
import { bindMainEvents } from './app/event-bindings.js';
import { createMenuRoutes } from './app/menu-routes.js';
import { createPaletteCommands } from './app/palette-commands.js';
import {
  loadRecent,
  type RecentFile,
  removeRecent,
  renameRecent,
  sampleDocument,
} from './app/state.js';
import { createViewLayout } from './app/view-layout.js';
import { createWindowLifecycle } from './app/window-lifecycle.js';
import { createCsvDialog } from './editor/csv-dialog.js';
import { csvToMarkdownTable } from './editor/csv-table.js';
import { createDocTemplateDialog } from './editor/doc-template-dialog.js';
import { listDocTemplates } from './editor/doc-templates.js';
import { createEditor, type EditorCommand, type EditorHandle } from './editor/editor.js';
import { createFrontmatterForm } from './editor/frontmatter-form.js';
import { minimalEdit } from './editor/frontmatter-model.js';
import { createImageRenameDialog } from './editor/image-rename-dialog.js';
import { createImageTools } from './editor/image-tools.js';
import { createLinkDialog } from './editor/link-dialog.js';
import { createLintDialog } from './editor/lint-dialog.js';
import { lintMarkdown } from './editor/markdown-lint.js';
import { createOutlineView } from './editor/outline-view.js';
import { createPresentation } from './editor/presentation.js';
import {
  decoratePresentationSlide,
  decoratePreviewNodes,
  type PreviewOptions,
} from './editor/preview.js';
import { createPrintPreview } from './editor/print-preview.js';
import { createRenderController, describeRenderError } from './editor/render-controller.js';
import { createSpeechController, markdownToSpeech, type SpeechState } from './editor/speech.js';
import { createStatusBar } from './editor/status-bar.js';
import { createTableEditor } from './editor/table-dialog.js';
import { createBatchExportDialog } from './export/batch-export-dialog.js';
import { downloadFile } from './export/export.js';
import { createExportFlows } from './export/export-flows.js';
import { createExportThemeDialog } from './export/export-theme-dialog.js';
import { createLanShareDialog } from './export/lan-share-dialog.js';
import { createStaticSiteDialog } from './export/static-site-dialog.js';
import { createKnowledgeGraphDialog } from './knowledge/knowledge-graph-dialog.js';
import { createKnowledgePanel } from './knowledge/knowledge-panel.js';
import { createLicenseController, type LicenseState } from './license/license.js';
import { createLicenseGate } from './license/license-gate.js';
import {
  createLicensePanel,
  LICENSE_RECHECK_INTERVAL_MS,
  type LicensePanel,
} from './license/license-panel.js';
import {
  hydrateDesktopSecrets as restoreDesktopSecrets,
  SECRET_SETTINGS_KEY,
} from './settings/desktop-secrets.js';
import {
  applyAppearance,
  applyTheme,
  loadSettings,
  type Settings,
  saveSettings,
  type ThemeTone,
} from './settings/settings.js';
import { createSettingsNav, type SettingsNavController } from './settings/settings-nav.js';
import { createSettingsPrompt } from './settings/settings-prompt.js';
import { createSettingsUi } from './settings/settings-ui.js';
import { createSerialQueue } from './shared/async-queue.js';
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
  batchExportCancel,
  batchExportClose,
  batchExportDialog,
  batchExportFormat,
  batchExportRun,
  batchLanguage,
  batchList,
  batchRun,
  batchSelectAll,
  commandDialog,
  commandInput,
  commandList,
  confirmCancel,
  confirmDialog,
  confirmMessage,
  confirmOk,
  confirmTitle,
  csvCancel,
  csvClose,
  csvDialog,
  csvError,
  csvHeader,
  csvInput,
  csvInsert,
  csvPreview,
  cursorPos,
  dirtyDot,
  divider,
  docTemplateCancel,
  docTemplateClose,
  docTemplateDialog,
  docTemplateFields,
  docTemplateRun,
  docTemplateSelect,
  editorHost,
  emptyEditor,
  emptyPreview,
  eolEl,
  exportThemeCancel,
  exportThemeClose,
  exportThemeDialog,
  exportThemeFooter,
  exportThemeHeader,
  exportThemePaper,
  exportThemeRun,
  exportThemeSelect,
  exportThemeToc,
  fileNameEl,
  frontmatterCard,
  frontmatterEl,
  gfmBadge,
  historyBody,
  historyCancel,
  historyClear,
  historyClose,
  historyCopy,
  historyDialog,
  historyEmpty,
  historyList,
  historyMeta,
  historyPreview,
  historyRestore,
  imageInput,
  imageRenameCancel,
  imageRenameClose,
  imageRenameDialog,
  imageRenameError,
  imageRenameForm,
  imageRenameInput,
  knowledgeBody,
  knowledgeCard,
  knowledgeGraphCanvas,
  knowledgeGraphClose,
  knowledgeGraphCloseAction,
  knowledgeGraphDialog,
  knowledgeGraphExport,
  lanShareClose,
  lanShareCopy,
  lanShareDialog,
  lanShareLocalUrl,
  lanShareOpen,
  lanShareStatus,
  lanShareStop,
  lanShareUrl,
  lanShareUrls,
  licenseActivate,
  licenseActivatedMeta,
  licenseBanner,
  licenseBannerActivate,
  licenseBannerBuy,
  licenseBannerText,
  licenseBuyHint,
  licenseBuyLink,
  licenseDeactivate,
  licenseDeviceName,
  licenseDevicesNote,
  licenseEmail,
  licenseKey,
  licenseMessage,
  licenseStatusNote,
  licenseStatusText,
  lightbox,
  lightboxClose,
  lightboxImage,
  linkCancel,
  linkClose,
  linkDialog,
  linkForm,
  linkText,
  linkTitle,
  linkUrl,
  lintCancel,
  lintClose,
  lintDialog,
  lintEmpty,
  lintList,
  lintMeta,
  menubar,
  menuGroups,
  menuRows,
  menuTriggers,
  notice,
  noticeAction,
  noticeText,
  outlineCount,
  outlineEl,
  outlineFilter,
  outlineResizer,
  panesEl,
  presentationClose,
  presentationCounter,
  presentationNext,
  presentationOverlay,
  presentationPrev,
  presentationProgressBar,
  presentationSlide,
  previewEl,
  previewExportBilingual,
  previewOriginalButton,
  previewPane,
  previewRetranslate,
  previewTranslatedButton,
  previewTranslateLang,
  previewTranslationStatus,
  printCancel,
  printConfirm,
  printDialog,
  printDocumentEl,
  printMeta,
  printOrientationButtons,
  printSheet,
  printTitle,
  promptCancel,
  promptClose,
  promptConfirm,
  promptDialog,
  promptError,
  promptForm,
  promptInput,
  promptLabel,
  promptTemplateCancel,
  promptTemplateClose,
  promptTemplateDialog,
  promptTemplatePreview,
  promptTemplateRun,
  promptTemplateSelect,
  promptTitle,
  recentList,
  saveStateEl,
  settingsDialog,
  shortcutsDialog,
  staticSiteCancel,
  staticSiteClose,
  staticSiteDialog,
  staticSiteHome,
  staticSiteRun,
  staticSiteTemplate,
  staticSiteTitle,
  staticSiteToc,
  statsEl,
  syncBadge,
  tabbar,
  tableAddCol,
  tableAddRow,
  tableCancel,
  tableClose,
  tableDialog,
  tableForm,
  tableGrid,
  tableSummary,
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
  trialAccept,
  trialActivate,
  trialDialog,
  trialDialogText,
  trialQuit,
  ttsBar,
  ttsPause,
  ttsStatus,
  ttsStop,
  windowClose,
  windowMaximize,
  windowMinimize,
  workspaceCaseToggle,
  workspaceClose,
  workspaceFileFilterInput,
  workspacePanel,
  workspaceRefresh,
  workspaceRegexToggle,
  workspaceReplaceAll,
  workspaceReplaceBar,
  workspaceReplaceInput,
  workspaceSearchInput,
  workspaceSearchResults,
  workspaceSearchStatus,
  workspaceStatus,
  workspaceTitle,
  workspaceTree,
  workspaceWholeWordToggle,
} from './shared/dom.js';
import { errorMessage } from './shared/errors.js';
import { resolveUiLanguage, setUiLanguage, t, translateStaticDom } from './shared/i18n.js';
import { hydrateIcons } from './shared/icons.js';
import { isPathSameOrInside, renamePathPrefix, sameFsPath } from './shared/paths.js';
import { readLocal, removeLocal, writeLocal } from './shared/storage.js';
import { createBatchTranslateDialog } from './translation/batch-translate-dialog.js';
import { createPreviewTranslation } from './translation/preview-translation.js';
import { createTranslateDialog } from './translation/translate-dialog.js';
import { createTranslateFlow } from './translation/translate-flow.js';
import { createTranslateSettings } from './translation/translate-settings.js';
import {
  COMMON_LANGUAGES,
  CUSTOM_PROVIDER_ID,
  type TranslationProvider,
  translateMarkdown,
  translationConfigured,
} from './translation/translation.js';
import {
  getCachedTranslation,
  setCachedTranslation,
  translationCacheSignature,
} from './translation/translation-cache.js';
import { createCommandPalette } from './ui/command-palette.js';
import { createConfirmDialog } from './ui/confirm-dialog.js';
import { createContextMenu } from './ui/context-menu.js';
import { createLanguageCombobox, type LanguageCombobox } from './ui/language-combobox.js';
import { createMenuController } from './ui/menu-controller.js';
import { createPromptDialog } from './ui/prompt-dialog.js';
import { createSidebarResize } from './ui/sidebar-resize.js';
import { createSplitDrag } from './ui/split-drag.js';
import { toast } from './ui/toast.js';
import { createWindowControls } from './ui/window-controls.js';
import { createUpdatePanel } from './update/update-panel.js';
import { createAutosaveController } from './workspace/autosave-controller.js';
import { loadSession, loadSessionHandles, saveSession } from './workspace/draft.js';
import {
  createExternalFileWatch,
  type ExternalFileWatch,
} from './workspace/external-file-watch.js';
import { createWorkspaceFileFlow } from './workspace/file-flow.js';
import {
  addHistorySnapshot,
  clearHistorySnapshots,
  getHistorySnapshot,
  type HistoryKind,
  historyKeyForTab,
  listHistorySnapshots,
  renameHistoryKeys,
} from './workspace/history.js';
import { createHistoryDialog } from './workspace/history-dialog.js';
import { createKnowledgeFlow } from './workspace/knowledge-flow.js';
import { renderRecentList } from './workspace/recent-view.js';
import { createSync, type SyncHandle } from './workspace/sync.js';
import {
  syncActiveTabMeta as applyActiveTabMeta,
  buildWorkspaceSession,
  collectSessionHandles,
  findActiveTab,
  type TabState,
} from './workspace/tab-session.js';
import { createTabsView } from './workspace/tab-view.js';
import { createWorkspaceController, type WorkspaceController } from './workspace/workspace.js';

function isAbort(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

/* ---------------- 状态 ---------------- */

let desktopSecretsAvailable = false;
let secretWriteSequence = 0;

/**
 * 桌面端 API Key 不落盘明文：使用系统凭据（Windows 当前用户 DPAPI）加密后存放在单独的
 * localStorage 键中，原 settings JSON 里的明文在首次启动时迁移并移除。
 */
async function hydrateDesktopSecrets(): Promise<void> {
  if (!inDesktop()) return;
  const secrets = await restoreDesktopSecrets(
    { protect: desktopSecretProtect, unprotect: desktopSecretUnprotect },
    { getItem: readLocal, setItem: writeLocal, removeItem: removeLocal },
    settings.translateApiKey,
  );
  desktopSecretsAvailable = secrets.available;
  if (secrets.apiKey !== null) settings.translateApiKey = secrets.apiKey;
  // 迁移失败时保留设置里的明文，避免丢失用户的 API Key
  if (secrets.clearLegacyPlaintext) saveSettings({ ...settings, translateApiKey: '' });
}

function persistSettings(): void {
  if (!inDesktop() || !desktopSecretsAvailable) {
    saveSettings(settings);
    return;
  }
  const apiKey = settings.translateApiKey;
  saveSettings({ ...settings, translateApiKey: '' });
  const sequence = ++secretWriteSequence;
  if (apiKey === '') {
    removeLocal(SECRET_SETTINGS_KEY);
    return;
  }
  void desktopSecretProtect(apiKey).then((encrypted) => {
    if (sequence !== secretWriteSequence) return;
    if (encrypted !== null && encrypted !== '') {
      writeLocal(SECRET_SETTINGS_KEY, encrypted);
    } else if (settings.translateApiKey === apiKey) {
      // 系统加密失败时回退为明文保存，避免用户丢失 API Key
      saveSettings(settings);
    }
  });
}

let settings: Settings = loadSettings();
await hydrateDesktopSecrets();
setUiLanguage(resolveUiLanguage(settings.language));
let theme: ThemeTone = applyTheme(settings.theme);
applyAppearance(settings);

const licenseController = createLicenseController(
  inDesktop()
    ? {
        anchor: {
          read: desktopLicenseAnchorRead,
          write: desktopLicenseAnchorWrite,
        },
        deviceIdProvider: desktopDeviceFingerprint,
      }
    : {},
);
const initialLicenseState: LicenseState = await licenseController.init();
let licensePanel: LicensePanel | null = null;
let settingsNav: SettingsNavController | null = null;

const updatePanel = createUpdatePanel({
  isCheckUpdatesEnabled: () => settings.checkUpdates,
  anyDirtyTab: () => anyDirtyTab(),
  captureHistoryForExit: () => captureHistoryForExit(),
  saveSessionForExit: () => saveSession(sessionSnapshot(), sessionHandles()),
  stopSpeech: () => speech.stop(),
  setAllowUnload: () => {
    allowUnload = true;
  },
});

const licenseGate = createLicenseGate(initialLicenseState, {
  getPanelState: () => licensePanel?.getState() ?? null,
  promptSettings: (request) => promptOpenSettings(request),
});
const { currentLicenseState, isLicenseLocked, showLicenseRequired, requireLicense } = licenseGate;

let currentPath: string | null = null;
let currentHandle: FileSystemFileHandle | null = null;
let fileName = '未命名.md';
let dirty = false;
let persistedToFile = false;
let saving = false;
let allowUnload = false;
let restoredSession = false;

let tabs: TabState[] = [];
let activeTabId = '';
let tabCounter = 0;
let tabSwitchToken = 0;

let sessionTimer = 0;
let historyTimer = 0;
const tabOperationQueue = createSerialQueue();
const tabApplyQueue = createSerialQueue();
let recentFiles: RecentFile[] = loadRecent();
let workspaceController: WorkspaceController | null = null;
let externalWatch: ExternalFileWatch | null = null;
const knowledgeFlow = createKnowledgeFlow({
  getWorkspaceController: () => workspaceController,
  getCurrentPath: () => currentPath,
  setKnowledgePanelIndex: (index) => knowledgePanel.setIndex(index),
  openKnowledgeGraphDialog: (index, path) => knowledgeGraphDialogBox.open(index, path),
});
const AUTOSAVE_DELAY_MS = 1400;
const AUTOSAVE_RETRY_MS = 200;
const HISTORY_SNAPSHOT_DELAY_MS = 30_000;
const autosave = createAutosaveController({
  delayMs: AUTOSAVE_DELAY_MS,
  retryMs: AUTOSAVE_RETRY_MS,
  isLocked: () => isLicenseLocked(),
  isEnabled: () => settings.autosave,
  isDirty: () => dirty,
  isSaving: () => saving,
  canSave: () => (inDesktop() ? currentPath !== null : currentHandle !== null),
  save: (silent) => saveFile(silent),
});

const tabsView = createTabsView({
  container: tabbar,
  getTabs: () => tabs,
  getActiveId: () => activeTabId,
  getActiveFileName: () => fileName,
  getActiveDirty: () => dirty,
});

function createTabRecord(
  name: string,
  contents: string,
  path: string | null,
  handle: FileSystemFileHandle | null,
  persisted: boolean,
): TabState {
  tabCounter += 1;
  return {
    id: `tab-${Date.now()}-${tabCounter}`,
    name,
    path,
    contents,
    dirty: false,
    persisted,
    handle,
  };
}

const storedSession = await loadSession();
if (storedSession !== null) {
  restoredSession = true;
  const storedHandles = await loadSessionHandles();
  tabs = storedSession.tabs.map((tab) => ({ ...tab, handle: storedHandles[tab.id] ?? null }));
  activeTabId = storedSession.activeId;
} else {
  const first = createTabRecord('未命名.md', sampleDocument(), null, null, false);
  tabs = [first];
  activeTabId = first.id;
}
const initialTab = tabs.find((tab) => tab.id === activeTabId) ?? tabs[0]!;
activeTabId = initialTab.id;
currentPath = initialTab.path;
currentHandle = initialTab.handle;
fileName = initialTab.name === '' ? '未命名.md' : initialTab.name;
persistedToFile = initialTab.persisted;
dirty = initialTab.dirty;

/* ---------------- 编辑器 ---------------- */

let sync: SyncHandle | null = null;
/** 右键菜单只移动光标，不应触发预览跟随滚动（否则滚动事件会立刻关闭菜单） */
let suppressCaretSync = false;
/** 大纲跳转由 CodeMirror 自行定位并同步滚动预览，忽略期间产生的编辑器滚动同步 */
let suppressEditorFollow = false;
let suppressEditorFollowTimer: ReturnType<typeof setTimeout> | undefined;
let caretFollowFrame = 0;
let caretFollowScrollTop = 0;

function cancelCaretFollow(): void {
  if (caretFollowFrame === 0) return;
  cancelAnimationFrame(caretFollowFrame);
  caretFollowFrame = 0;
}

function suppressEditorFollowBriefly(): void {
  suppressEditorFollow = true;
  if (suppressEditorFollowTimer !== undefined) clearTimeout(suppressEditorFollowTimer);
  suppressEditorFollowTimer = setTimeout(() => {
    suppressEditorFollow = false;
    suppressEditorFollowTimer = undefined;
  }, 150);
}

/**
 * 光标跟随延迟到下一帧再执行：键盘翻页等操作会同时滚动编辑区，
 * 若立即按光标位置滚预览，会与随后的滚动同步写入两个不同目标，造成预览跳动。
 */
function scheduleCaretFollow(): void {
  cancelCaretFollow();
  caretFollowScrollTop = editor.getScrollTop();
  caretFollowFrame = requestAnimationFrame(() => {
    caretFollowFrame = 0;
    if (editor.getScrollTop() !== caretFollowScrollTop) return;
    sync?.followCaret();
  });
}

const viewLayout = createViewLayout({
  getSettings: () => settings,
  persistSettings: () => persistSettings(),
  syncSettingsUI: () => settingsUi.syncSettingsUI(),
  syncMenuChecks: () => settingsUi.syncMenuChecks(),
  getEditor: () => editor,
  getSync: () => sync,
  getTheme: () => theme,
  setTheme: (next) => {
    theme = next;
  },
  renderNow: (forceFull) => renderController.renderNow(forceFull),
});
const {
  setView,
  syncOutlineToggle,
  applyOutlineSetting,
  applyFocusMode,
  toggleFocusMode,
  narrowLayout,
  closeOutlineDrawer,
  toggleOutlineDrawer,
  renderThemeButton,
  updateThemeButton,
  syncSystemTone,
  toggleTone,
} = viewLayout;

const editor: EditorHandle = createEditor({
  parent: editorHost,
  doc: initialTab.contents,
  lineNumbers: settings.lineNumbers,
  spellcheck: settings.spellcheck,
  snippets: settings.snippets,
  lintHints: settings.lintHints,
  onChange: () => {
    dirty = true;
    syncActiveTabMeta();
    tabsView.updateDirtyIndicator();
    statusBar.updateSaveState();
    renderController.scheduleRender();
    autosave.schedule();
    scheduleHistorySnapshot();
  },
  onSelection: (offset, explicitSelection) => {
    statusBar.updateCursor(offset);
    statusBar.applySelectionStats();
    if (settings.syncScroll && explicitSelection !== false && !suppressCaretSync)
      scheduleCaretFollow();
  },
  onScroll: () => {
    cancelCaretFollow();
    if (suppressEditorFollow) return;
    if (settings.syncScroll) sync?.followScroll();
  },
  onSave: () => void saveFile(),
  onSaveAs: () => void saveAs(),
  onLink: () => openLinkDialog(),
  onNewTab: () => void newFile(),
  onCloseTab: () => void closeActiveTab(),
  onToggleFocus: toggleFocusMode,
  onReadOnly: () => showLicenseRequired(),
});

sync = createSync({
  editor,
  preview: previewPane,
  getAnchors: () => renderController.getAnchors(),
  getViewportInset: () =>
    previewPane.querySelector<HTMLElement>('.preview-toolbar')?.offsetHeight ?? 0,
  isEnabled: () => settings.syncScroll && !previewTranslation.isTranslated(),
});

const presentation = createPresentation({
  elements: {
    overlay: presentationOverlay,
    slideEl: presentationSlide,
    counterEl: presentationCounter,
    progressBarEl: presentationProgressBar,
    prevButton: presentationPrev,
    nextButton: presentationNext,
    closeButton: presentationClose,
  },
  getMarkdown: () => editor.getValue(),
  renderMarkdown: (markdown) => translateFlow.renderMarkdownUiFragment(markdown),
  decorateSlide: (root) => decoratePresentationSlide(root, previewOptions()),
  notify: (message, kind) => toast(message, kind ?? 'info'),
});

function startPresentation(): void {
  closePopovers();
  presentation.open();
}

function syncSpeechUi(state: SpeechState): void {
  if (state === 'idle') {
    ttsBar.hidden = true;
    return;
  }
  ttsBar.hidden = false;
  if (state === 'paused') {
    ttsStatus.textContent = t('朗读已暂停');
    ttsPause.textContent = t('继续');
  } else {
    ttsStatus.textContent = t('正在朗读');
    ttsPause.textContent = t('暂停');
  }
}

const speech = createSpeechController({
  onStateChange: syncSpeechUi,
  notify: (message, kind) => toast(message, kind ?? 'info'),
});
syncSpeechUi('idle');
ttsPause.addEventListener('click', () => speech.togglePause());
ttsStop.addEventListener('click', () => speech.stop());

function toggleSpeech(): void {
  if (speech.state() !== 'idle') {
    speech.stop();
    return;
  }
  if (!speech.isSupported()) {
    toast(t('当前环境不支持语音朗读'), 'warning');
    return;
  }
  const selected = editor.getSelectedText();
  const text = selected.trim() !== '' ? selected : editor.getValue();
  const plain = markdownToSpeech(text);
  if (plain.trim() === '') {
    toast(t('没有可朗读的内容'), 'info');
    return;
  }
  speech.speak(plain);
}

const outlineView = createOutlineView({
  container: outlineEl,
  count: outlineCount,
  filter: outlineFilter,
  getCursor: () => editor.getCursor(),
});

const frontmatterForm = createFrontmatterForm({
  elements: { card: frontmatterCard, container: frontmatterEl },
  getMarkdown: () => editor.getValue(),
  applyMarkdown: (next) => applyFrontmatterMarkdown(next),
  notify: (message, kind) => toast(message, kind ?? 'error'),
});

const knowledgePanel = createKnowledgePanel({
  elements: { card: knowledgeCard, body: knowledgeBody },
  onOpenFile: (path) => void openPath(path),
  onOpenGraph: () => void knowledgeFlow.openKnowledgeGraph(),
});

const clipboardActions = createClipboardActions(editor);

async function cutSelection(): Promise<void> {
  if (!requireLicense()) return;
  await clipboardActions.cut();
}

async function pasteClipboard(): Promise<void> {
  if (!requireLicense()) return;
  await clipboardActions.paste();
}

function runEditorCommand(name: EditorCommand): void {
  if (!requireLicense()) return;
  editor.command(name);
}

function runHeading(depth: number): void {
  if (!requireLicense()) return;
  editor.setHeading(depth);
}

const statusBar = createStatusBar({
  stats: statsEl,
  eol: eolEl,
  cursor: cursorPos,
  saveState: saveStateEl,
  dirtyDot,
  emptyEditor,
  emptyPreview,
  getSelectedText: () => editor.getSelectedText(),
  getLineCol: (offset) => editor.getLineCol(offset),
  getSaveState: () => ({ saving, dirty, persisted: persistedToFile }),
  getFileName: () => fileName,
  getWritingGoal: () => settings.writingGoal,
  onCursor: (offset) => outlineView.updateActive(offset),
});

const imageToolsRaw = createImageTools({
  editor,
  getCurrentPath: () => currentPath,
  lightbox,
  lightboxImage,
  lightboxClose,
  imageInput,
});
const imageTools = {
  ...imageToolsRaw,
  async insertImageFromPath(path: string): Promise<void> {
    if (!requireLicense()) return;
    await imageToolsRaw.insertImageFromPath(path);
  },
  async insertImageFile(file: File): Promise<void> {
    if (!requireLicense()) return;
    await imageToolsRaw.insertImageFile(file);
  },
};

const windowLifecycle = createWindowLifecycle({
  getSettings: () => settings,
  getTabs: () => tabs,
  getActiveTabId: () => activeTabId,
  isDirty: () => dirty,
  anyDirtyTab: () => anyDirtyTab(),
  confirmAsk: (message, okText, title) => confirmPrompt.ask(message, okText, title),
  captureHistoryForExit: () => captureHistoryForExit(),
  sessionSnapshot: () => sessionSnapshot(),
  sessionHandles: () => sessionHandles(),
  stopSpeech: () => speech.stop(),
  setAllowUnload: () => {
    allowUnload = true;
  },
  flushAutosave: () => autosave.flush(),
  cancelHistorySnapshot: () => cancelHistorySnapshot(),
});
const { requestQuit, handleWindowClose, closeRecent, closeHeading, closePopovers } =
  windowLifecycle;

const printPreview = createPrintPreview({
  getFileName: () => fileName,
  preview: previewEl,
  previewOptions,
  getTheme: () => theme,
  dialog: printDialog,
  sheet: printSheet,
  document: printDocumentEl,
  title: printTitle,
  meta: printMeta,
  cancelButton: printCancel,
  confirmButton: printConfirm,
  orientationButtons: printOrientationButtons,
  onBeforeOpen: closePopovers,
});

const confirmPrompt = createConfirmDialog({
  dialog: confirmDialog,
  title: confirmTitle,
  message: confirmMessage,
  okButton: confirmOk,
  cancelButton: confirmCancel,
});

const promptOpenSettings = createSettingsPrompt({
  ask: (message, okText, title) => confirmPrompt.ask(message, okText, title),
  isDialogOpen: () => confirmDialog.open,
  openSettings: (tab, focus) => settingsUi.openSettings(tab, focus),
  defer: (run) => window.setTimeout(run, 0),
});

const linkDialogBox = createLinkDialog({
  dialog: linkDialog,
  form: linkForm,
  textInput: linkText,
  urlInput: linkUrl,
  titleInput: linkTitle,
  cancelButton: linkCancel,
  closeButton: linkClose,
  editor,
});

const tableEditor = createTableEditor({
  editor,
  elements: {
    dialog: tableDialog,
    form: tableForm,
    grid: tableGrid,
    summary: tableSummary,
    addRow: tableAddRow,
    addCol: tableAddCol,
    cancel: tableCancel,
    close: tableClose,
  },
});

/* ---------------- 翻译 ---------------- */

const translateFlow = createTranslateFlow({
  getSettings: () => settings,
  persistSettings: () => persistSettings(),
  syncSettingsUI: () => settingsUi.syncSettingsUI(),
  showNotice: (message, action, tone) => showNotice(message, action, tone),
  promptSettings: promptOpenSettings,
  ensureSafeProcessor: () => renderController.ensureSafeProcessor(),
  ensureTranslatedProcessor: () => renderController.ensureTranslatedProcessor(),
  describeRenderError,
  getPreviewOptions: () => previewOptions(),
  getPreviewPatchOptions: () => previewPatchOptions(),
  renderNow: (forceFull) => renderController.renderNow(forceFull),
  requireLicense: () => requireLicense(),
  showDocument: (name, contents, path, handle, persisted) =>
    showDocument(name, contents, path, handle, persisted),
  getFileName: () => fileName,
  replaceSelection: (text) => editor.replaceSelection(text),
  replaceDocument: (text) => editor.replaceDocument(text),
  openTranslateDialog: (preset) => translateDialogBox.open(preset),
  openBatchTranslateDialog: (payload) => batchDialogBox.open(payload),
  syncPreviewTarget: (target, force) => previewTranslation.syncTarget(target, force),
  getBatchTabs: () =>
    tabs.map((tab) => ({
      id: tab.id,
      name: tab.id === activeTabId ? fileName : tab.name,
      contents: tab.id === activeTabId ? editor.getValue() : tab.contents,
    })),
});

/* ---------------- AI 写作 ---------------- */

const aiFlow = createAiFlow({
  getSettings: () => settings,
  getTranslationConfig: () => translateFlow.translationConfig(),
  promptSettings: promptOpenSettings,
  requireLicense: () => requireLicense(),
  getSelectedText: () => editor.getSelectedText(),
  getValue: () => editor.getValue(),
  getSelectionEnd: () => editor.view.state.selection.main.to,
  getFileName: () => fileName,
  openAiDialog: (payload) => aiDialogBox.open(payload),
  showDocument: (name, contents, path, handle, persisted) =>
    showDocument(name, contents, path, handle, persisted),
  replaceSelection: (text) => editor.replaceSelection(text),
  replaceDocument: (text) => editor.replaceDocument(text),
  insertAfterSelection: (text) => editor.insertAfterSelection(text),
  openPromptTemplateDialog: (templates) => promptTemplateDialogBox.open(templates),
});

function newFromTemplateFlow(): void {
  if (!requireLicense()) return;
  closePopovers();
  const templates = listDocTemplates(settings.docTemplates);
  docTemplateDialogBox.open(templates);
}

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

const previewTranslationRaw = createPreviewTranslation({
  elements: {
    originalButton: previewOriginalButton,
    translatedButton: previewTranslatedButton,
    languageInput: previewTranslateLang,
    statusEl: previewTranslationStatus,
    retryButton: previewRetranslate,
    exportButton: previewExportBilingual,
  },
  getSource: () => editor.getValue(),
  getTarget: () => translateFlow.currentTargetLanguage(),
  setTarget: (target) => {
    settings.translateTarget = target;
    persistSettings();
    settingsUi.syncSettingsUI();
  },
  isConfigured: () => translationConfigured(translateFlow.translationConfig()),
  onNotConfigured: translateFlow.promptTranslationSetup,
  translate: (text, target, signal) =>
    translateMarkdown({
      config: translateFlow.translationConfig(),
      targetLanguage: target,
      text,
      signal,
    }),
  renderTranslated: translateFlow.renderTranslatedPreview,
  renderOriginal: translateFlow.renderOriginalPreview,
  notify: (message, kind) => toast(message, kind ?? 'info', kind === 'error' ? 4200 : 2400),
  getCachedTranslation: (source, target) =>
    getCachedTranslation(
      source,
      target,
      translationCacheSignature(translateFlow.translationConfig()),
    ),
  storeTranslation: (source, target, markdown) =>
    setCachedTranslation(
      source,
      target,
      translationCacheSignature(translateFlow.translationConfig()),
      markdown,
    ),
  onExport: () => void exportFlows.exportBilingual(),
});
const previewTranslation = {
  ...previewTranslationRaw,
  setMode(translated: boolean): void {
    if (translated && !requireLicense()) return;
    previewTranslationRaw.setMode(translated);
  },
  refresh(): void {
    if (!requireLicense()) return;
    previewTranslationRaw.refresh();
  },
};

/* ---------------- 许可与激活 ---------------- */

licensePanel = createLicensePanel({
  controller: licenseController,
  initialState: initialLicenseState,
  elements: {
    licenseActivate,
    licenseActivatedMeta,
    licenseBanner,
    licenseBannerActivate,
    licenseBannerBuy,
    licenseBannerText,
    licenseBuyHint,
    licenseBuyLink,
    licenseDeactivate,
    licenseDeviceName,
    licenseDevicesNote,
    licenseEmail,
    licenseKey,
    licenseMessage,
    licenseStatusNote,
    licenseStatusText,
    trialAccept,
    trialActivate,
    trialDialog,
    trialDialogText,
    trialQuit,
  },
  hooks: {
    setReadOnly: (locked) => editor.setReadOnly(locked),
    setImageInputDisabled: (disabled) => {
      imageInput.disabled = disabled;
    },
    cancelAutosave: () => autosave.cancel(),
    isPreviewTranslated: () => previewTranslation.isTranslated(),
    stopPreviewTranslation: () => previewTranslation.setMode(false),
    hasPendingAutosave: () => settings.autosave && dirty,
    resumeAutosave: () => autosave.schedule(),
    onUnlocked: () => captureHistoryForActive('auto'),
    openSettings: (tab) => settingsUi.openSettings(tab),
    requestClose: () => handleWindowClose(),
    toast: (message, kind, duration) => toast(message, kind ?? 'info', duration),
    errorMessage,
  },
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
  getDefaultTarget: () => translateFlow.currentTargetLanguage(),
  getConfig: () => translateFlow.translationConfig(),
  renderMarkdown: (markdown) => translateFlow.renderMarkdownSafeUiFragment(markdown),
  copyText: (text) => translateFlow.copyTranslationText(text),
  onApply: (text, scope) => translateFlow.applyTranslatedText(text, scope),
  onOpenInNewTab: (text, target) => void translateFlow.openTranslatedInNewTab(text, target),
  onTargetUsed: (target) => translateFlow.rememberTranslateTarget(target),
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
      config: translateFlow.translationConfig(),
      targetLanguage: target,
      text,
      signal,
    }),
  onTranslated: async (tab, markdown, target) => {
    if (!requireLicense()) return;
    await showDocument(translateFlow.translatedFileNameFor(tab.name, target), markdown, null, null);
  },
  onTargetUsed: (target) => translateFlow.rememberTranslateTarget(target),
  notify: (message, kind) => toast(message, kind ?? 'info', kind === 'error' ? 4200 : 2400),
});

const exportThemeDialogBox = createExportThemeDialog({
  elements: {
    dialog: exportThemeDialog,
    closeButton: exportThemeClose,
    select: exportThemeSelect,
    tocCheckbox: exportThemeToc,
    headerInput: exportThemeHeader,
    footerInput: exportThemeFooter,
    paperSelect: exportThemePaper,
    cancelButton: exportThemeCancel,
    runButton: exportThemeRun,
  },
  onExport: (config) => void exportFlows.exportDocument(config),
});

const batchExportDialogBox = createBatchExportDialog({
  elements: {
    dialog: batchExportDialog,
    formatSelect: batchExportFormat,
    closeButton: batchExportClose,
    cancelButton: batchExportCancel,
    runButton: batchExportRun,
  },
  onExport: (format) => void exportFlows.runBatchExport(format),
});

const staticSiteDialogBox = createStaticSiteDialog({
  elements: {
    dialog: staticSiteDialog,
    closeButton: staticSiteClose,
    titleInput: staticSiteTitle,
    templateSelect: staticSiteTemplate,
    tocCheckbox: staticSiteToc,
    homeCheckbox: staticSiteHome,
    cancelButton: staticSiteCancel,
    runButton: staticSiteRun,
  },
  onRun: (config) => {
    void exportFlows.runStaticSiteExport(config);
  },
});

const lanShareDialogBox = createLanShareDialog({
  elements: {
    dialog: lanShareDialog,
    closeButton: lanShareClose,
    statusEl: lanShareStatus,
    urlsEl: lanShareUrls,
    urlInput: lanShareUrl,
    localUrlInput: lanShareLocalUrl,
    copyButton: lanShareCopy,
    openButton: lanShareOpen,
    stopButton: lanShareStop,
  },
  copyText: (text) => writeClipboard(text),
  openUrl: (url) => {
    void openExternal(url).catch((error: unknown) => {
      toast(t('无法打开链接：{error}', { error: errorMessage(error) }), 'error', 3200);
    });
  },
  onStop: () => {
    exportFlows.invalidateLanShare();
    void desktopStopLanShare()
      .then(() => lanShareDialogBox.close())
      .catch(() => lanShareDialogBox.close());
  },
  notify: (message, kind) => toast(message, kind ?? 'info'),
});

const imageRenameDialogBox = createImageRenameDialog({
  dialog: imageRenameDialog,
  form: imageRenameForm,
  input: imageRenameInput,
  error: imageRenameError,
  closeButton: imageRenameClose,
  cancelButton: imageRenameCancel,
});

const promptDialogBox = createPromptDialog({
  dialog: promptDialog,
  form: promptForm,
  title: promptTitle,
  label: promptLabel,
  input: promptInput,
  error: promptError,
  closeButton: promptClose,
  cancelButton: promptCancel,
  confirmButton: promptConfirm,
});

function exportThemedDocument(): void {
  if (!requireLicense()) return;
  exportThemeDialogBox.open();
}

let translateSettingsController: ReturnType<typeof createTranslateSettings> | null = null;

translateSettingsController = createTranslateSettings({
  elements: {
    presetButtons: translatePresetButtons,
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
    settings.translateProvider = provider.id;
    settings.translateBaseUrl = provider.baseUrl;
    settings.translateModel = model.trim();
    // 切换服务商时控制器会清空旧 Key 的输入框，这里同步持久化
    if (translateApiKeyInput.value === '') settings.translateApiKey = '';
    persistSettings();
    settingsUi.syncSettingsUI();
  },
  applyCustom: (baseUrl: string, model: string) => {
    settings.translateProvider = CUSTOM_PROVIDER_ID;
    settings.translateBaseUrl = baseUrl.trim();
    settings.translateModel = model.trim();
    persistSettings();
    settingsUi.syncSettingsUI();
  },
  getProviderId: () => settings.translateProvider,
  getTarget: () => translateFlow.currentTargetLanguage(),
  onModelOptionsChange: (models) => {
    translateModelOptions.length = 0;
    translateModelOptions.push(...models);
  },
  onModelsFetched: () => {
    modelPicker?.open();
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
  getConfig: () => translateFlow.translationConfig(),
  renderMarkdown: (markdown) => translateFlow.renderMarkdownSafeUiFragment(markdown),
  copyText: (text) => writeClipboard(text),
  onApply: (text, applyMode) => aiFlow.applyAiResult(text, applyMode),
  onOpenInNewTab: (text, actionKey) => void aiFlow.openAiResultInNewTab(text, actionKey),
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

const docTemplateDialogBox = createDocTemplateDialog({
  elements: {
    dialog: docTemplateDialog,
    closeButton: docTemplateClose,
    select: docTemplateSelect,
    fields: docTemplateFields,
    cancelButton: docTemplateCancel,
    runButton: docTemplateRun,
  },
  onRun: (template, content, title) => {
    createDocumentFromTemplate(template, content, title);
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
  getDocumentName: () => fileName,
  confirmClear: () => confirmPrompt.ask(t('确认清空当前对话吗？'), t('清空'), t('清空对话')),
  returnFocus: () => editor.focus(),
  ensureReady: () => {
    if (!requireLicense()) return false;
    return aiFlow.ensureAiServiceConfigured();
  },
  getDocumentText: () => editor.getValue(),
  getConfig: () => translateFlow.translationConfig(),
  renderAssistant: (markdown, container) => {
    container.innerHTML = translateFlow.renderMarkdownSafeUiFragment(markdown);
    decoratePreviewNodes([container], previewOptions());
  },
  notify: (message, kind) => toast(message, kind ?? 'info'),
});

function openAiChat(): void {
  if (!requireLicense() || !aiFlow.ensureAiServiceConfigured()) return;
  aiChatBox.open();
}

const csvDialogBox = createCsvDialog({
  elements: {
    dialog: csvDialog,
    closeButton: csvClose,
    input: csvInput,
    headerInput: csvHeader,
    errorEl: csvError,
    previewEl: csvPreview,
    cancelButton: csvCancel,
    insertButton: csvInsert,
  },
  convert: (text, header) => csvToMarkdownTable(text, { header }),
  renderMarkdown: (markdown) => translateFlow.renderMarkdownSafeUiFragment(markdown),
  onInsert: (table) => {
    if (!requireLicense()) return;
    editor.replaceSelection(table);
    toast(t('已插入表格'), 'success');
  },
});

const lintDialogBox = createLintDialog({
  elements: {
    dialog: lintDialog,
    closeButton: lintClose,
    metaEl: lintMeta,
    emptyEl: lintEmpty,
    listEl: lintList,
    cancelButton: lintCancel,
  },
  getIssues: () => lintMarkdown(editor.getValue()),
  onJump: (issue) => {
    editor.view.dispatch({
      selection: { anchor: issue.from, head: issue.to },
      scrollIntoView: true,
    });
    editor.focus();
  },
});

const historyDialogBox = createHistoryDialog({
  elements: {
    dialog: historyDialog,
    closeButton: historyClose,
    metaEl: historyMeta,
    emptyEl: historyEmpty,
    bodyEl: historyBody,
    listEl: historyList,
    previewEl: historyPreview,
    clearButton: historyClear,
    cancelButton: historyCancel,
    copyButton: historyCopy,
    restoreButton: historyRestore,
  },
  listSnapshots: (docKey) => listHistorySnapshots(docKey),
  loadSnapshot: (id) => getHistorySnapshot(id),
  renderMarkdown: (markdown) => translateFlow.renderMarkdownUiFragment(markdown),
  copyText: (text) => writeClipboard(text),
  onRestore: (content) => {
    if (!requireLicense()) return;
    captureHistoryForActive('before-restore');
    editor.replaceDocument(content);
    toast(t('已恢复历史版本，可用 Ctrl+Z 撤销'), 'success');
  },
  onClear: async (docKey) => {
    const ok = await confirmPrompt.ask(
      t('确定清除当前文档的全部历史版本吗？此操作无法撤销。'),
      t('清除历史'),
      t('清除历史版本'),
    );
    if (!ok) return false;
    try {
      await clearHistorySnapshots(docKey);
    } catch (error) {
      toast(t('清除历史版本失败：{error}', { error: errorMessage(error) }), 'error', 4200);
      return false;
    }
    toast(t('已清除历史版本'), 'success');
    return true;
  },
  notify: (message, kind) => toast(message, kind ?? 'info'),
});

async function openHistoryDialog(): Promise<void> {
  const docKey = activeHistoryKey();
  if (!isLicenseLocked()) {
    try {
      await addHistorySnapshot(docKey, editor.getValue(), 'auto');
    } catch {
      /* 快照写入失败时仍打开历史面板 */
    }
  }
  historyDialogBox.open({ docKey, title: fileName });
}

const knowledgeGraphDialogBox = createKnowledgeGraphDialog({
  elements: {
    dialog: knowledgeGraphDialog,
    closeButton: knowledgeGraphClose,
    closeAction: knowledgeGraphCloseAction,
    canvas: knowledgeGraphCanvas,
    exportButton: knowledgeGraphExport,
  },
  onOpenFile: (path) => {
    knowledgeGraphDialogBox.close();
    void openPath(path);
  },
});

function openLinkDialog(): void {
  if (!requireLicense()) return;
  linkDialogBox.open();
}

function openCsvDialog(): void {
  if (!requireLicense()) return;
  csvDialogBox.open();
}

function openTableEditor(): void {
  if (!requireLicense()) return;
  tableEditor.open();
}

function openPrintPreview(): void {
  if (!requireLicense()) return;
  void printPreview.open();
}

/* ---------------- 右键菜单 ---------------- */

const contextEntries = createContextEntries({
  getSettings: () => settings,
  getTabs: () => tabs,
  getOutlineResult: () => renderController.getOutlineResult(),
  getKnowledgeIndex: () => knowledgeFlow.getIndex(),
  getCurrentPath: () => currentPath,
  getSync: () => sync,
  editor,
  outlineView,
  imageTools,
  imageRenameDialogBox,
  cutSelection: () => cutSelection(),
  copySelection: () => clipboardActions.copy(),
  pasteClipboard: () => pasteClipboard(),
  runEditorCommand: (command) => runEditorCommand(command),
  openLinkDialog: () => openLinkDialog(),
  openTranslateDialog: (preset) => translateFlow.openTranslateDialog(preset),
  runAiWriting: (action) => aiFlow.runAiWriting(action),
  openPath: (path) => openPath(path),
  exportDocument: () => exportFlows.exportDocument(),
  newFile: () => newFile(),
  closeTab: (id) => closeTab(id),
  closeTabs: (ids, preferredId) => closeTabs(ids, preferredId),
  openFile: () => openFile(),
  saveFile: () => saveFile(),
  openSettings: () => settingsUi.openSettings(),
  openCommandPalette: () => commandPalette.open(),
  setSuppressCaretSync: (value) => {
    suppressCaretSync = value;
  },
  cancelCaretFollow: () => cancelCaretFollow(),
  suppressEditorFollowBriefly: () => suppressEditorFollowBriefly(),
  narrowLayout: () => narrowLayout(),
  closeOutlineDrawer: () => closeOutlineDrawer(),
});

const contextMenu = createContextMenu({
  onOpen: () => {
    closePopovers();
    menuController.close();
  },
});

const windowControls = createWindowControls({
  minimizeButton: windowMinimize,
  maximizeButton: windowMaximize,
  closeButton: windowClose,
  menubar,
  onClose: () => void handleWindowClose(),
});

createSplitDrag({
  divider,
  panes: panesEl,
  getRatio: () => settings.splitRatio,
  setRatio: (ratio) => {
    settings.splitRatio = ratio;
    document.documentElement.style.setProperty('--split-left', `${ratio * 100}%`);
  },
  onCommit: () => persistSettings(),
});

const sidebarResize = createSidebarResize({
  handle: outlineResizer,
  getWidth: () => settings.outlineWidth,
  setWidth: (width) => {
    settings.outlineWidth = width;
    document.documentElement.style.setProperty('--outline-width', `${width}px`);
  },
  onCommit: () => persistSettings(),
});

/* ---------------- 渲染 ---------------- */

function previewOptions(): PreviewOptions {
  return {
    theme,
    math: settings.math,
    mermaid: settings.mermaid,
    resolveImage: imageTools.resolveImage,
    loadImage: imageTools.loadLocalImage,
  };
}

function previewPatchOptions() {
  return {
    blockRemoteContent: settings.blockRemoteContent,
    remoteBlockedLabel: t('已阻止远程图片'),
  };
}

const renderController = createRenderController({
  getSettings: () => settings,
  getPreviewOptions: () => previewOptions(),
  getPreviewPatchOptions: () => previewPatchOptions(),
  getCurrentPath: () => currentPath,
  editor,
  outlineView,
  frontmatterForm,
  knowledgePanel,
  statusBar,
  previewTranslation,
  showNotice: (message) => showNotice(message),
  scheduleSession: () => scheduleSession(),
  requireLicense: () => requireLicense(),
});

function activeTab(): TabState | undefined {
  return findActiveTab(tabs, activeTabId);
}

/* ---------------- 本地历史版本 ---------------- */

function activeHistoryKey(): string {
  const tab = activeTab();
  return historyKeyForTab(tab ?? { path: currentPath, id: activeTabId });
}

function captureHistoryForActive(kind: HistoryKind): void {
  if (isLicenseLocked()) return;
  void addHistorySnapshot(activeHistoryKey(), editor.getValue(), kind).catch(() => undefined);
}

function captureHistoryForTab(
  tab: { path: string | null; id: string; contents: string },
  kind: HistoryKind,
): void {
  if (isLicenseLocked()) return;
  void addHistorySnapshot(historyKeyForTab(tab), tab.contents, kind).catch(() => undefined);
}

function cancelHistorySnapshot(): void {
  if (historyTimer !== 0) {
    clearTimeout(historyTimer);
    historyTimer = 0;
  }
}

function scheduleHistorySnapshot(): void {
  cancelHistorySnapshot();
  historyTimer = window.setTimeout(() => {
    historyTimer = 0;
    captureHistoryForActive('auto');
  }, HISTORY_SNAPSHOT_DELAY_MS);
}

function captureHistoryForExit(): Promise<void> {
  cancelHistorySnapshot();
  if (isLicenseLocked()) return Promise.resolve();
  const jobs: Promise<unknown>[] = [];
  for (const tab of tabs) {
    if (tab.id === activeTabId) {
      jobs.push(
        addHistorySnapshot(
          historyKeyForTab({ path: currentPath, id: tab.id }),
          editor.getValue(),
          'auto',
        ),
      );
    } else {
      jobs.push(addHistorySnapshot(historyKeyForTab(tab), tab.contents, 'auto'));
    }
  }
  return Promise.allSettled(jobs).then(() => undefined);
}

/** 把当前编辑器里的元数据写回活动标签；不复制正文，避免每次输入都 O(n) */
function syncActiveTabMeta(): void {
  const tab = activeTab();
  if (tab === undefined) return;
  applyActiveTabMeta(tab, {
    name: fileName,
    path: currentPath,
    handle: currentHandle,
    dirty,
    persisted: persistedToFile,
  });
}

/** 切换标签前保存正文、光标与撤销历史 */
function snapshotActiveTab(): void {
  const tab = activeTab();
  if (tab === undefined) return;
  syncActiveTabMeta();
  tab.contents = editor.getValue();
  tab.cursor = editor.getCursor();
  tab.scrollTop = editor.view.scrollDOM.scrollTop;
  tab.previewScrollTop = previewPane.scrollTop;
  tab.editorState = editor.getState();
}

function sessionSnapshot() {
  syncActiveTabMeta();
  return buildWorkspaceSession(tabs, activeTabId, {
    name: fileName,
    path: currentPath,
    handle: currentHandle,
    dirty,
    persisted: persistedToFile,
    contents: editor.getValue(),
    cursor: editor.getCursor(),
    scrollTop: editor.view.scrollDOM.scrollTop,
    previewScrollTop: previewPane.scrollTop,
  });
}

function sessionHandles(): Record<string, FileSystemFileHandle> {
  return collectSessionHandles(tabs);
}

let sessionFailureReported = false;

function scheduleSession(): void {
  if (sessionTimer !== 0) clearTimeout(sessionTimer);
  sessionTimer = window.setTimeout(() => {
    sessionTimer = 0;
    const snapshot = sessionSnapshot();
    const handles = sessionHandles();
    void saveSession(snapshot, handles).then((saved) => {
      if (saved || sessionFailureReported) return;
      sessionFailureReported = true;
      toast(t('会话无法写入本地存储，请及时手动保存文件'), 'warning', 6000);
    });
  }, 450);
}

interface NoticeAction {
  label: string;
  run: () => void;
}

type NoticeTone = 'danger' | 'info';

let noticeActionHandler: (() => void) | null = null;

function showNotice(message: string, action?: NoticeAction, tone: NoticeTone = 'danger'): void {
  noticeText.textContent = message;
  notice.dataset.tone = tone;
  noticeActionHandler = action?.run ?? null;
  if (action === undefined) {
    noticeAction.hidden = true;
    noticeAction.textContent = '';
  } else {
    noticeAction.textContent = action.label;
    noticeAction.hidden = false;
  }
  notice.hidden = false;
}

/* ---------------- 统计与状态栏 ---------------- */

function updateFileName(): void {
  const shownName = fileName === '未命名.md' ? t(fileName) : fileName;
  fileNameEl.textContent = shownName;
  fileNameEl.title = currentPath ?? shownName;
  statusBar.updateSaveState();
  syncActiveTabMeta();
  renderTabs();
}

function renderTabs(): void {
  syncActiveTabMeta();
  tabsView.render();
}

function updateBadges(): void {
  gfmBadge.textContent = settings.gfm ? 'GFM' : 'CommonMark';
  gfmBadge.dataset.on = String(settings.gfm);
  gfmBadge.setAttribute('aria-pressed', String(settings.gfm));
  gfmBadge.title = settings.gfm
    ? t('已启用 GFM 扩展，点击切换为 CommonMark')
    : t('仅 CommonMark，点击启用 GFM 扩展');
  syncBadge.dataset.on = String(settings.syncScroll);
  syncBadge.setAttribute('aria-pressed', String(settings.syncScroll));
  syncBadge.title = settings.syncScroll
    ? t('滚动同步已开启，点击关闭')
    : t('滚动同步已关闭，点击开启');
}

/** 状态栏右侧快捷开关与菜单共用同一套切换逻辑 */
function toggleSyncScrollSetting(): void {
  settings.syncScroll = !settings.syncScroll;
  persistSettings();
  settingsUi.syncSettingsUI();
  settingsUi.syncMenuChecks();
}

function toggleGfmSetting(): void {
  settings.gfm = !settings.gfm;
  persistSettings();
  settingsUi.syncSettingsUI();
  settingsUi.syncMenuChecks();
  renderController.renderNow();
}

gfmBadge.addEventListener('click', () => toggleGfmSetting());
syncBadge.addEventListener('click', () => toggleSyncScrollSetting());

/* ---------------- 大纲 ---------------- */

function applyFrontmatterMarkdown(next: string): void {
  const old = editor.getValue();
  const edit = minimalEdit(old, next);
  if (edit === null) return;
  editor.replaceRange(edit.from, edit.to, edit.insert);
}

/* ---------------- 设置 ---------------- */

const settingsUi = createSettingsUi({
  getSettings: () => settings,
  persistSettings: () => persistSettings(),
  applyThemeToState: () => {
    theme = applyTheme(settings.theme);
  },
  updateThemeButton: () => updateThemeButton(),
  renderThemeButton: () => renderThemeButton(),
  syncSystemTone: () => syncSystemTone(),
  renderNow: (forceFull) => renderController.renderNow(forceFull),
  applyOutlineSetting: () => applyOutlineSetting(),
  applyFocusMode: () => applyFocusMode(),
  setView: (mode, persist) => setView(mode, persist),
  updateBadges: () => updateBadges(),
  updateFileName: () => updateFileName(),
  syncSpeechUi: (state) => syncSpeechUi(state),
  speechState: () => speech.state(),
  currentTargetLanguage: () => translateFlow.currentTargetLanguage(),
  syncPreviewTarget: (target, force) => previewTranslation.syncTarget(target, force),
  autoCheckUpdates: () => updatePanel.autoCheckUpdates(),
  confirmAllowHtml: (message, okText, title) => confirmPrompt.ask(message, okText, title),
  syncSidebarBounds: () => sidebarResize.syncBounds(),
  isDirty: () => dirty,
  activateSettingsTab: (tab) => settingsNav?.activate(tab),
  onSettingsOpened: () => {
    if (settingsNav?.activeId === 'license') void licensePanel?.revalidate({ force: true });
    else licensePanel?.dismissMessage();
  },
  syncLicensePanelUI: () => licensePanel?.syncUI(),
  getTranslateSettingsController: () => translateSettingsController,
  syncUpdateUI: () => updatePanel.syncUpdateUI(),
  editor,
  autosave,
  statusBar,
});

/* ---------------- 文档与文件 ---------------- */

function cancelTimers(): void {
  renderController.cancelScheduledRender();
  if (sessionTimer !== 0) {
    clearTimeout(sessionTimer);
    sessionTimer = 0;
  }
  autosave.cancel();
  cancelHistorySnapshot();
}

async function applyTabNow(tab: TabState, resetHistory: boolean): Promise<void> {
  if (
    frontmatterCard.contains(document.activeElement) &&
    document.activeElement instanceof HTMLElement
  ) {
    document.activeElement.blur();
  }
  const switchedDocument = tab.id !== activeTabId;
  if (switchedDocument) {
    speech.stop();
    cancelHistorySnapshot();
    captureHistoryForActive('auto');
  }
  if (autosave.hasPending()) {
    const leavingId = activeTabId;
    await autosave.flush();
    if (leavingId !== tab.id && activeTabId === leavingId) snapshotActiveTab();
  }
  cancelTimers();
  sync?.cancelFollow();
  previewTranslation.resetForDocumentSwitch();
  activeTabId = tab.id;
  fileName = tab.name === '' ? '未命名.md' : tab.name;
  if (switchedDocument) aiChatBox.resetForDocumentSwitch();
  currentPath = tab.path;
  currentHandle = tab.handle;
  dirty = tab.dirty;
  persistedToFile = tab.persisted;
  workspaceController?.setActiveFile(tab.path ?? null);
  outlineView.collapsed.clear();
  outlineFilter.value = '';
  if (!resetHistory && tab.editorState !== undefined) {
    editor.setState(tab.editorState);
    // 标签非活动期间设置可能变过，重新应用 compartment
    editor.setLineNumbers(settings.lineNumbers);
    editor.setSpellcheck(settings.spellcheck);
    editor.setSnippets(settings.snippets);
    editor.setLintHints(settings.lintHints);
  } else {
    editor.setDoc(tab.contents);
  }
  renderController.clearPreviousSource();
  updateFileName();
  renderController.renderNow();
  statusBar.updateSaveState();
  captureHistoryForActive('auto');
  tabSwitchToken += 1;
  const token = tabSwitchToken;
  requestAnimationFrame(() => {
    if (token !== tabSwitchToken) return;
    editor.view.scrollDOM.scrollTop = tab.scrollTop ?? 0;
    if (document.body.dataset.view === 'preview') {
      previewPane.scrollTo({ top: tab.previewScrollTop ?? 0, behavior: 'instant' });
    }
    editor.focus();
  });
  scheduleSession();
}

/**
 * 标签切换可能先在自动保存处等待再修改全局编辑器状态。这里把真正的应用步骤串行化，
 * 保证快速连续点击时按提交顺序完成，最后一次切换不会被较早的异步操作覆盖。
 */
function applyTab(tab: TabState, resetHistory: boolean): Promise<void> {
  return tabApplyQueue(() => applyTabNow(tab, resetHistory));
}

function canSwitchTab(): boolean {
  if (!saving) return true;
  toast(t('正在保存，请稍候再切换标签页'), 'info', 1600);
  return false;
}

async function activateTabNow(id: string): Promise<void> {
  if (id === activeTabId || !canSwitchTab()) return;
  const target = tabs.find((tab) => tab.id === id);
  if (target === undefined) return;
  snapshotActiveTab();
  await applyTab(target, false);
}

function activateTab(id: string): Promise<void> {
  return tabOperationQueue(() => activateTabNow(id));
}

function cycleTab(delta: number): void {
  if (tabs.length < 2) return;
  const index = tabs.findIndex((tab) => tab.id === activeTabId);
  const next = tabs[(index + delta + tabs.length) % tabs.length];
  if (next !== undefined) void activateTab(next.id);
}

function activateTabAt(index: number): void {
  const tab = tabs[index];
  if (tab !== undefined) void activateTab(tab.id);
}

/** 在标签里显示一份文档；已打开过的路径直接切换过去 */
async function showDocumentNow(
  name: string,
  contents: string,
  path: string | null,
  handle: FileSystemFileHandle | null,
  persisted = path !== null || handle !== null,
): Promise<void> {
  if (!canSwitchTab()) return;
  const existing =
    path === null ? undefined : tabs.find((tab) => tab.path !== null && sameFsPath(tab.path, path));
  if (existing !== undefined) {
    await activateTabNow(existing.id);
    if (inDesktop() && currentPath !== null) void externalWatch?.noteSaved(currentPath);
    return;
  }

  const current = activeTab();
  const reuseCurrent =
    current !== undefined &&
    current.path === null &&
    !dirty &&
    editor.getValue() === '' &&
    current.contents === '';
  if (reuseCurrent) {
    current.name = name;
    current.path = path;
    current.handle = handle;
    current.contents = contents;
    current.dirty = false;
    current.persisted = persisted;
    current.cursor = 0;
    current.scrollTop = 0;
    current.previewScrollTop = 0;
    current.editorState = undefined;
    await applyTab(current, true);
    if (inDesktop() && currentPath !== null) void externalWatch?.noteSaved(currentPath);
    return;
  }

  const tab = createTabRecord(name, contents, path, handle, persisted);
  tabs.push(tab);
  snapshotActiveTab();
  await applyTab(tab, true);
  if (inDesktop() && currentPath !== null) void externalWatch?.noteSaved(currentPath);
}

function showDocument(
  name: string,
  contents: string,
  path: string | null,
  handle: FileSystemFileHandle | null,
  persisted = path !== null || handle !== null,
): Promise<void> {
  return tabOperationQueue(() => showDocumentNow(name, contents, path, handle, persisted));
}

async function closeTabNow(id: string): Promise<void> {
  if (!canSwitchTab()) return;
  const tab = tabs.find((candidate) => candidate.id === id);
  if (tab === undefined) return;
  const active = id === activeTabId;
  const tabDirty = active ? dirty : tab.dirty;
  const name = active ? fileName : tab.name;
  if (tabDirty) {
    const ok = await confirmPrompt.ask(
      t('“{name}”有未保存的修改，关闭后这些修改会丢失。继续吗？', { name }),
      t('关闭'),
      t('关闭标签页'),
    );
    if (!ok) return;
    if (!canSwitchTab()) return;
  }

  if (active) {
    cancelHistorySnapshot();
    captureHistoryForActive('auto');
    autosave.cancel();
  } else {
    captureHistoryForTab(tab, 'auto');
  }
  const index = tabs.indexOf(tab);
  tabs.splice(index, 1);
  if (tab.path !== null && !tabs.some((other) => other.path === tab.path)) {
    externalWatch?.forget(tab.path);
  }
  if (tabs.length === 0) {
    const fresh = createTabRecord('未命名.md', '', null, null, false);
    tabs.push(fresh);
    await applyTab(fresh, true);
    return;
  }
  if (!active) {
    renderTabs();
    scheduleSession();
    return;
  }
  const next = tabs[Math.min(index, tabs.length - 1)]!;
  await applyTab(next, false);
}

function closeTab(id: string): Promise<void> {
  return tabOperationQueue(() => closeTabNow(id));
}

async function closeTabsNow(ids: readonly string[], preferredId?: string): Promise<void> {
  if (!canSwitchTab()) return;
  const idSet = new Set(ids);
  const targets = tabs.filter((tab) => idSet.has(tab.id));
  if (targets.length === 0) return;

  const dirtyTargets = targets.filter((tab) => (tab.id === activeTabId ? dirty : tab.dirty));
  if (dirtyTargets.length > 0) {
    const first = dirtyTargets[0]!;
    const message =
      dirtyTargets.length > 1
        ? t('有 {count} 个标签页有未保存的修改，关闭后会丢失。继续吗？', {
            count: dirtyTargets.length,
          })
        : t('“{name}”有未保存的修改，关闭后这些修改会丢失。继续吗？', {
            name: first.id === activeTabId ? fileName : first.name,
          });
    const ok = await confirmPrompt.ask(message, t('关闭'), t('关闭标签页'));
    if (!ok || !canSwitchTab()) return;
  }

  const activeRemoved = idSet.has(activeTabId);
  if (activeRemoved) cancelHistorySnapshot();
  for (const tab of targets) {
    if (tab.id === activeTabId) captureHistoryForActive('auto');
    else captureHistoryForTab(tab, 'auto');
  }
  if (activeRemoved) autosave.cancel();
  const remaining = tabs.filter((tab) => !idSet.has(tab.id));
  const remainingPaths = new Set(
    remaining.map((tab) => tab.path).filter((path): path is string => path !== null),
  );
  for (const tab of targets) {
    if (tab.path !== null && !remainingPaths.has(tab.path)) externalWatch?.forget(tab.path);
  }
  if (remaining.length === 0) {
    const fresh = createTabRecord('未命名.md', '', null, null, false);
    tabs.push(fresh);
    await applyTab(fresh, true);
    return;
  }
  const activeIndex = tabs.findIndex((tab) => tab.id === activeTabId);
  tabs = remaining;
  if (!activeRemoved) {
    renderTabs();
    scheduleSession();
    return;
  }
  const preferred =
    preferredId === undefined ? undefined : tabs.find((tab) => tab.id === preferredId);
  const next = preferred ?? tabs[Math.min(Math.max(activeIndex, 0), tabs.length - 1)]!;
  await applyTab(next, false);
}

function closeTabs(ids: readonly string[], preferredId?: string): Promise<void> {
  return tabOperationQueue(() => closeTabsNow(ids, preferredId));
}

async function closeActiveTab(): Promise<void> {
  await closeTab(activeTabId);
}

function anyDirtyTab(): boolean {
  return dirty || tabs.some((tab) => tab.id !== activeTabId && tab.dirty);
}

const fileFlow = createWorkspaceFileFlow({
  requireLicense: () => requireLicense(),
  closePopovers: () => closePopovers(),
  showDocument: (name, contents, path, handle, persisted) =>
    showDocument(name, contents, path, handle, persisted),
  getCurrentPath: () => currentPath,
  getExternalWatch: () => externalWatch,
  getWorkspaceController: () => workspaceController,
  getRecentFiles: () => recentFiles,
  setRecentFiles: (files) => {
    recentFiles = files;
  },
});
const {
  newFile,
  createDocumentFromTemplate,
  loadSample,
  saveFilePicker,
  writeHandle,
  openDroppedFile,
  openFile,
  openPath,
  rememberRecent,
} = fileFlow;

/* ---------------- 文件夹工作区 ---------------- */

function jumpToLine(line: number): void {
  const value = editor.getValue();
  const lines = value.split('\n');
  const requested = Number.isFinite(line) ? Math.trunc(line) : 1;
  const target = Math.min(Math.max(requested, 1), lines.length);
  let offset = 0;
  for (let index = 0; index < target - 1; index += 1) {
    offset += (lines[index]?.length ?? 0) + 1;
  }
  editor.setCursor(offset);
  editor.scrollToOffset(offset);
  editor.focus();
}

function handleWorkspacePathRename(from: string, to: string): void {
  for (const tab of tabs) {
    if (tab.path === null || !isPathSameOrInside(tab.path, from)) continue;
    const nextPath = renamePathPrefix(tab.path, from, to);
    tab.path = nextPath;
    tab.name = nameOf(nextPath);
  }
  if (currentPath !== null && isPathSameOrInside(currentPath, from)) {
    currentPath = renamePathPrefix(currentPath, from, to);
    fileName = nameOf(currentPath);
    updateFileName();
  } else {
    syncActiveTabMeta();
    renderTabs();
  }
  scheduleSession();
  workspaceController?.setActiveFile(currentPath);
  externalWatch?.forget(from);
  if (currentPath !== null) void externalWatch?.noteSaved(currentPath);
  void renameHistoryKeys(from, to).catch(() => undefined);
  recentFiles = renameRecent(from, to);
  renderRecentList(recentList, recentFiles, inDesktop());
}

async function handleWorkspacePathDeleteNow(deletedPath: string): Promise<void> {
  const affected = tabs.filter(
    (tab) => tab.path !== null && isPathSameOrInside(tab.path, deletedPath),
  );
  externalWatch?.forget(deletedPath);
  for (const tab of affected) {
    if (tab.path !== null) externalWatch?.forget(tab.path);
  }
  recentFiles = removeRecent(deletedPath);
  renderRecentList(recentList, recentFiles, inDesktop());
  if (affected.length === 0) {
    renderTabs();
    scheduleSession();
    return;
  }
  const activeIndex = tabs.findIndex((tab) => tab.id === activeTabId);
  let retainedDirty = false;
  for (const tab of affected) {
    const isActive = tab.id === activeTabId;
    const tabDirty = isActive ? dirty : tab.dirty;
    if (tabDirty) {
      retainedDirty = true;
      tab.path = null;
      tab.handle = null;
      tab.persisted = false;
      if (isActive) {
        autosave.cancel();
        currentPath = null;
        currentHandle = null;
        persistedToFile = false;
        updateFileName();
        statusBar.updateSaveState();
      }
      continue;
    }
    const index = tabs.indexOf(tab);
    if (index >= 0) tabs.splice(index, 1);
  }
  if (retainedDirty) {
    toast(t('文件已被删除，未保存的修改保留在标签页中'), 'warning', 4200);
  }
  const activeStillExists = tabs.some((tab) => tab.id === activeTabId);
  if (activeStillExists) {
    renderTabs();
    scheduleSession();
  } else {
    const next = tabs[Math.min(activeIndex, tabs.length - 1)];
    if (next === undefined) {
      const fresh = createTabRecord('未命名.md', '', null, null, false);
      tabs.push(fresh);
      await applyTab(fresh, true);
    } else {
      await applyTab(next, false);
    }
  }
  const root = workspaceController?.root() ?? null;
  if (currentPath !== null && root !== null && isPathSameOrInside(currentPath, root)) {
    workspaceController?.setActiveFile(currentPath);
  } else {
    workspaceController?.setActiveFile(null);
  }
}

function handleWorkspacePathDelete(deletedPath: string): Promise<void> {
  return tabOperationQueue(() => handleWorkspacePathDeleteNow(deletedPath));
}

/** 批量替换后刷新已打开的标签：清洁标签重新读取，脏标签保留并提示。 */
async function handleWorkspaceFilesReplaced(paths: readonly string[]): Promise<void> {
  let hadDirty = false;
  for (const path of paths) {
    for (const tab of tabs) {
      if (
        tab.path === null ||
        !isPathSameOrInside(path, tab.path) ||
        !isPathSameOrInside(tab.path, path)
      ) {
        continue;
      }
      const activeNow = tab.id === activeTabId;
      if (activeNow ? dirty : tab.dirty) {
        hadDirty = true;
        continue;
      }
      let file: Awaited<ReturnType<typeof desktopRead>>;
      try {
        file = await desktopRead(path);
      } catch {
        continue;
      }
      const stillActive = tab.id === activeTabId;
      if (stillActive && dirty) {
        hadDirty = true;
        continue;
      }
      if (stillActive) {
        cancelTimers();
        editor.setDoc(file.contents);
        dirty = false;
        persistedToFile = true;
        renderController.clearPreviousSource();
        tab.contents = file.contents;
        tab.dirty = false;
        tab.editorState = undefined;
        updateFileName();
        renderController.renderNow();
        statusBar.updateSaveState();
      } else {
        tab.contents = file.contents;
        tab.editorState = undefined;
        tab.dirty = false;
      }
      void externalWatch?.noteSaved(path);
    }
  }
  if (hadDirty) {
    toast(t('部分已打开的文件有未保存修改，未自动刷新，请手动检查'), 'warning', 4200);
  }
  renderTabs();
  scheduleSession();
  if (inDesktop() && workspaceController?.root() != null)
    void knowledgeFlow.refreshKnowledgeIndex();
}

workspaceController = createWorkspaceController({
  panel: workspacePanel,
  title: workspaceTitle,
  status: workspaceStatus,
  tree: workspaceTree,
  refresh: workspaceRefresh,
  close: workspaceClose,
  searchInput: workspaceSearchInput,
  caseToggle: workspaceCaseToggle,
  fileFilterInput: workspaceFileFilterInput,
  regexToggle: workspaceRegexToggle,
  wholeWordToggle: workspaceWholeWordToggle,
  replaceBar: workspaceReplaceBar,
  replaceInput: workspaceReplaceInput,
  replaceAllButton: workspaceReplaceAll,
  searchStatus: workspaceSearchStatus,
  searchResults: workspaceSearchResults,
  pickFolder: () => desktopPickFolder(),
  listFiles: (root) => desktopListWorkspace(root),
  listDirs: (root) => desktopListWorkspaceDirs(root),
  createFile: async (root, path) => {
    await desktopCreateWorkspaceFile(root, path, '');
  },
  createDir: async (root, path) => {
    await desktopCreateWorkspaceDir(root, path);
  },
  renameEntry: async (root, from, to) => {
    await desktopRenameWorkspaceEntry(root, from, to);
    handleWorkspacePathRename(from, to);
  },
  deleteEntry: async (root, path) => {
    await desktopDeleteWorkspaceEntry(root, path);
    await handleWorkspacePathDelete(path);
  },
  promptText: (promptOptions) => promptDialogBox.open(promptOptions),
  confirmAction: (message, okText, title) =>
    confirmPrompt.ask(message, okText ?? t('确定'), title ?? t('确认')),
  openMenu: (x, y, entries) => contextMenu.open(x, y, entries),
  openFile: async (path) => {
    await openPath(path);
    workspaceController?.setActiveFile(path);
  },
  searchWorkspace: (root, options) => desktopSearchWorkspace(root, options),
  replaceWorkspace: async (root, options, replacement) => {
    const result = await desktopReplaceWorkspace(root, options, replacement);
    await handleWorkspaceFilesReplaced(result.files);
    return result;
  },
  openFileAtLine: async (path, line) => {
    await openPath(path);
    workspaceController?.setActiveFile(path);
    jumpToLine(line);
  },
  onFolderChange: (root) => {
    settings.workspaceFolder = root ?? '';
    persistSettings();
  },
  onChanged: () => void knowledgeFlow.refreshKnowledgeIndex(),
  notify: (message, kind) => toast(message, kind ?? 'info', kind === 'error' ? 4200 : 2400),
});

/** 打开工作区后确保大纲面板可见，并同步相关设置与菜单勾选。 */
function ensureOutlineVisible(): void {
  if (settings.outline) return;
  settings.outline = true;
  persistSettings();
  applyOutlineSetting();
  settingsUi.syncSettingsUI();
  settingsUi.syncMenuChecks();
}

async function openWorkspaceFolder(): Promise<void> {
  closePopovers();
  if (!inDesktop()) {
    toast(t('文件夹工作区仅在桌面端可用'), 'warning', 3200);
    return;
  }
  const controller = workspaceController;
  if (controller === null) return;
  const opened = await controller.openPicker();
  if (!opened) return;
  const root = controller.root();
  if (root === null) return;
  ensureOutlineVisible();
  controller.setActiveFile(activeTab()?.path ?? null);
  toast(
    t('已打开工作区：{name}', { name: nameOf(root.replace(/[\\/]+$/u, '') || root) }),
    'success',
  );
}

async function createWorkspaceFlow(): Promise<void> {
  closePopovers();
  if (!inDesktop()) {
    toast(t('文件夹工作区仅在桌面端可用'), 'warning', 3200);
    return;
  }
  const name = await promptDialogBox.open({
    title: t('新建工作区'),
    label: t('工作区名称'),
    initial: t('我的工作区'),
    confirmLabel: t('选择位置并创建'),
  });
  if (name === null) return;
  const trimmed = name.trim();
  if (trimmed === '') {
    toast(t('请输入工作区名称'), 'warning', 3200);
    return;
  }
  let created: string | null;
  try {
    created = await desktopCreateWorkspace(trimmed);
  } catch (error) {
    toast(t('新建工作区失败：{error}', { error: errorMessage(error) }), 'error', 4200);
    return;
  }
  if (created === null) return;
  const controller = workspaceController;
  if (controller === null) return;
  const opened = await controller.openFolder(created);
  if (!opened) {
    toast(t('打开工作区失败'), 'error', 4200);
    return;
  }
  ensureOutlineVisible();
  controller.setActiveFile(activeTab()?.path ?? null);
  toast(
    t('已创建工作区：{name}', {
      name: nameOf(created.replace(/[\\/]+$/u, '') || created),
    }),
    'success',
  );
}

function markSaved(savedContents: string, silent: boolean): void {
  dirty = editor.getValue() !== savedContents;
  if (!dirty) autosave.cancel();
  persistedToFile = true;
  syncActiveTabMeta();
  statusBar.updateSaveState();
  renderTabs();
  scheduleSession();
  if (inDesktop() && currentPath !== null) void externalWatch?.noteSaved(currentPath);
  if (inDesktop() && workspaceController?.root() != null && currentPath !== null) {
    knowledgeFlow.scheduleKnowledgeRefresh();
  }
  if (!silent) captureHistoryForActive('save');
  if (!silent) toast(t('已保存'), 'success');
}

async function saveAsInternal(contents: string, silent: boolean): Promise<boolean> {
  if (inDesktop()) {
    const target = await desktopSave(null, contents, fileName);
    if (target === null) return false;
    currentPath = target;
    currentHandle = null;
    fileName = nameOf(target);
    updateFileName();
    markSaved(contents, silent);
    rememberRecent(target, fileName);
    return true;
  }

  const picker = saveFilePicker();
  if (picker !== null) {
    const handle = await picker({
      suggestedName: fileName,
      types: [
        {
          description: 'Markdown',
          accept: { 'text/markdown': ['.md', '.markdown', '.mdx'], 'text/plain': ['.txt'] },
        },
      ],
    });
    await writeHandle(handle, contents);
    currentHandle = handle;
    currentPath = null;
    fileName = handle.name;
    updateFileName();
    markSaved(contents, silent);
    return true;
  }

  downloadFile(fileName, contents, 'text/markdown');
  markSaved(contents, silent);
  if (!silent) toast(t('已下载 Markdown 文件'), 'success');
  return true;
}

async function saveFile(silent = false): Promise<boolean> {
  if (isLicenseLocked()) {
    autosave.cancel();
    if (!silent) showLicenseRequired();
    return false;
  }
  if (saving) return false;
  const contents = editor.getValue();

  if (!inDesktop() && currentHandle === null && saveFilePicker() === null) {
    downloadFile(fileName, contents, 'text/markdown');
    markSaved(contents, silent);
    if (!silent) toast(t('已下载 Markdown 文件'), 'success');
    return true;
  }

  saving = true;
  statusBar.updateSaveState();
  try {
    if (inDesktop()) {
      const target = await desktopSave(currentPath, contents, fileName);
      if (target === null) return false;
      currentPath = target;
      currentHandle = null;
      fileName = nameOf(target);
      updateFileName();
      markSaved(contents, silent);
      rememberRecent(target, fileName);
      return true;
    }
    if (currentHandle !== null) {
      await writeHandle(currentHandle, contents);
      markSaved(contents, silent);
      return true;
    }
    return await saveAsInternal(contents, silent);
  } catch (error) {
    toast(t('保存失败：{error}', { error: errorMessage(error) }), 'error', 4200);
    return false;
  } finally {
    saving = false;
    statusBar.updateSaveState();
  }
}

async function saveAs(): Promise<boolean> {
  if (!requireLicense()) return false;
  if (saving) return false;
  saving = true;
  statusBar.updateSaveState();
  const contents = editor.getValue();
  try {
    return await saveAsInternal(contents, false);
  } catch (error) {
    if (!isAbort(error))
      toast(t('保存失败：{error}', { error: errorMessage(error) }), 'error', 4200);
    return false;
  } finally {
    saving = false;
    statusBar.updateSaveState();
  }
}

const exportFlows = createExportFlows({
  getSettings: () => settings,
  getTheme: () => theme,
  getFileName: () => fileName,
  getWorkspaceController: () => workspaceController,
  getKnowledgeIndex: () => knowledgeFlow.getIndex(),
  getKnowledgeRoot: () => knowledgeFlow.getRoot(),
  refreshKnowledgeIndex: () => knowledgeFlow.refreshKnowledgeIndex(),
  requireLicense: () => requireLicense(),
  ensureTranslationConfigured: () => translateFlow.ensureTranslationConfigured(),
  getPreviewOptions: () => previewOptions(),
  renderMarkdownFragment: (markdown) => translateFlow.renderMarkdownFragment(markdown),
  renderMarkdownSafeFragment: (markdown) => translateFlow.renderMarkdownSafeFragment(markdown),
  getCurrentTranslation: () => previewTranslation.currentTranslation(),
  imageTools,
  openBatchExportDialog: () => batchExportDialogBox.open(),
  openStaticSiteDialog: (folderName) => staticSiteDialogBox.open(folderName),
  lanShareOpen: () => lanShareDialogBox.open(),
  lanShareSetGenerating: () => lanShareDialogBox.setGenerating(),
  lanShareSetInfo: (info) => lanShareDialogBox.setInfo(info),
  lanShareSetError: (message) => lanShareDialogBox.setError(message),
});

/* ---------------- 事件绑定 ---------------- */

hydrateIcons();
// 控制器内部记住上次所在分类，关闭后再次打开设置时保持。
settingsNav = createSettingsNav({
  tabs: [...settingsDialog.querySelectorAll<HTMLButtonElement>('[data-settings-tab]')],
  panels: [...settingsDialog.querySelectorAll<HTMLElement>('[data-settings-panel]')],
  onActivate: (id) => {
    if (id === 'license') void licensePanel?.revalidate({ force: true });
    else licensePanel?.dismissMessage();
  },
});
initLanguagePickers();
initModelPicker();
document.body.dataset.desktop = String(inDesktop());
printPreview.applyOrientation();
settingsUi.applyAllSettings();
renderRecentList(recentList, recentFiles, inDesktop());
updateFileName();
translateStaticDom();
licensePanel?.applyState(currentLicenseState());
updatePanel.syncUpdateUI();
if (initialTab.cursor !== undefined) editor.setCursor(initialTab.cursor);
renderController.renderNow();
captureHistoryForActive('auto');
settingsUi.syncMenuChecks();
statusBar.updateSaveState();

void licensePanel?.revalidate();
window.addEventListener('focus', () => void licensePanel?.revalidate());
window.addEventListener('online', () => void licensePanel?.revalidate());
window.setTimeout(() => void updatePanel.autoCheckUpdates(), 1200);
window.addEventListener('focus', () => void updatePanel.autoCheckUpdates());
window.addEventListener('online', () => void updatePanel.autoCheckUpdates());
window.setInterval(() => {
  if (!document.hidden) void licensePanel?.revalidate();
}, LICENSE_RECHECK_INTERVAL_MS);
requestAnimationFrame(() => {
  editor.view.scrollDOM.scrollTop = initialTab.scrollTop ?? 0;
  if (document.body.dataset.view === 'preview') {
    previewPane.scrollTo({ top: initialTab.previewScrollTop ?? 0, behavior: 'instant' });
  }
});

if (restoredSession) {
  toast(t('已恢复上次会话（{count} 个标签页）', { count: tabs.length }), 'info', 2600);
}

bindMainEvents({
  editor,
  settingsUi,
  contextEntries,
  outlineView,
  contextMenu,
  windowControls,
  getCommandPalette: () => commandPalette,
  getMenuController: () => menuController,
  presentation,
  tableEditor,
  sidebarResize,
  imageTools,
  getSettings: () => settings,
  replaceSettings: (next) => {
    settings = next;
  },
  persistSettings: () => persistSettings(),
  getSync: () => sync,
  getOutlineResult: () => renderController.getOutlineResult(),
  getTabs: () => tabs,
  getRecentFiles: () => recentFiles,
  setRecentFiles: (files) => {
    recentFiles = files;
  },
  renderRecentList: () => renderRecentList(recentList, recentFiles, inDesktop()),
  getNoticeActionHandler: () => noticeActionHandler,
  setNoticeActionHandler: (handler) => {
    noticeActionHandler = handler;
  },
  getAllowUnload: () => allowUnload,
  getTranslateSettingsController: () => translateSettingsController,
  getCurrentTargetLanguage: () => translateFlow.currentTargetLanguage(),
  syncPreviewTarget: (target, force) => previewTranslation.syncTarget(target, force),
  clearPreviousSource: () => renderController.clearPreviousSource(),
  renderNow: (forceFull) => renderController.renderNow(forceFull),
  syncSystemTone: () => syncSystemTone(),
  setView: (mode) => setView(mode),
  toggleOutlineDrawer: () => toggleOutlineDrawer(),
  closeOutlineDrawer: () => closeOutlineDrawer(),
  closePopovers: () => closePopovers(),
  closeHeading: () => closeHeading(),
  closeRecent: () => closeRecent(),
  toggleTone: () => toggleTone(),
  toggleFocusMode: () => toggleFocusMode(),
  applyFocusMode: () => applyFocusMode(),
  requireLicense: () => requireLicense(),
  isLicenseLocked: () => isLicenseLocked(),
  showLicenseRequired: () => showLicenseRequired(),
  runHeading: (depth) => runHeading(depth),
  closeTab: (id) => closeTab(id),
  closeActiveTab: () => closeActiveTab(),
  newFile: () => newFile(),
  activateTab: (id) => activateTab(id),
  cycleTab: (delta) => cycleTab(delta),
  activateTabAt: (index) => activateTabAt(index),
  openPath: (path) => openPath(path),
  saveFile: () => saveFile(),
  saveAs: () => saveAs(),
  loadSample: () => loadSample(),
  openFile: () => openFile(),
  openDroppedFile: (file) => openDroppedFile(file),
  stopSpeech: () => speech.stop(),
  cancelHistorySnapshot: () => cancelHistorySnapshot(),
  captureHistoryForExit: () => captureHistoryForExit(),
  sessionSnapshot: () => sessionSnapshot(),
  sessionHandles: () => sessionHandles(),
  anyDirtyTab: () => anyDirtyTab(),
  narrowLayout: () => narrowLayout(),
  syncOutlineToggle: () => syncOutlineToggle(),
  startPresentation: () => startPresentation(),
  openPrintPreview: () => openPrintPreview(),
  requestQuit: () => requestQuit(),
  exportDocument: () => exportFlows.exportDocument(),
  bindUpdateEvents: () => updatePanel.bindEvents(),
  onSettingsClosed: () => licensePanel?.dismissMessage(),
});

const menuRoutes = createMenuRoutes({
  newFile: () => void newFile(),
  openFile: () => void openFile(),
  openWorkspaceFolder: () => void openWorkspaceFolder(),
  createWorkspaceFlow: () => void createWorkspaceFlow(),
  newFromTemplateFlow: () => newFromTemplateFlow(),
  closeActiveTab: () => void closeActiveTab(),
  saveFile: () => void saveFile(),
  saveAs: () => void saveAs(),
  openHistoryDialog: () => void openHistoryDialog(),
  exportDocument: () => void exportFlows.exportDocument(),
  exportThemedDocument: () => exportThemedDocument(),
  exportWord: () => void exportFlows.exportWord(),
  exportEpub: () => void exportFlows.exportEpub(),
  batchExportWorkspace: () => exportFlows.batchExportWorkspace(),
  exportStaticSiteFlow: () => void exportFlows.exportStaticSiteFlow(),
  startLanShareFlow: () => void exportFlows.startLanShareFlow(),
  exportBilingual: () => void exportFlows.exportBilingual(),
  openPrintPreview: () => openPrintPreview(),
  requestQuit: () => void requestQuit(),
  cutSelection: () => void cutSelection(),
  copySelection: () => void clipboardActions.copy(),
  pasteClipboard: () => void pasteClipboard(),
  openSearch: () => editor.openSearch(),
  openTranslateDialog: () => translateFlow.openTranslateDialog(),
  openBatchTranslateDialog: () => translateFlow.openBatchTranslateDialog(),
  openCsvDialog: () => openCsvDialog(),
  openLintDialog: () => lintDialogBox.open(),
  toggleSpeech: () => toggleSpeech(),
  runEditorCommand: (command) => runEditorCommand(command),
  selectAll: () => editor.command('selectAll'),
  openLinkDialog: () => openLinkDialog(),
  runHeading: (depth) => runHeading(depth),
  toggleOutlineDrawer: () => toggleOutlineDrawer(),
  toggleSyncScrollSetting: () => toggleSyncScrollSetting(),
  toggleFocusMode: () => toggleFocusMode(),
  toggleGfmSetting: () => toggleGfmSetting(),
  toggleAllowHtml: () => void settingsUi.setAllowHtml(!settings.allowHtml),
  toggleMath: () => {
    settings.math = !settings.math;
    persistSettings();
    settingsUi.syncSettingsUI();
    settingsUi.syncMenuChecks();
    renderController.renderNow();
  },
  toggleMermaid: () => {
    settings.mermaid = !settings.mermaid;
    persistSettings();
    settingsUi.syncSettingsUI();
    settingsUi.syncMenuChecks();
    renderController.renderNow();
  },
  toggleTone: () => toggleTone(),
  toggleFullscreen: () => void windowControls.toggleFullscreen(),
  startPresentation: () => startPresentation(),
  openSettings: (tab) => settingsUi.openSettings(tab),
  openShortcutsDialog: () => {
    if (!shortcutsDialog.open) shortcutsDialog.showModal();
  },
  openCommandPalette: () => commandPalette.open(),
  setView: (mode) => setView(mode),
  runPromptTemplateFlow: () => aiFlow.runPromptTemplateFlow(),
  openAiChat: () => openAiChat(),
  openKnowledgeGraph: () => void knowledgeFlow.openKnowledgeGraph(),
});

const paletteCommands = createPaletteCommands({
  routeMenu: (id) => menuRoutes.routeMenu(id),
  openWorkspaceFolder: () => void openWorkspaceFolder(),
  closeWorkspace: () => {
    if (workspaceController?.root() == null) return;
    workspaceController.close();
  },
  openHistoryDialog: () => void openHistoryDialog(),
  openTranslateDialog: () => translateFlow.openTranslateDialog(),
  openBatchTranslateDialog: () => translateFlow.openBatchTranslateDialog(),
  toggleSpeech: () => toggleSpeech(),
  togglePauseSpeech: () => speech.togglePause(),
  runAiWriting: (action) => aiFlow.runAiWriting(action),
  openAiChat: () => openAiChat(),
  runPromptTemplateFlow: () => aiFlow.runPromptTemplateFlow(),
  openKnowledgeGraph: () => void knowledgeFlow.openKnowledgeGraph(),
  toggleFocusMode: () => toggleFocusMode(),
  toggleTone: () => toggleTone(),
  startPresentation: () => startPresentation(),
  openTableEditor: () => openTableEditor(),
  checkUpdates: () => {
    settingsUi.openSettings('update');
    void updatePanel.runUpdateCheck(true);
  },
});

const commandPalette = createCommandPalette({
  dialog: commandDialog,
  input: commandInput,
  list: commandList,
  getCommands: paletteCommands,
  onBeforeOpen: () => {
    closePopovers();
    menuController.close();
  },
  onAfterClose: () => editor.focus(),
});

/* ---------------- 菜单与窗口按钮事件 ---------------- */

const menuController = createMenuController({
  menubar,
  groups: menuGroups,
  triggers: menuTriggers,
  rows: menuRows,
  route: (id) => menuRoutes.routeMenu(id),
  onViewGroupOpen: () => void windowControls.refreshFullscreen(),
});

if (inDesktop()) {
  windowControls.bindDesktop();
  void syncSystemTone();
  externalWatch = createExternalFileWatch({
    getActiveFile: () => (currentPath === null ? null : { path: currentPath, dirty }),
    readStamp: (path) => desktopFileStamp(path),
    readContents: async (path) => (await desktopRead(path)).contents,
    onReload: (path, contents) => {
      const tab = activeTab();
      if (tab === undefined || tab.path === null || !sameFsPath(tab.path, path)) return;
      cancelTimers();
      editor.setDoc(contents);
      dirty = false;
      persistedToFile = true;
      renderController.clearPreviousSource();
      tab.contents = contents;
      tab.dirty = false;
      tab.editorState = undefined;
      updateFileName();
      renderController.renderNow();
      statusBar.updateSaveState();
      renderTabs();
      scheduleSession();
    },
    notify: (message, kind) => toast(message, kind ?? 'info', kind === 'warning' ? 4200 : 2600),
    isPaused: () => document.hidden,
  });
  externalWatch.start();
  window.addEventListener('focus', () => void workspaceController?.refreshIfChanged());
  window.setInterval(() => {
    if (!document.hidden) void workspaceController?.refreshIfChanged();
  }, 5000);
  desktopOnFileDrop((paths) => {
    const markdown = paths.find((path) => /\.(md|markdown|mdx|txt)$/iu.test(path));
    if (markdown !== undefined) {
      void openPath(markdown);
      return;
    }
    const image = paths.find((path) => /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/iu.test(path));
    if (image !== undefined) {
      if (!requireLicense()) return;
      void imageTools.insertImageFromPath(image);
      return;
    }
    toast(t('只支持拖入 Markdown 文档或图片'), 'warning', 3200);
  });
  // 单实例插件把第二次启动的路径发过来；首次启动则从命令行参数读取
  desktopListen('open-file', (payload) => {
    if (typeof payload === 'string' && payload !== '') void openPath(payload);
  });
  // 托盘菜单「退出」：Rust 已先显示窗口，这里走既有退出确认与 quit_app
  desktopListen('tray-quit', () => void requestQuit());
  desktopListen('update-progress', (payload) => updatePanel.handleProgress(payload));
  void desktopInitialFile().then((path) => {
    if (path !== null) void openPath(path);
  });
}

viewLayout.bindThemeEvents();

statusBar.updateCursor(editor.getCursor());

if (inDesktop() && settings.workspaceFolder !== '' && workspaceController !== null) {
  const storedFolder = settings.workspaceFolder;
  const controller = workspaceController;
  void controller.openFolder(storedFolder).then((opened) => {
    if (!opened) {
      // 启动恢复失败不打扰用户：静默忘掉这个工作区
      if (settings.workspaceFolder === storedFolder) {
        settings.workspaceFolder = '';
        persistSettings();
      }
      return;
    }
    controller.setActiveFile(activeTab()?.path ?? null);
  });
}

// 启动冒烟：前端初始化流程已跑完，通知桌面壳（非冒烟启动时为空操作）
if (inDesktop()) desktopSignalReady();
