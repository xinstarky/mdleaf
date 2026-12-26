import { clearAllAiChatSessions } from './ai/ai-chat-history.js';
import { createAiFlow } from './ai/ai-flow.js';
import {
  desktopApiKeyStatus,
  desktopClearApiKey,
  desktopCreateWorkspace,
  desktopCreateWorkspaceDir,
  desktopCreateWorkspaceFile,
  desktopDeleteWorkspaceEntry,
  desktopDiscardWorkspaceReplace,
  desktopFileStamp,
  desktopImportApiKeyCiphertext,
  desktopInitialFile,
  desktopListen,
  desktopListPrinters,
  desktopListWorkspaceReplaceRecoveries,
  desktopOnFileDrop,
  desktopPickFolder,
  desktopPickPdfPath,
  desktopPreviewWorkspaceReplace,
  desktopPrintToPdf,
  desktopPrintToPrinter,
  desktopRead,
  desktopRecoverWorkspaceReplace,
  desktopRenameWorkspaceEntry,
  desktopReplaceWorkspace,
  desktopScanWorkspaceTree,
  desktopSearchWorkspace,
  desktopSignalReady,
  desktopSmokeFileOpened,
  desktopSmokePrintFinished,
  desktopSmokePrintTarget,
  desktopStoreApiKey,
  inDesktop,
} from './app/bridge.js';
import { createClipboardActions } from './app/clipboard.js';
import { createContextEntries } from './app/context-entries.js';
import { createEditorDialogs } from './app/editor-dialogs.js';
import { bindMainEvents } from './app/event-bindings.js';
import { createExportDialogs } from './app/export-dialogs.js';
import { createMenuRoutes } from './app/menu-routes.js';
import { createPaletteCommands } from './app/palette-commands.js';
import { loadRecent, type RecentFile, sampleDocument } from './app/state.js';
import { createTranslateAiDialogs } from './app/translate-ai-dialogs.js';
import { createViewLayout } from './app/view-layout.js';
import { createWindowLifecycle } from './app/window-lifecycle.js';
import { listDocTemplates } from './editor/doc-templates.js';
import { createEditor, type EditorCommand, type EditorHandle } from './editor/editor.js';
import { createFrontmatterForm } from './editor/frontmatter-form.js';
import { minimalEdit } from './editor/frontmatter-model.js';
import { createImageTools } from './editor/image-tools.js';
import { offsetForLine } from './editor/line-offset.js';
import { createLinkDialog } from './editor/link-dialog.js';
import { createOutlineView } from './editor/outline-view.js';
import { createPresentation } from './editor/presentation.js';
import { decoratePresentationSlide, type PreviewOptions } from './editor/preview.js';
import { createPrintJob, type PrintJob } from './editor/print-job.js';
import { createPrintPreview } from './editor/print-preview.js';
import { createRenderController, describeRenderError } from './editor/render-controller.js';
import { createSpeechController, markdownToSpeech, type SpeechState } from './editor/speech.js';
import { createStatusBar } from './editor/status-bar.js';
import { createTableEditor } from './editor/table-dialog.js';
import { createExportFlows } from './export/export-flows.js';
import { createKnowledgePanel } from './knowledge/knowledge-panel.js';
import { SECRET_SETTINGS_KEY } from './settings/desktop-secrets.js';
import { formatLocalDataBytes, getLocalDataUsage } from './settings/local-data.js';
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
  clearLocalDataButton,
  commandDialog,
  commandInput,
  commandList,
  confirmCancel,
  confirmDialog,
  confirmMessage,
  confirmOk,
  confirmTitle,
  cursorPos,
  dirtyDot,
  divider,
  editorHost,
  emptyEditor,
  emptyPreview,
  eolEl,
  fileNameEl,
  frontmatterCard,
  frontmatterEl,
  gfmBadge,
  imageInput,
  knowledgeBody,
  knowledgeCard,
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
  localDataUsage,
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
  previewPane,
  printCancel,
  printConfirm,
  printDialog,
  printDocumentEl,
  printJobBackgrounds,
  printJobCancel,
  printJobClose,
  printJobCollation,
  printJobColor,
  printJobCopies,
  printJobDialog,
  printJobDocument,
  printJobDuplex,
  printJobEmpty,
  printJobError,
  printJobForm,
  printJobHeaderFooter,
  printJobMargins,
  printJobModeButtons,
  printJobOrientationButtons,
  printJobPageRanges,
  printJobPagesPerSide,
  printJobPanels,
  printJobPaper,
  printJobPaperSize,
  printJobPrinter,
  printJobRefresh,
  printJobScale,
  printJobSubmit,
  printJobSubmitLabel,
  printMeta,
  printOrientationButtons,
  printSheet,
  printTitle,
  recentList,
  saveStateEl,
  settingsDialog,
  shortcutsDialog,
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
import { baseName, sameFsPath } from './shared/paths.js';
import { readLocal, removeLocal } from './shared/storage.js';
import { createTranslateFlow } from './translation/translate-flow.js';
import { translationEndpointOrigin } from './translation/translation.js';
import { clearTranslationCache } from './translation/translation-cache.js';
import { createCommandPalette } from './ui/command-palette.js';
import { createConfirmDialog } from './ui/confirm-dialog.js';
import { createContextMenu } from './ui/context-menu.js';
import { createMenuController } from './ui/menu-controller.js';
import { createNotice } from './ui/notice.js';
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
import { clearAllHistorySnapshots } from './workspace/history.js';
import { createHistoryScheduler } from './workspace/history-scheduler.js';
import { createKnowledgeFlow } from './workspace/knowledge-flow.js';
import { renderRecentList } from './workspace/recent-view.js';
import { promptWorkspaceReplaceRecoveries } from './workspace/replace-recovery.js';
import { createSaveFlow } from './workspace/save-flow.js';
import { createSessionScheduler } from './workspace/session-scheduler.js';
import { createSync, REFERENCE_FRACTION, type SyncHandle } from './workspace/sync.js';
import {
  syncActiveTabMeta as applyActiveTabMeta,
  buildWorkspaceSession,
  collectSessionHandles,
  findActiveTab,
  type TabState,
} from './workspace/tab-session.js';
import { createTabsView } from './workspace/tab-view.js';
import { createWorkspaceController, type WorkspaceController } from './workspace/workspace.js';
import { createWorkspaceSync } from './workspace/workspace-sync.js';

/* ---------------- 状态 ---------------- */

let desktopStoredApiKeyOrigin = '';
let apiKeyStoreSequence = 0;
let apiKeyStoreTimer: number | null = null;

function hasStoredApiKeyForCurrentEndpoint(): boolean {
  const origin = translationEndpointOrigin(settings.translateBaseUrl);
  return (
    inDesktop() &&
    origin !== '' &&
    desktopStoredApiKeyOrigin !== '' &&
    origin === desktopStoredApiKeyOrigin
  );
}

/** 把旧版明文或 DPAPI-localStorage 中的 Key 迁到 Rust 密钥库。 */
async function hydrateDesktopSecrets(): Promise<void> {
  if (!inDesktop()) return;
  const baseUrl = settings.translateBaseUrl.trim();
  const legacyPlaintext = settings.translateApiKey;
  let runtimeKey = '';
  try {
    if (legacyPlaintext !== '' && baseUrl !== '') {
      await desktopStoreApiKey(baseUrl, legacyPlaintext);
      desktopStoredApiKeyOrigin = translationEndpointOrigin(baseUrl);
    } else {
      const legacyCiphertext = readLocal(SECRET_SETTINGS_KEY);
      if (legacyCiphertext !== null && legacyCiphertext !== '' && baseUrl !== '') {
        await desktopImportApiKeyCiphertext(baseUrl, legacyCiphertext);
        desktopStoredApiKeyOrigin = translationEndpointOrigin(baseUrl);
      } else if (baseUrl !== '' && (await desktopApiKeyStatus(baseUrl))) {
        desktopStoredApiKeyOrigin = translationEndpointOrigin(baseUrl);
      }
    }
    removeLocal(SECRET_SETTINGS_KEY);
  } catch {
    desktopStoredApiKeyOrigin = '';
    removeLocal(SECRET_SETTINGS_KEY);
    if (legacyPlaintext !== '') {
      runtimeKey = legacyPlaintext;
      toast(
        t('无法使用系统加密保存 API Key；本次运行仍可使用，退出后需要重新输入'),
        'warning',
        5200,
      );
    }
  }
  settings.translateApiKey = runtimeKey;
  saveSettings({ ...settings, translateApiKey: '' });
}

function persistSettings(): void {
  saveSettings(inDesktop() ? { ...settings, translateApiKey: '' } : settings);
}

function setTranslateApiKey(value: string): void {
  if (!inDesktop()) {
    settings.translateApiKey = value;
    persistSettings();
    return;
  }
  settings.translateApiKey = value;
  const sequence = ++apiKeyStoreSequence;
  if (apiKeyStoreTimer !== null) {
    window.clearTimeout(apiKeyStoreTimer);
    apiKeyStoreTimer = null;
  }
  if (value.trim() === '') {
    desktopStoredApiKeyOrigin = '';
    settings.translateApiKey = '';
    persistSettings();
    void desktopClearApiKey().catch(() => undefined);
    return;
  }
  const baseUrl = settings.translateBaseUrl.trim();
  const origin = translationEndpointOrigin(baseUrl);
  if (baseUrl === '' || origin === '') return;
  apiKeyStoreTimer = window.setTimeout(() => {
    apiKeyStoreTimer = null;
    void desktopStoreApiKey(baseUrl, value)
      .then(() => {
        if (sequence !== apiKeyStoreSequence || settings.translateApiKey !== value) return;
        desktopStoredApiKeyOrigin = origin;
        settings.translateApiKey = '';
        persistSettings();
        const input = document.getElementById('translate-api-key');
        if (input instanceof HTMLInputElement) input.value = '';
        settingsUi.syncSettingsUI();
      })
      .catch((error: unknown) => {
        if (sequence !== apiKeyStoreSequence) return;
        toast(t('无法保存 API Key：{error}', { error: errorMessage(error) }), 'error', 4200);
      });
  }, 350);
}

let settings: Settings = loadSettings();
await hydrateDesktopSecrets();
setUiLanguage(resolveUiLanguage(settings.language));
let theme: ThemeTone = applyTheme(settings.theme);
applyAppearance(settings);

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
    // 滚动内容时按参考线处的源码位置高亮大纲；大纲跳转等程序化滚动由上方标记忽略
    outlineView.updateActive(editor.getVisibleOffset(REFERENCE_FRACTION));
    if (settings.syncScroll) sync?.followScroll();
  },
  onSave: () => void saveFile(),
  onSaveAs: () => void saveAs(),
  onLink: () => openLinkDialog(),
  onNewTab: () => void newFile(),
  onCloseTab: () => void closeActiveTab(),
  onToggleFocus: toggleFocusMode,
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
  await clipboardActions.cut();
}

async function pasteClipboard(): Promise<void> {
  await clipboardActions.paste();
}

function runEditorCommand(name: EditorCommand): void {
  editor.command(name);
}

function runHeading(depth: number): void {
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
const imageTools = imageToolsRaw;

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

let printJob: PrintJob | null = null;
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
  ...(inDesktop()
    ? {
        onConfirm: () => {
          void printJob?.open();
        },
      }
    : {}),
  onBeforeOpen: closePopovers,
});
printJob = inDesktop()
  ? createPrintJob({
      dialog: printJobDialog,
      form: printJobForm,
      documentLabel: printJobDocument,
      paperLabel: printJobPaper,
      closeButton: printJobClose,
      cancelButton: printJobCancel,
      submitButton: printJobSubmit,
      submitLabel: printJobSubmitLabel,
      modeButtons: printJobModeButtons,
      orientationButtons: printJobOrientationButtons,
      panels: printJobPanels,
      printerSelect: printJobPrinter,
      refreshButton: printJobRefresh,
      copiesInput: printJobCopies,
      collationSelect: printJobCollation,
      duplexSelect: printJobDuplex,
      paperSelect: printJobPaperSize,
      marginSelect: printJobMargins,
      scaleSelect: printJobScale,
      pagesPerSideSelect: printJobPagesPerSide,
      colorSelect: printJobColor,
      pageRangesInput: printJobPageRanges,
      backgroundsInput: printJobBackgrounds,
      headerFooterInput: printJobHeaderFooter,
      emptyHint: printJobEmpty,
      errorMessageEl: printJobError,
      getFileName: () => fileName,
      getSettings: () => printPreview.getSettings(),
      updateSettings: (patch) => printPreview.updateSettings(patch),
      listPrinters: desktopListPrinters,
      beforeJob: () => printPreview.preparePrintDocument(),
      printToPrinter: (printerName, copies, settings) =>
        desktopPrintToPrinter(printerName, copies, settings, fileName),
      pickPdfPath: desktopPickPdfPath,
      printToPdf: (pdfPath, settings) => desktopPrintToPdf(pdfPath, settings, fileName),
      onDone: () => printPreview.close(),
    })
  : null;

const confirmPrompt = createConfirmDialog({
  dialog: confirmDialog,
  title: confirmTitle,
  message: confirmMessage,
  okButton: confirmOk,
  cancelButton: confirmCancel,
});

async function refreshLocalDataUsage(): Promise<void> {
  localDataUsage.textContent = t('正在统计本地数据占用…');
  try {
    const usage = await getLocalDataUsage();
    const summary = t(
      '本地数据占用约 {size}：历史 {history}，AI 对话 {chats}，翻译缓存 {cache}，草稿与会话 {workspace}。',
      {
        size: formatLocalDataBytes(usage.totalBytes),
        history: formatLocalDataBytes(usage.history.bytes),
        chats: formatLocalDataBytes(usage.aiChats.bytes),
        cache: formatLocalDataBytes(usage.translationCache.bytes),
        workspace: formatLocalDataBytes(usage.workspace.draftBytes + usage.workspace.sessionBytes),
      },
    );
    const limits = t(
      '自动保留上限：历史 {historyEntries} 条 / {historyBytes}，AI 对话 {aiSessions} 个 / {aiBytes}；超限时优先淘汰最旧记录。',
      {
        historyEntries: usage.limits.historyEntries,
        historyBytes: formatLocalDataBytes(usage.limits.historyBytes),
        aiSessions: usage.limits.aiSessions,
        aiBytes: formatLocalDataBytes(usage.limits.aiBytes),
      },
    );
    const unbound =
      usage.unboundRecords > 0
        ? ` ${t('其中 {count} 条记录属于无路径或已失效标签页。', {
            count: usage.unboundRecords,
          })}`
        : '';
    localDataUsage.textContent = `${summary} ${limits}${unbound}`;
  } catch (error) {
    localDataUsage.textContent = t('无法统计本地数据占用：{error}', {
      error: errorMessage(error),
    });
  }
}

settingsDialog.addEventListener('toggle', () => {
  if (settingsDialog.open) void refreshLocalDataUsage();
});

clearLocalDataButton.addEventListener('click', () => {
  void (async () => {
    try {
      const confirmed = await confirmPrompt.ask(
        t(
          '确定清除已保存的本机历史版本、历史 AI 对话和翻译缓存吗？此操作不可恢复，但不会删除文档、设置、草稿或 API Key。',
        ),
        t('清除'),
        t('清除本机记录'),
      );
      if (!confirmed) return;
      clearLocalDataButton.disabled = true;
      clearLocalDataButton.textContent = t('清除中…');
      const results = await Promise.allSettled([
        clearAllHistorySnapshots(),
        clearAllAiChatSessions(),
      ]);
      clearTranslationCache();
      const failed = results.find(
        (result): result is PromiseRejectedResult => result.status === 'rejected',
      );
      if (failed !== undefined) throw failed.reason;
      await refreshLocalDataUsage();
      toast(t('已清除本机历史版本、历史 AI 对话和翻译缓存'), 'success', 3600);
    } catch (error) {
      toast(t('清除本机记录失败：{error}', { error: errorMessage(error) }), 'error', 4200);
    } finally {
      clearLocalDataButton.disabled = false;
      clearLocalDataButton.textContent = t('清除本机记录');
    }
  })();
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
  hasStoredApiKey: () => hasStoredApiKeyForCurrentEndpoint(),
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
  closePopovers();
  const templates = listDocTemplates(settings.docTemplates);
  docTemplateDialogBox.open(templates);
}

const translateAiDialogs = createTranslateAiDialogs({
  editor,
  getSettings: () => settings,
  hasStoredApiKey: () => hasStoredApiKeyForCurrentEndpoint(),
  setTranslateApiKey: (value) => setTranslateApiKey(value),
  persistSettings: () => persistSettings(),
  syncSettingsUi: () => settingsUi.syncSettingsUI(),
  getTranslateFlow: () => translateFlow,
  getAiFlow: () => aiFlow,
  getFileName: () => fileName,
  getDocumentKey: () => activeHistoryKey(),
  getPreviewOptions: () => previewOptions(),
  confirmAsk: (message, okText, title) => confirmPrompt.ask(message, okText, title),
  showDocument: (name, contents, path, handle, persisted) =>
    showDocument(name, contents, path, handle, persisted),
  exportBilingual: () => void exportFlows.exportBilingual(),
});
const {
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
} = translateAiDialogs;

const exportDialogs = createExportDialogs({ getExportFlows: () => exportFlows });
const { batchExportDialogBox, staticSiteDialogBox, lanShareDialogBox, exportThemedDocument } =
  exportDialogs;

const editorDialogs = createEditorDialogs({
  editor,
  getTranslateFlow: () => translateFlow,
  createDocumentFromTemplate: (template, content, title) =>
    createDocumentFromTemplate(template, content, title),
  captureHistoryForActive: (kind) => captureHistoryForActive(kind),
  getActiveHistoryKey: () => activeHistoryKey(),
  getFileName: () => fileName,
  confirmAsk: (message, okText, title) => confirmPrompt.ask(message, okText, title),
  openPath: (path) => openPath(path),
});
const {
  imageRenameDialogBox,
  promptDialogBox,
  docTemplateDialogBox,
  csvDialogBox,
  lintDialogBox,
  knowledgeGraphDialogBox,
  openHistoryDialog,
} = editorDialogs;

function openLinkDialog(): void {
  linkDialogBox.open();
}

function openCsvDialog(): void {
  csvDialogBox.open();
}

function openTableEditor(): void {
  tableEditor.open();
}

function openPrintPreview(): void {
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
});

function activeTab(): TabState | undefined {
  return findActiveTab(tabs, activeTabId);
}

/* ---------------- 本地历史版本 ---------------- */

const historyScheduler = createHistoryScheduler({
  delayMs: HISTORY_SNAPSHOT_DELAY_MS,
  getActiveTab: () => activeTab(),
  getFallbackTab: () => ({ path: currentPath, id: activeTabId }),
  getActiveContents: () => editor.getValue(),
  getTabs: () => tabs,
});
const {
  activeKey: activeHistoryKey,
  captureForActive: captureHistoryForActive,
  captureForTab: captureHistoryForTab,
  cancel: cancelHistorySnapshot,
  schedule: scheduleHistorySnapshot,
  captureForExit: captureHistoryForExit,
} = historyScheduler;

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

const sessionScheduler = createSessionScheduler({
  delayMs: 450,
  snapshot: () => sessionSnapshot(),
  handles: () => sessionHandles(),
  save: (snapshot, handles) => saveSession(snapshot, handles),
  onFailure: () => toast(t('会话无法写入本地存储，请及时手动保存文件'), 'warning', 6000),
});
const { schedule: scheduleSession, cancel: cancelSession } = sessionScheduler;

const noticeController = createNotice({
  container: notice,
  text: noticeText,
  action: noticeAction,
});
const { show: showNotice } = noticeController;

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
  getTranslateSettingsController: () => translateSettingsController,
  syncUpdateUI: () => updatePanel.syncUpdateUI(),
  editor,
  autosave,
  statusBar,
});

/* ---------------- 文档与文件 ---------------- */

function cancelTimers(): void {
  renderController.cancelScheduledRender();
  cancelSession();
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
  const offset = offsetForLine(editor.getValue(), line);
  editor.setCursor(offset);
  editor.scrollToOffset(offset);
  editor.focus();
}

const workspaceSync = createWorkspaceSync({
  getTabs: () => tabs,
  getActiveTabId: () => activeTabId,
  getDirty: () => dirty,
  setDirty: (value) => {
    dirty = value;
  },
  getCurrentPath: () => currentPath,
  setCurrentPath: (path) => {
    currentPath = path;
  },
  setCurrentHandle: (handle) => {
    currentHandle = handle;
  },
  setPersistedToFile: (value) => {
    persistedToFile = value;
  },
  getRecentFiles: () => recentFiles,
  setRecentFiles: (files) => {
    recentFiles = files;
  },
  getWorkspaceController: () => workspaceController,
  getExternalWatch: () => externalWatch,
  cancelAutosave: () => autosave.cancel(),
  cancelTimers: () => cancelTimers(),
  updateFileName: () => updateFileName(),
  syncActiveTabMeta: () => syncActiveTabMeta(),
  renderTabs: () => renderTabs(),
  scheduleSession: () => scheduleSession(),
  updateSaveState: () => statusBar.updateSaveState(),
  createTab: (name, contents, path, handle, persisted) =>
    createTabRecord(name, contents, path, handle, persisted),
  applyTab: (tab, resetHistory) => applyTab(tab, resetHistory),
  enqueue: (operation) => tabOperationQueue(operation),
  editor,
  clearPreviousSource: () => renderController.clearPreviousSource(),
  renderNow: () => renderController.renderNow(),
  refreshKnowledge: () => knowledgeFlow.refreshKnowledgeIndex(),
});
const { handleWorkspacePathRename, handleWorkspacePathDelete, handleWorkspaceFilesReplaced } =
  workspaceSync;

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
  scanWorkspace: (root) => desktopScanWorkspaceTree(root),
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
  previewWorkspaceReplace: (root, options, replacement) =>
    desktopPreviewWorkspaceReplace(root, options, replacement),
  replaceWorkspace: async (root, options, replacement, run) => {
    const result = await desktopReplaceWorkspace(root, options, replacement, run);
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
    t('已打开工作区：{name}', { name: baseName(root.replace(/[\\/]+$/u, '') || root) }),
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
      name: baseName(created.replace(/[\\/]+$/u, '') || created),
    }),
    'success',
  );
}

const saveFlow = createSaveFlow({
  editor,
  getFileName: () => fileName,
  setFileName: (name) => {
    fileName = name;
  },
  getCurrentPath: () => currentPath,
  setCurrentPath: (path) => {
    currentPath = path;
  },
  getCurrentHandle: () => currentHandle,
  setCurrentHandle: (handle) => {
    currentHandle = handle;
  },
  setDirty: (value) => {
    dirty = value;
  },
  setPersistedToFile: (value) => {
    persistedToFile = value;
  },
  isSaving: () => saving,
  setSaving: (value) => {
    saving = value;
  },
  updateFileName: () => updateFileName(),
  updateSaveState: () => statusBar.updateSaveState(),
  onPersistedChange: () => {
    syncActiveTabMeta();
    statusBar.updateSaveState();
    renderTabs();
    scheduleSession();
    if (inDesktop() && currentPath !== null) void externalWatch?.noteSaved(currentPath);
    if (inDesktop() && workspaceController?.root() != null && currentPath !== null) {
      knowledgeFlow.scheduleKnowledgeRefresh();
    }
  },
  cancelAutosave: () => autosave.cancel(),
  captureHistorySave: () => captureHistoryForActive('save'),
  rememberRecent: (path, name) => rememberRecent(path, name),
  saveFilePicker: () => saveFilePicker(),
  writeHandle: (handle, contents) => writeHandle(handle, contents),
});
const { saveFile, saveAs } = saveFlow;

const exportFlows = createExportFlows({
  getSettings: () => settings,
  getTheme: () => theme,
  getFileName: () => fileName,
  getWorkspaceController: () => workspaceController,
  getKnowledgeIndex: () => knowledgeFlow.getIndex(),
  getKnowledgeRoot: () => knowledgeFlow.getRoot(),
  refreshKnowledgeIndex: () => knowledgeFlow.refreshKnowledgeIndex(),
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
});
initLanguagePickers();
initModelPicker();
document.body.dataset.desktop = String(inDesktop());
printPreview.applyOrientation();
settingsUi.applyAllSettings();
renderRecentList(recentList, recentFiles, inDesktop());
updateFileName();
translateStaticDom();
updatePanel.syncUpdateUI();
if (initialTab.cursor !== undefined) editor.setCursor(initialTab.cursor);
renderController.renderNow();
captureHistoryForActive('auto');
settingsUi.syncMenuChecks();
statusBar.updateSaveState();

window.setTimeout(() => void updatePanel.autoCheckUpdates(), 1200);
window.addEventListener('focus', () => void updatePanel.autoCheckUpdates());
window.addEventListener('online', () => void updatePanel.autoCheckUpdates());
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
  setTranslateApiKey: (value) => setTranslateApiKey(value),
  getSync: () => sync,
  getOutlineResult: () => renderController.getOutlineResult(),
  getTabs: () => tabs,
  getRecentFiles: () => recentFiles,
  setRecentFiles: (files) => {
    recentFiles = files;
  },
  renderRecentList: () => renderRecentList(recentList, recentFiles, inDesktop()),
  getNoticeActionHandler: () => noticeController.getActionHandler(),
  setNoticeActionHandler: (handler) => noticeController.setActionHandler(handler),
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
      void imageTools.insertImageFromPath(image);
      return;
    }
    toast(t('只支持拖入 Markdown 文档或图片'), 'warning', 3200);
  });
  // 单实例插件把第二次启动的路径发过来；首次启动则从命令行参数读取
  desktopListen('open-file', (payload) => {
    if (typeof payload !== 'string' || payload === '') return;
    void openPath(payload).then(() => {
      const opened = activeTab()?.path ?? null;
      if (opened !== null && sameFsPath(opened, payload)) desktopSmokeFileOpened(payload);
    });
  });
  // 托盘菜单「退出」：Rust 已先显示窗口，这里走既有退出确认与 quit_app
  desktopListen('tray-quit', () => void requestQuit());
  desktopListen('update-progress', (payload) => updatePanel.handleProgress(payload));
  void desktopInitialFile().then((path) => {
    if (path !== null) void openPath(path);
  });
}

async function runSmokePrintIfRequested(): Promise<void> {
  if (!inDesktop() || printPreview === null) return;
  let target: string | null;
  try {
    target = await desktopSmokePrintTarget();
  } catch (error) {
    desktopSmokePrintFinished(false, errorMessage(error));
    return;
  }
  if (target === null) return;

  let opened = false;
  let cleanup: (() => void) | null = null;
  try {
    editor.setDoc(
      '# Mdleaf native PDF smoke\n\nThis page verifies the WebView2 print-to-PDF pipeline.\n\n- Generated by the production print preview\n- Written through the native command\n',
    );
    renderController.renderNow();
    await printPreview.open();
    opened = true;
    cleanup = printPreview.preparePrintDocument();
    await desktopPrintToPdf(target, printPreview.getSettings(), 'mdleaf-pdf-smoke.md');
    desktopSmokePrintFinished(true, null);
  } catch (error) {
    desktopSmokePrintFinished(false, errorMessage(error));
  } finally {
    cleanup?.();
    if (opened) printPreview.close();
  }
}

viewLayout.bindThemeEvents();

statusBar.updateCursor(editor.getCursor());

if (inDesktop()) {
  void promptWorkspaceReplaceRecoveries({
    list: () => desktopListWorkspaceReplaceRecoveries(),
    recover: (taskId) => desktopRecoverWorkspaceReplace(taskId),
    discard: (taskId) => desktopDiscardWorkspaceReplace(taskId),
    confirm: (message, okText, title) => confirmPrompt.ask(message, okText, title),
    notify: (message, kind) => toast(message, kind ?? 'info', kind === 'error' ? 4200 : 3200),
  })
    .then(() => runSmokePrintIfRequested())
    .catch(() => undefined)
    .finally(() => {
      if (settings.workspaceFolder !== '' && workspaceController !== null) {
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
      desktopSignalReady();
    });
}
