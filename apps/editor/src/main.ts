import {
  createProcessor,
  encodeHref,
  gfm,
  MissingRendererError,
  NestingLimitError,
  PluginConflictError,
  PluginMissingError,
  PluginShapeError,
  type Processor,
  type Root,
  SanitizePolicyError,
  TokenizerStallError,
} from '@mdleaf/core';
import {
  container,
  footnote,
  frontmatter,
  headingIds,
  math,
  mermaid,
  toc,
  wikilink,
} from '@mdleaf/plugins';
import { createAiChat } from './ai/ai-chat.js';
import { type AiApplyMode, type AiScopeLabel, createAiDialog } from './ai/ai-dialog.js';
import {
  AI_WRITING_ACTIONS,
  type AiWritingAction,
  aiWritingActionLabel,
  listPromptTemplates,
} from './ai/ai-writing.js';
import { createPromptTemplateDialog } from './ai/prompt-template-dialog.js';
import {
  type DesktopUpdateKind,
  desktopCreateShareTempDir,
  desktopCreateWorkspace,
  desktopCreateWorkspaceDir,
  desktopCreateWorkspaceFile,
  desktopDeleteWorkspaceEntry,
  desktopDeviceFingerprint,
  desktopDownloadUpdate,
  desktopFileStamp,
  desktopHideWindow,
  desktopHtmlToPdf,
  desktopInitialFile,
  desktopInstallUpdate,
  desktopLicenseAnchorRead,
  desktopLicenseAnchorWrite,
  desktopListen,
  desktopListWorkspace,
  desktopListWorkspaceDirs,
  desktopOnFileDrop,
  desktopOnThemeChanged,
  desktopOpen,
  desktopPickFolder,
  desktopRead,
  desktopReadBinary,
  desktopRenameWorkspaceEntry,
  desktopReplaceWorkspace,
  desktopSave,
  desktopSaveDocument,
  desktopSearchWorkspace,
  desktopSecretProtect,
  desktopSecretUnprotect,
  desktopSetAlwaysOnTop,
  desktopSetUiLanguage,
  desktopSetWindowTheme,
  desktopSignalReady,
  desktopStartLanShare,
  desktopStopLanShare,
  desktopUpdateMode,
  desktopWindowTheme,
  desktopWorkspaceKnowledge,
  desktopWriteText,
  directoryOf,
  HTML_FILTER,
  inDesktop,
  joinPath,
  nameOf,
  openExternal,
  quitApp,
} from './app/bridge.js';
import { createClipboardActions, writeClipboard } from './app/clipboard.js';
import { createMenuRouter, TOGGLE_IDS, type ToggleId } from './app/menu.js';
import {
  addRecent,
  clearRecent,
  loadRecent,
  type RecentFile,
  removeRecent,
  renameRecent,
  sampleDocument,
} from './app/state.js';
import { type BlockAnchor, blockAnchors, blockAnchorsOf } from './editor/anchors.js';
import { createCsvDialog } from './editor/csv-dialog.js';
import { csvToMarkdownTable } from './editor/csv-table.js';
import { editRange } from './editor/diff.js';
import { createDocTemplateDialog } from './editor/doc-template-dialog.js';
import { type DocTemplate, listDocTemplates } from './editor/doc-templates.js';
import { createEditor, type EditorCommand, type EditorHandle } from './editor/editor.js';
import { createFrontmatterForm } from './editor/frontmatter-form.js';
import { minimalEdit } from './editor/frontmatter-model.js';
import { createImageRenameDialog } from './editor/image-rename-dialog.js';
import { createImageTools } from './editor/image-tools.js';
import { createLinkDialog } from './editor/link-dialog.js';
import { createLintDialog } from './editor/lint-dialog.js';
import { lintMarkdown } from './editor/markdown-lint.js';
import { buildOutline, type OutlineResult } from './editor/outline.js';
import { createOutlineView } from './editor/outline-view.js';
import { createPresentation } from './editor/presentation.js';
import {
  decoratePresentationSlide,
  decoratePreviewNodes,
  isExternalHref,
  type PreviewOptions,
  renderAllMermaid,
} from './editor/preview.js';
import { patchPreview, replacePreview } from './editor/preview-patch.js';
import { createPrintPreview } from './editor/print-preview.js';
import { blockRemoteContentInHtml } from './editor/remote-content.js';
import { createSpeechController, markdownToSpeech, type SpeechState } from './editor/speech.js';
import { createStatusBar } from './editor/status-bar.js';
import { createTableEditor } from './editor/table-dialog.js';
import { enhanceTaskCheckboxes, taskSourceLines } from './editor/task-list.js';
import { type BatchExportFormat, exportBatchWorkspace } from './export/batch-export.js';
import { createBatchExportDialog } from './export/batch-export-dialog.js';
import { bilingualFileName, buildBilingualHtml } from './export/bilingual-export.js';
import { buildDocx } from './export/docx.js';
import { buildEpub } from './export/epub.js';
import {
  buildExportDocument,
  downloadBinaryFile,
  downloadFile,
  escapeHtml,
  exportFileName,
  renderExportFragment,
  standaloneHtml,
} from './export/export.js';
import { findExportTemplate } from './export/export-templates.js';
import { createExportThemeDialog, type ExportDialogConfig } from './export/export-theme-dialog.js';
import { createLanShareDialog } from './export/lan-share-dialog.js';
import {
  buildStaticSite,
  relativeSiteLink,
  rewriteWikiLinkHref,
  type StaticSiteConfig,
  type StaticSiteEntry,
  type StaticSitePagesResult,
  staticPageHtmlRelative,
} from './export/static-site.js';
import { createStaticSiteDialog } from './export/static-site-dialog.js';
import { createKnowledgeIndex, type WorkspaceKnowledge } from './knowledge/knowledge.js';
import { createKnowledgeGraphDialog } from './knowledge/knowledge-graph-dialog.js';
import { createKnowledgePanel } from './knowledge/knowledge-panel.js';
import { createLicenseController, type LicenseState } from './license/license.js';
import {
  createLicensePanel,
  LICENSE_RECHECK_INTERVAL_MS,
  type LicensePanel,
} from './license/license-panel.js';
import { CUSTOM_THEME_MAX_LENGTH, sanitizeCustomCss } from './settings/custom-theme.js';
import {
  hydrateDesktopSecrets as restoreDesktopSecrets,
  SECRET_SETTINGS_KEY,
} from './settings/desktop-secrets.js';
import {
  applyAppearance,
  applyTheme,
  applyTone,
  DEFAULT_SETTINGS,
  type LanguagePreference,
  loadSettings,
  normalizeWritingGoal,
  resolvedTheme,
  type Settings,
  saveSettings,
  type ThemeMode,
  type ThemeTone,
  type ViewMode,
  watchSystemTheme,
} from './settings/settings.js';
import { createSettingsNav, type SettingsNavController } from './settings/settings-nav.js';
import { bindEditorShortcuts } from './settings/shortcuts.js';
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
  customCssClear,
  customCssFile,
  customCssImport,
  customCssInput,
  customCssStatus,
  dirtyDot,
  divider,
  docButton,
  docTemplateCancel,
  docTemplateClose,
  docTemplateDialog,
  docTemplateFields,
  docTemplateRun,
  docTemplateSelect,
  editorHost,
  editorPane,
  emptyEditor,
  emptyOpen,
  emptyPreview,
  emptySample,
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
  focusExit,
  frontmatterCard,
  frontmatterEl,
  gfmBadge,
  headingMenu,
  headingTool,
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
  noticeClose,
  noticeText,
  outlineBackdrop,
  outlineCount,
  outlineEl,
  outlineFilter,
  outlineResizer,
  outlineToggle,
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
  recentMenu,
  resetSettings,
  saveStateEl,
  searchButton,
  settingInputs,
  settingsButton,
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
  themeButton,
  themeChoices,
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
  translateSettingInputs,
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
  updateBanner,
  updateBannerDownload,
  updateBannerIgnore,
  updateBannerText,
  updateCheckButton,
  updateCurrentVersion,
  updateDismissButton,
  updateDownloadButton,
  updateInstallButton,
  updateLastChecked,
  updateMessage,
  updateNotes,
  updateNotesWrap,
  updatePortableButton,
  updateProgress,
  updateProgressFill,
  updateProgressText,
  updateStatusCard,
  updateStatusNote,
  viewButtons,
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
import {
  resolveUiLanguage,
  setUiLanguage,
  t,
  translateStaticDom,
  uiLanguage,
} from './shared/i18n.js';
import { hydrateIcons, icon } from './shared/icons.js';
import { isPathSameOrInside, renamePathPrefix, sameFsPath } from './shared/paths.js';
import { readLocal, removeLocal, writeLocal } from './shared/storage.js';
import { createBatchTranslateDialog } from './translation/batch-translate-dialog.js';
import { createPreviewTranslation } from './translation/preview-translation.js';
import {
  createTranslateDialog,
  type TranslateDialogOpenPreset,
  type TranslateScope,
} from './translation/translate-dialog.js';
import { createTranslateSettings } from './translation/translate-settings.js';
import {
  COMMON_LANGUAGES,
  CUSTOM_PROVIDER_ID,
  effectiveTargetLanguage,
  type TranslationConfig,
  type TranslationProvider,
  translateMarkdown,
  translationConfigured,
} from './translation/translation.js';
import {
  getCachedTranslation,
  setCachedTranslation,
  translationCacheSignature,
} from './translation/translation-cache.js';
import { createCommandPalette, type PaletteCommand } from './ui/command-palette.js';
import { createConfirmDialog } from './ui/confirm-dialog.js';
import { type ContextMenuEntry, createContextMenu } from './ui/context-menu.js';
import { createLanguageCombobox, type LanguageCombobox } from './ui/language-combobox.js';
import { createMenuController } from './ui/menu-controller.js';
import { createPromptDialog } from './ui/prompt-dialog.js';
import { createSidebarResize } from './ui/sidebar-resize.js';
import { createSplitDrag } from './ui/split-drag.js';
import { toast } from './ui/toast.js';
import { createWindowControls } from './ui/window-controls.js';
import {
  APP_VERSION,
  createUpdateManager,
  parseReleaseNotes,
  UPDATE_FEED_URL,
  type UpdateAsset,
  type UpdateCheckResult,
  type UpdateManifest,
} from './update/update.js';
import { createAutosaveController } from './workspace/autosave-controller.js';
import { loadSession, loadSessionHandles, saveSession } from './workspace/draft.js';
import {
  createExternalFileWatch,
  type ExternalFileWatch,
} from './workspace/external-file-watch.js';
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
import { renderRecentList } from './workspace/recent-view.js';
import { createSync, REFERENCE_FRACTION, type SyncHandle } from './workspace/sync.js';
import {
  syncActiveTabMeta as applyActiveTabMeta,
  buildWorkspaceSession,
  collectSessionHandles,
  findActiveTab,
  type TabState,
} from './workspace/tab-session.js';
import { createTabsView } from './workspace/tab-view.js';
import {
  createWorkspaceController,
  relativeToRoot,
  type WorkspaceController,
} from './workspace/workspace.js';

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

const updateManager = createUpdateManager({
  currentVersion: APP_VERSION,
  feedUrl: UPDATE_FEED_URL,
});
let updateChecking = false;
let updateDownloading = false;
let updateInstalling = false;
let updateProgressDownloaded = 0;
let updateProgressTotal = 0;
let updateResult: UpdateCheckResult | null = null;

/** 导出文档使用的语言标记：英文界面输出 en，其余按中文处理 */
function exportLanguage(): string {
  return uiLanguage() === 'en' ? 'en' : 'zh-CN';
}

function currentLicenseState(): LicenseState {
  return licensePanel?.getState() ?? initialLicenseState;
}

function isLicenseLocked(): boolean {
  const status = currentLicenseState().status;
  return status === 'expired' || status === 'pending' || status === 'revoked';
}

function showLicenseRequired(): void {
  const status = currentLicenseState().status;
  if (status === 'pending') {
    toast(t('请先同意试用或激活授权码'), 'warning', 2600);
    return;
  }
  if (status === 'revoked') {
    toast(t('授权已失效，请重新激活后继续使用'), 'warning', 2600);
    return;
  }
  toast(t('试用已结束，请激活后继续使用'), 'warning', 2600);
}

function requireLicense(): boolean {
  if (!isLicenseLocked()) return true;
  showLicenseRequired();
  return false;
}

/* ---------------- 版本更新 ---------------- */

function formatUpdateTime(ms: number): string {
  try {
    const date = new Date(ms);
    if (Number.isNaN(date.getTime())) return '';
    const pad = (value: number): string => String(value).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  } catch {
    return '';
  }
}

function formatAssetSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${Math.round(bytes)} B`;
}

function updateErrorLabel(code: string): string {
  if (code === 'timeout') return t('连接更新服务超时，请检查网络后重试');
  if (code === 'network') return t('无法连接更新服务，请检查网络或代理设置');
  if (code === 'invalid_response') return t('更新服务返回的数据无效，请稍后重试');
  const httpMatch = /^http_(\d+)$/u.exec(code);
  if (httpMatch !== null) {
    return t('服务器返回错误（HTTP {status}），请稍后重试', { status: httpMatch[1] ?? '' });
  }
  return code;
}

function setUpdateMessage(text: string, tone: 'success' | 'error' | 'warning'): void {
  updateMessage.textContent = text;
  updateMessage.dataset.tone = tone;
  updateMessage.hidden = text === '';
}

function clearUpdateMessage(): void {
  updateMessage.textContent = '';
  delete updateMessage.dataset.tone;
  updateMessage.hidden = true;
}

function updateDownloadLabel(label: string, asset: UpdateAsset): string {
  const size = formatAssetSize(asset.size);
  return size === '' ? label : t('{label}（{size}）', { label, size });
}

function syncUpdateProgress(): void {
  const busy = updateDownloading || updateInstalling;
  if (!busy) {
    updateProgress.hidden = true;
    updateProgressFill.style.width = '0%';
    updateProgressText.textContent = '';
    return;
  }
  updateProgress.hidden = false;
  const total = updateProgressTotal;
  const downloaded = updateInstalling ? total : Math.min(updateProgressDownloaded, total);
  const percent = total > 0 ? Math.min(100, Math.round((downloaded / total) * 100)) : 0;
  updateProgressFill.style.width = `${percent}%`;
  updateProgressText.textContent = updateInstalling
    ? t('正在安装更新，应用即将重启…')
    : t('正在下载更新 {downloaded} / {total}（{percent}%）', {
        downloaded: formatAssetSize(downloaded),
        total: formatAssetSize(total),
        percent,
      });
}

function appendReleaseInline(parent: HTMLElement, text: string): void {
  const tokenPattern = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/gu;
  let last = 0;
  for (const match of text.matchAll(tokenPattern)) {
    const index = match.index ?? 0;
    if (index > last) parent.append(text.slice(last, index));
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      const strong = document.createElement('strong');
      appendReleaseInline(strong, token.slice(2, -2));
      parent.append(strong);
    } else if (token.startsWith('`') && token.endsWith('`')) {
      const code = document.createElement('code');
      code.textContent = token.slice(1, -1);
      parent.append(code);
    } else {
      const link = /^\[([^\]]+)\]\(([^)]+)\)$/u.exec(token);
      parent.append(link === null ? token : `${link[1] ?? ''} (${link[2] ?? ''})`);
    }
    last = index + token.length;
  }
  if (last < text.length) parent.append(text.slice(last));
}

function renderReleaseNotes(container: HTMLElement, markdown: string): void {
  container.replaceChildren();
  for (const block of parseReleaseNotes(markdown)) {
    if (block.kind === 'heading') {
      const heading = document.createElement('h5');
      heading.className = 'update-notes-heading';
      appendReleaseInline(heading, block.text);
      container.append(heading);
    } else if (block.kind === 'list') {
      const list = document.createElement('ul');
      list.className = 'update-notes-list';
      for (const item of block.items) {
        const entry = document.createElement('li');
        appendReleaseInline(entry, item);
        list.append(entry);
      }
      container.append(list);
    } else {
      const paragraph = document.createElement('p');
      paragraph.className = 'update-notes-paragraph';
      appendReleaseInline(paragraph, block.text);
      container.append(paragraph);
    }
  }
}

function syncUpdateUI(): void {
  const available = updateManager.getAvailableUpdate();
  const desktop = inDesktop();
  const busy = updateDownloading || updateInstalling;
  updateCurrentVersion.textContent = t('当前版本：v{version}', { version: APP_VERSION });
  const last = updateManager.lastCheckedAt();
  updateLastChecked.textContent =
    last > 0 ? t('上次检查：{time}', { time: formatUpdateTime(last) }) : t('尚未检查更新');
  let note: string;
  let tone: 'available' | 'idle' | 'error' = 'idle';
  if (updateDownloading) {
    note = t('正在下载更新…');
  } else if (updateInstalling) {
    note = t('正在安装更新，应用即将重启…');
  } else if (updateChecking) {
    note = t('正在检查更新…');
  } else if (available !== null) {
    note = t('发现新版本 v{version}', { version: available.version });
    tone = 'available';
  } else if (updateResult?.status === 'up-to-date') {
    note = t('已是最新版本');
  } else if (updateResult?.status === 'error') {
    note = t('检查更新失败');
    tone = 'error';
  } else if (updateResult?.status === 'unconfigured') {
    note = t('当前版本未配置更新服务地址');
    tone = 'error';
  } else {
    note = t('检查更新可获取最新版本与更新说明');
  }
  updateStatusNote.textContent = note;
  updateStatusNote.dataset.state = tone;
  updateStatusCard.dataset.state = tone;
  const showInstall = desktop && available !== null;
  updateCheckButton.disabled = updateChecking || busy;
  updateCheckButton.textContent = updateChecking ? t('检查中…') : t('检查更新');
  updateCheckButton.classList.toggle('primary', !showInstall);
  updateInstallButton.hidden = !showInstall;
  updateInstallButton.disabled = busy || updateChecking;
  updateInstallButton.textContent = updateDownloading
    ? t('下载中…')
    : updateInstalling
      ? t('正在安装…')
      : t('立即更新');
  updateDownloadButton.hidden = desktop || available === null;
  updatePortableButton.hidden = desktop || available?.portable === undefined;
  updateDismissButton.hidden = available === null;
  updateDownloadButton.disabled = busy;
  updatePortableButton.disabled = busy;
  updateDismissButton.disabled = busy;
  updateBannerDownload.disabled = busy;
  updateBannerDownload.textContent = desktop ? t('立即更新') : t('下载更新');
  updateBannerIgnore.disabled = busy;
  if (available !== null) {
    updateDownloadButton.textContent = updateDownloadLabel(t('下载安装包'), available.installer);
    if (available.portable !== undefined) {
      updatePortableButton.textContent = updateDownloadLabel(t('下载便携版'), available.portable);
    }
    renderReleaseNotes(updateNotes, available.notes);
    updateNotesWrap.hidden = updateNotes.childElementCount === 0;
  } else {
    updateNotes.replaceChildren();
    updateNotesWrap.hidden = true;
  }
  const showBanner = available !== null && !updateManager.isDismissed(available.version);
  updateBanner.hidden = !showBanner;
  updateBannerText.textContent =
    showBanner && available !== null
      ? t('发现新版本 v{version}', { version: available.version })
      : '';
  syncUpdateProgress();
}

function openUpdateAsset(asset: UpdateAsset): void {
  void openExternal(asset.url).catch((error: unknown) => {
    toast(t('打开下载链接失败：{error}', { error: errorMessage(error) }), 'error', 4200);
  });
}

function updateFailed(error: unknown): void {
  updateDownloading = false;
  updateInstalling = false;
  updateProgressDownloaded = 0;
  updateProgressTotal = 0;
  setUpdateMessage(t('无法更新：{error}', { error: errorMessage(error) }), 'error');
  syncUpdateUI();
}

/** 桌面端应用内更新：下载到临时目录校验后覆盖当前程序并重启；浏览器端回退为打开下载链接 */
async function runInAppUpdate(): Promise<void> {
  if (updateChecking || updateDownloading || updateInstalling) return;
  const available = updateManager.getAvailableUpdate();
  if (available === null) return;
  if (!inDesktop()) {
    openUpdateAsset(available.installer);
    return;
  }
  if (anyDirtyTab()) {
    toast(t('请先保存未保存的修改，再更新应用'), 'warning', 3800);
    return;
  }
  clearUpdateMessage();
  let kind: DesktopUpdateKind = 'installer';
  let asset = available.installer;
  try {
    const mode = await desktopUpdateMode();
    if (mode === 'portable' && available.portable !== undefined) {
      kind = 'portable';
      asset = available.portable;
    }
  } catch (error) {
    updateFailed(error);
    return;
  }
  updateDownloading = true;
  updateInstalling = false;
  updateProgressDownloaded = 0;
  updateProgressTotal = asset.size;
  syncUpdateUI();
  try {
    await desktopDownloadUpdate(asset.url, asset.size, asset.sha256);
  } catch (error) {
    updateFailed(error);
    return;
  }
  updateDownloading = false;
  updateInstalling = true;
  updateProgressDownloaded = asset.size;
  syncUpdateUI();
  try {
    await desktopInstallUpdate(kind);
  } catch (error) {
    updateFailed(error);
    return;
  }
  await captureHistoryForExit();
  await saveSession(sessionSnapshot(), sessionHandles());
  speech.stop();
  allowUnload = true;
  await quitApp();
}

async function runUpdateCheck(manual: boolean): Promise<void> {
  if (updateChecking || updateDownloading || updateInstalling) return;
  updateChecking = true;
  if (manual) clearUpdateMessage();
  syncUpdateUI();
  let result: UpdateCheckResult;
  try {
    result = await updateManager.check();
  } catch {
    result = { status: 'error', currentVersion: APP_VERSION, error: 'network' };
  } finally {
    updateChecking = false;
  }
  updateResult = result;
  if (manual) {
    if (result.status === 'available') {
      toast(t('发现新版本 v{version}', { version: result.manifest.version }), 'success');
    } else if (result.status === 'up-to-date') {
      toast(t('已是最新版本'), 'success');
    } else if (result.status === 'error') {
      setUpdateMessage(updateErrorLabel(result.error), 'error');
    }
  }
  syncUpdateUI();
}

async function autoCheckUpdates(): Promise<void> {
  if (!settings.checkUpdates || updateChecking || updateDownloading || updateInstalling) return;
  if (!updateManager.shouldAutoCheck()) return;
  await runUpdateCheck(false);
}

function dismissUpdateVersion(manifest: UpdateManifest): void {
  if (updateDownloading || updateInstalling) return;
  updateManager.dismiss(manifest.version);
  syncUpdateUI();
}

let processor: Processor | null = null;
let processorKey = '';
let translatedProcessor: Processor | null = null;
let translatedProcessorKey = '';
let previousSource: string | null = null;
let anchors: BlockAnchor[] = [];
let outlineResult: OutlineResult = { roots: [], flat: [] };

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

let renderTimer = 0;
let sessionTimer = 0;
let historyTimer = 0;
const tabOperationQueue = createSerialQueue();
const tabApplyQueue = createSerialQueue();
let recentFiles: RecentFile[] = loadRecent();
let workspaceController: WorkspaceController | null = null;
let externalWatch: ExternalFileWatch | null = null;
let knowledgeIndex: WorkspaceKnowledge | null = null;
let knowledgeRoot: string | null = null;
let knowledgeToken = 0;
let knowledgeRefreshTimer = 0;
let lanShareToken = 0;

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
    scheduleRender();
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
  getAnchors: () => anchors,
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
  renderMarkdown: (markdown) => renderMarkdownUiFragment(markdown),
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
  onOpenGraph: () => void openKnowledgeGraph(),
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

type TranslateSettingKey =
  | 'translateBaseUrl'
  | 'translateApiKey'
  | 'translateModel'
  | 'translateTarget'
  | 'translateGlossary'
  | 'aiPrompts';

function isTranslateSettingKey(key: string | undefined): key is TranslateSettingKey {
  return (
    key === 'translateBaseUrl' ||
    key === 'translateApiKey' ||
    key === 'translateModel' ||
    key === 'translateTarget' ||
    key === 'translateGlossary' ||
    key === 'aiPrompts'
  );
}

function translationConfig(): TranslationConfig {
  return {
    baseUrl: settings.translateBaseUrl,
    apiKey: settings.translateApiKey,
    model: settings.translateModel,
    glossary: settings.translateGlossary,
  };
}

function currentTargetLanguage(): string {
  return effectiveTargetLanguage(settings.translateTarget, uiLanguage());
}

function promptTranslationSetup(): void {
  showNotice(
    t('请先在设置中配置翻译服务（API 地址与模型）'),
    { label: t('打开设置'), run: () => openSettings() },
    'info',
  );
}

function ensureTranslationConfigured(): boolean {
  if (translationConfigured(translationConfig())) return true;
  promptTranslationSetup();
  return false;
}

function renderTranslatedPreview(markdown: string): void {
  const engine = ensureSafeProcessor();
  try {
    const tree = engine.run(engine.parse(markdown));
    const nodes = replacePreview(previewEl, engine.render(tree), previewPatchOptions());
    decoratePreviewNodes(nodes, previewOptions());
    previewEl.dataset.translated = 'true';
  } catch (error) {
    previewEl.removeAttribute('data-translated');
    showNotice(t('译文渲染失败：{error}', { error: describeRenderError(error) }));
    toast(t('译文渲染失败'), 'error', 4200);
  }
}

/** 渲染用户自己的文档片段（历史版本、演示、导出等）：遵循 allowHtml 设置 */
function renderMarkdownFragment(markdown: string): string {
  const engine = ensureTranslatedProcessor();
  const tree = engine.run(engine.parse(markdown));
  return engine.render(tree);
}

/**
 * 渲染模型 / 外部输入片段（AI 问答、AI 写作、翻译、CSV 预览等）：
 * 始终转义原始 HTML，不跟随 allowHtml——用户信任的是自己的文档，不是模型输出。
 */
function renderMarkdownSafeFragment(markdown: string): string {
  const engine = ensureSafeProcessor();
  const tree = engine.run(engine.parse(markdown));
  return engine.render(tree);
}

/** 界面内渲染（对话框、演示、AI 回答等）统一应用“阻止远程内容”设置；导出路径不走这里。 */
function blockUiRemoteContent(html: string): string {
  return settings.blockRemoteContent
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
  renderNow(true);
}

async function copyTranslationText(text: string): Promise<void> {
  await writeClipboard(text);
}

function translatedFileNameFor(name: string, target: string): string {
  const base = name.replace(/\.(md|markdown|mdx|txt)$/iu, '');
  const safe =
    target
      .trim()
      .replace(/[\\/:*?"<>|\s]+/gu, '-')
      .replace(/^-+|-+$/gu, '')
      .slice(0, 32) || 'translated';
  return `${base === '' ? '未命名' : base}.${safe}.md`;
}

function translatedFileName(target: string): string {
  return translatedFileNameFor(fileName, target);
}

async function openTranslatedInNewTab(text: string, target: string): Promise<void> {
  if (!requireLicense()) return;
  await showDocument(translatedFileName(target), text, null, null);
  toast(t('已在新标签页打开译文'), 'success');
}

function applyTranslatedText(text: string, scope: TranslateScope): void {
  if (!requireLicense()) return;
  if (scope === 'selection') editor.replaceSelection(text);
  else editor.replaceDocument(text);
  toast(t('已应用译文'), 'success');
}

function openTranslateDialog(preset?: TranslateDialogOpenPreset): void {
  if (!requireLicense()) return;
  if (!ensureTranslationConfigured()) return;
  translateDialogBox.open(preset);
}

function rememberTranslateTarget(target: string): void {
  if (settings.translateTarget === target) return;
  settings.translateTarget = target;
  persistSettings();
  syncSettingsUI();
  previewTranslation.syncTarget(currentTargetLanguage(), false);
}

function openBatchTranslateDialog(): void {
  if (!requireLicense()) return;
  if (!ensureTranslationConfigured()) return;
  const list = tabs.map((tab) => ({
    id: tab.id,
    name: tab.id === activeTabId ? fileName : tab.name,
    contents: tab.id === activeTabId ? editor.getValue() : tab.contents,
  }));
  batchDialogBox.open({ tabs: list, defaultTarget: currentTargetLanguage() });
}

/* ---------------- AI 写作 ---------------- */

const AI_WRITING_CONTEXT_LIMIT = 4000;

function ensureAiServiceConfigured(): boolean {
  if (translationConfigured(translationConfig())) return true;
  showNotice(
    t('请先在设置中配置翻译 / AI 服务（API 地址与模型）'),
    { label: t('打开设置'), run: () => openSettings() },
    'info',
  );
  return false;
}

function aiWritingFileName(actionKey: string): string {
  const base = fileName.replace(/\.(md|markdown|mdx|txt)$/iu, '');
  const isAction = (AI_WRITING_ACTIONS as readonly string[]).includes(actionKey);
  const label = isAction ? aiWritingActionLabel(actionKey as AiWritingAction) : actionKey;
  const safe =
    label
      .trim()
      .replace(/[\\/:*?"<>|\s]+/gu, '-')
      .replace(/^-+|-+$/gu, '')
      .slice(0, 32) || actionKey;
  return `${base === '' ? '未命名' : base}.${safe}.md`;
}

async function openAiResultInNewTab(text: string, actionKey: string): Promise<void> {
  if (!requireLicense()) return;
  await showDocument(aiWritingFileName(actionKey), text, null, null);
  toast(t('已在新标签页打开 AI 结果'), 'success');
}

function applyAiResult(text: string, applyMode: AiApplyMode): void {
  if (!requireLicense()) return;
  if (applyMode === 'replace-selection') editor.replaceSelection(text);
  else if (applyMode === 'replace-document') editor.replaceDocument(text);
  else editor.insertAfterSelection(text);
  toast(t('已应用 AI 结果'), 'success');
}

function runAiWriting(action: AiWritingAction): void {
  if (!requireLicense()) return;
  if (!ensureAiServiceConfigured()) return;
  const selected = editor.getSelectedText();
  const hasSelection = selected.trim() !== '';
  let text: string;
  let scopeLabel: AiScopeLabel;
  let applyMode: AiApplyMode;
  if (action === 'continue') {
    const anchor = editor.view.state.selection.main.to;
    const context = editor.getValue().slice(0, anchor);
    text =
      context.length > AI_WRITING_CONTEXT_LIMIT
        ? context.slice(-AI_WRITING_CONTEXT_LIMIT)
        : context;
    scopeLabel = 'cursor';
    applyMode = 'insert';
  } else if (action === 'summarize') {
    text = hasSelection ? selected : editor.getValue();
    scopeLabel = hasSelection ? 'selection' : 'document';
    applyMode = 'insert';
  } else if (hasSelection) {
    text = selected;
    scopeLabel = 'selection';
    applyMode = 'replace-selection';
  } else {
    text = editor.getValue();
    scopeLabel = 'document';
    applyMode = 'replace-document';
  }
  if (text.trim() === '') {
    toast(
      t(action === 'continue' ? '没有可续写的上下文' : '编辑区为空，没有可写作的内容'),
      'info',
      2400,
    );
    return;
  }
  aiDialogBox.open({ action, text, scopeLabel, applyMode });
}

function runPromptTemplateFlow(): void {
  if (!requireLicense()) return;
  if (!ensureAiServiceConfigured()) return;
  const templates = listPromptTemplates(settings.aiPrompts);
  promptTemplateDialogBox.open(templates);
}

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
  getTarget: () => currentTargetLanguage(),
  setTarget: (target) => {
    settings.translateTarget = target;
    persistSettings();
    syncSettingsUI();
  },
  isConfigured: () => translationConfigured(translationConfig()),
  onNotConfigured: promptTranslationSetup,
  translate: (text, target, signal) =>
    translateMarkdown({
      config: translationConfig(),
      targetLanguage: target,
      text,
      signal,
    }),
  renderTranslated: renderTranslatedPreview,
  renderOriginal: renderOriginalPreview,
  notify: (message, kind) => toast(message, kind ?? 'info', kind === 'error' ? 4200 : 2400),
  getCachedTranslation: (source, target) =>
    getCachedTranslation(source, target, translationCacheSignature(translationConfig())),
  storeTranslation: (source, target, markdown) =>
    setCachedTranslation(source, target, translationCacheSignature(translationConfig()), markdown),
  onExport: () => void exportBilingual(),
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
    openSettings: (tab) => openSettings(tab),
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
  getDefaultTarget: () => currentTargetLanguage(),
  getConfig: () => translationConfig(),
  renderMarkdown: (markdown) => renderMarkdownSafeUiFragment(markdown),
  copyText: (text) => copyTranslationText(text),
  onApply: (text, scope) => applyTranslatedText(text, scope),
  onOpenInNewTab: (text, target) => void openTranslatedInNewTab(text, target),
  onTargetUsed: (target) => rememberTranslateTarget(target),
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
    translateMarkdown({ config: translationConfig(), targetLanguage: target, text, signal }),
  onTranslated: async (tab, markdown, target) => {
    if (!requireLicense()) return;
    await showDocument(translatedFileNameFor(tab.name, target), markdown, null, null);
  },
  onTargetUsed: (target) => rememberTranslateTarget(target),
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
  onExport: (config) => void exportDocument(config),
});

const batchExportDialogBox = createBatchExportDialog({
  elements: {
    dialog: batchExportDialog,
    formatSelect: batchExportFormat,
    closeButton: batchExportClose,
    cancelButton: batchExportCancel,
    runButton: batchExportRun,
  },
  onExport: (format) => void runBatchExport(format),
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
    void runStaticSiteExport(config);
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
    lanShareToken += 1;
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
    syncSettingsUI();
  },
  applyCustom: (baseUrl: string, model: string) => {
    settings.translateProvider = CUSTOM_PROVIDER_ID;
    settings.translateBaseUrl = baseUrl.trim();
    settings.translateModel = model.trim();
    persistSettings();
    syncSettingsUI();
  },
  getProviderId: () => settings.translateProvider,
  getTarget: () => currentTargetLanguage(),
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
  getConfig: () => translationConfig(),
  renderMarkdown: (markdown) => renderMarkdownSafeUiFragment(markdown),
  copyText: (text) => writeClipboard(text),
  onApply: (text, applyMode) => applyAiResult(text, applyMode),
  onOpenInNewTab: (text, actionKey) => void openAiResultInNewTab(text, actionKey),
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
    return ensureAiServiceConfigured();
  },
  getDocumentText: () => editor.getValue(),
  getConfig: () => translationConfig(),
  renderAssistant: (markdown, container) => {
    container.innerHTML = renderMarkdownSafeUiFragment(markdown);
    decoratePreviewNodes([container], previewOptions());
  },
  notify: (message, kind) => toast(message, kind ?? 'info'),
});

function openAiChat(): void {
  if (!requireLicense() || !ensureAiServiceConfigured()) return;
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
  renderMarkdown: (markdown) => renderMarkdownSafeUiFragment(markdown),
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
  renderMarkdown: (markdown) => renderMarkdownUiFragment(markdown),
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

function copyTextToClipboard(text: string, successMessage = t('已复制')): Promise<void> {
  if (text === '') {
    toast(t('没有可复制的内容'), 'info', 1800);
    return Promise.resolve();
  }
  return writeClipboard(text).then(
    () => toast(successMessage, 'success', 1200),
    (error: unknown) =>
      toast(t('复制失败：{error}', { error: errorMessage(error) }), 'error', 2600),
  );
}

function openPreviewLink(href: string): void {
  if (!isExternalHref(href)) return;
  void openExternal(href).catch((error: unknown) => {
    toast(t('无法打开链接：{error}', { error: errorMessage(error) }), 'error', 3200);
  });
}

function handleWikiLinkClick(target: string, section: string): void {
  void section;
  if (!inDesktop() || knowledgeIndex === null) {
    toast(t('双链跳转需要先打开工作区文件夹'), 'info', 3200);
    return;
  }
  const resolved = knowledgeIndex.resolveLink(target, currentPath ?? undefined);
  if (resolved === null) {
    toast(t('未找到笔记：{target}', { target }), 'warning', 3200);
    return;
  }
  void openPath(resolved.path);
}

function markdownHeadingLink(label: string, id: string): string {
  const escaped = label.replace(/([\\[\]])/gu, '\\$1');
  return `[${escaped}](#${id})`;
}

function headingAnchorMarkdown(anchor: HTMLAnchorElement): string {
  const href = anchor.getAttribute('href') ?? '';
  const id = href.startsWith('#') ? href.slice(1) : '';
  let decoded = id;
  try {
    decoded = decodeURIComponent(id);
  } catch {
    /* 保留原始片段 */
  }
  const heading = anchor.closest<HTMLHeadingElement>('h1, h2, h3, h4, h5, h6');
  let label = decoded;
  if (heading !== null) {
    const clone = heading.cloneNode(true) as HTMLElement;
    for (const marker of clone.querySelectorAll('.heading-anchor')) marker.remove();
    const text = (clone.textContent ?? '').replace(/\s+/gu, ' ').trim();
    if (text !== '') label = text;
  }
  return decoded === '' ? href : markdownHeadingLink(label, decoded);
}

function selectionInside(root: HTMLElement): string {
  const selection = window.getSelection();
  if (selection === null || selection.isCollapsed) return '';
  const anchorEl =
    selection.anchorNode instanceof Element
      ? selection.anchorNode
      : (selection.anchorNode?.parentElement ?? null);
  const focusEl =
    selection.focusNode instanceof Element
      ? selection.focusNode
      : (selection.focusNode?.parentElement ?? null);
  if (anchorEl === null || focusEl === null) return '';
  if (!root.contains(anchorEl) || !root.contains(focusEl)) return '';
  return selection.toString();
}

function prepareEditorContext(event: MouseEvent): void {
  const pos = editor.view.posAtCoords({ x: event.clientX, y: event.clientY });
  if (pos === null) return;
  const { from, to } = editor.view.state.selection.main;
  if (pos < from || pos > to) {
    suppressCaretSync = true;
    try {
      editor.view.dispatch({ selection: { anchor: pos } });
    } finally {
      suppressCaretSync = false;
    }
  }
}

function editorContextEntries(): ContextMenuEntry[] {
  const hasSelection = editor.getSelectedText() !== '';
  return [
    {
      label: t('剪切'),
      shortcut: 'Ctrl+X',
      disabled: !hasSelection,
      run: () => void cutSelection(),
    },
    {
      label: t('复制'),
      shortcut: 'Ctrl+C',
      disabled: !hasSelection,
      run: () => void clipboardActions.copy(),
    },
    { label: t('粘贴'), shortcut: 'Ctrl+V', run: () => void pasteClipboard() },
    { type: 'separator' },
    { label: t('加粗'), shortcut: 'Ctrl+B', run: () => runEditorCommand('bold') },
    { label: t('斜体'), shortcut: 'Ctrl+I', run: () => runEditorCommand('italic') },
    { label: t('行内代码'), shortcut: 'Ctrl+E', run: () => runEditorCommand('code') },
    { label: t('链接…'), shortcut: 'Ctrl+K', run: () => openLinkDialog() },
    { type: 'separator' },
    {
      label: t(hasSelection ? '翻译选中内容…' : '翻译…'),
      run: () => openTranslateDialog(),
    },
    { type: 'separator' },
    {
      label: t('AI 润色'),
      disabled: !hasSelection,
      run: () => runAiWriting('polish'),
    },
    {
      label: t('AI 改写'),
      disabled: !hasSelection,
      run: () => runAiWriting('rewrite'),
    },
    {
      label: t('AI 摘要'),
      disabled: !hasSelection,
      run: () => runAiWriting('summarize'),
    },
    {
      label: t('AI 校对'),
      disabled: !hasSelection,
      run: () => runAiWriting('proofread'),
    },
    { label: t('AI 续写'), run: () => runAiWriting('continue') },
    { type: 'separator' },
    { label: t('查找与替换…'), shortcut: 'Ctrl+F', run: () => editor.openSearch() },
    { type: 'separator' },
    { label: t('撤销'), shortcut: 'Ctrl+Z', run: () => runEditorCommand('undo') },
    { label: t('重做'), shortcut: 'Ctrl+Y', run: () => runEditorCommand('redo') },
    { label: t('全选'), shortcut: 'Ctrl+A', run: () => editor.command('selectAll') },
  ];
}

function previewRenderedText(): string {
  const clone = previewEl.cloneNode(true) as HTMLElement;
  for (const control of clone.querySelectorAll('.code-head, .heading-anchor')) control.remove();
  // biome-ignore lint/performance/useDomNodeTextContent: 需要保留可见块的换行排版
  return (clone.innerText ?? clone.textContent ?? '').trim();
}

async function renamePreviewImage(oldSrc: string): Promise<void> {
  const fileName = oldSrc.split(/[\\/]/u).pop() ?? oldSrc;
  const next = await imageRenameDialogBox.open(fileName);
  if (next === null) return;
  try {
    const newSrc = await imageTools.renameImage(oldSrc, next);
    if (newSrc === oldSrc) return;
    // oldSrc 来自预览的渲染 href（已百分号编码），Markdown 原文可能是原始写法，
    // 两种写法都替换；新引用按各自写法编码，避免含中文/空格的旧路径改名失败后引用残留。
    let decodedOld = oldSrc;
    try {
      decodedOld = decodeURIComponent(oldSrc);
    } catch {
      /* 保留原始写法 */
    }
    if (decodedOld !== oldSrc) editor.replaceAllText(decodedOld, newSrc);
    if (decodedOld !== oldSrc) editor.replaceAllText(oldSrc, encodeHref(newSrc));
    else editor.replaceAllText(oldSrc, newSrc);
    toast(t('图片已重命名为 {name}', { name: newSrc.split(/[\\/]/u).pop() ?? newSrc }), 'success');
  } catch (error) {
    toast(t('图片重命名失败：{error}', { error: errorMessage(error) }), 'error', 4200);
  }
}

function previewContextEntries(target: Element): ContextMenuEntry[] {
  const entries: ContextMenuEntry[] = [];
  const addSeparator = (): void => {
    const last = entries[entries.length - 1];
    if (last !== undefined && last.type !== 'separator') entries.push({ type: 'separator' });
  };

  const selection = selectionInside(previewEl);
  if (selection.trim() !== '') {
    entries.push(
      {
        label: t('复制选中文本'),
        shortcut: 'Ctrl+C',
        run: () => void copyTextToClipboard(selection),
      },
      {
        label: t('翻译选中文本…'),
        run: () => openTranslateDialog({ text: selection, allowApply: false }),
      },
    );
  }

  const anchor = target.closest<HTMLAnchorElement>('a[href]');
  if (anchor !== null) {
    addSeparator();
    if (anchor.classList.contains('wiki-link')) {
      const wikiTarget = anchor.dataset.wikiTarget ?? '';
      const wikiSection = anchor.dataset.wikiSection ?? '';
      if (wikiTarget !== '') {
        entries.push(
          {
            label: t('打开双链目标'),
            run: () => handleWikiLinkClick(wikiTarget, wikiSection),
          },
          {
            label: t('复制双链目标'),
            run: () => void copyTextToClipboard(wikiTarget, t('已复制双链目标')),
          },
        );
      }
    } else if (anchor.classList.contains('heading-anchor')) {
      entries.push({
        label: t('复制 Markdown 链接'),
        run: () =>
          void copyTextToClipboard(headingAnchorMarkdown(anchor), t('已复制 Markdown 链接')),
      });
    } else {
      const href = anchor.getAttribute('href') ?? '';
      if (href !== '') {
        if (isExternalHref(href)) {
          entries.push({ label: t('打开链接'), run: () => openPreviewLink(href) });
        }
        entries.push({
          label: t('复制链接地址'),
          run: () => void copyTextToClipboard(anchor.href || href),
        });
      }
    }
  }

  const image = target.closest<HTMLImageElement>('img');
  if (image !== null) {
    addSeparator();
    const markdownSrc = image.dataset.originalSrc ?? image.getAttribute('src') ?? image.src;
    const alt = image.alt.replace(/([\\[\]])/gu, '\\$1');
    entries.push(
      {
        label: t('查看大图'),
        run: () => imageTools.openLightbox(image.currentSrc || image.src, image.alt),
      },
      {
        label: t('复制图片地址'),
        run: () => void copyTextToClipboard(markdownSrc),
      },
      {
        label: t('复制图片 Markdown'),
        run: () => void copyTextToClipboard(`![${alt}](${markdownSrc})`),
      },
    );
    if (imageTools.canRenameImage(markdownSrc)) {
      entries.push({ label: t('重命名图片…'), run: () => void renamePreviewImage(markdownSrc) });
    }
  }

  const codeWrapper = target.closest<HTMLElement>('.code-block');
  const pre = target.closest('pre') ?? codeWrapper?.querySelector('pre') ?? null;
  if (pre !== null) {
    addSeparator();
    const code = pre.querySelector('code')?.textContent ?? pre.textContent ?? '';
    entries.push({ label: t('复制代码'), run: () => void copyTextToClipboard(code) });
  }

  if (entries.length === 0) {
    entries.push(
      {
        label: t('复制 Markdown 原文'),
        run: () => void copyTextToClipboard(editor.getValue()),
      },
      {
        label: t('复制渲染文本'),
        run: () => void copyTextToClipboard(previewRenderedText()),
      },
      { type: 'separator' },
      { label: t('导出独立 HTML…'), run: () => void exportDocument() },
    );
  }
  return entries;
}

function tabContextEntries(tabElement: HTMLElement): ContextMenuEntry[] {
  const tabId = tabElement.dataset.tabId ?? '';
  const index = tabs.findIndex((tab) => tab.id === tabId);
  if (index < 0) return globalContextEntries();
  const otherIds = tabs.filter((tab) => tab.id !== tabId).map((tab) => tab.id);
  const rightIds = tabs.slice(index + 1).map((tab) => tab.id);
  return [
    { label: t('新建标签页'), shortcut: 'Ctrl+T', run: () => void newFile() },
    { type: 'separator' },
    { label: t('关闭标签页'), shortcut: 'Ctrl+W', run: () => void closeTab(tabId) },
    {
      label: t('关闭其他标签页'),
      disabled: otherIds.length === 0,
      run: () => void closeTabs(otherIds, tabId),
    },
    {
      label: t('关闭右侧标签页'),
      disabled: rightIds.length === 0,
      run: () => void closeTabs(rightIds, tabId),
    },
  ];
}

/** 大纲/目录跳转：预览模式下直接滚动预览，避免操作被隐藏的编辑器 */
function jumpToOutlineItem(item: { id: string; offset: number }): void {
  outlineView.updateActive(item.offset);
  if (document.body.dataset.view === 'preview') {
    sync?.scrollPreviewToOffset(item.offset, 0);
  } else if (settings.syncScroll && sync !== null && document.body.dataset.view === 'split') {
    // 分栏同步开启时让编辑区和预览同时跳到标题：先把光标移到标题，
    // 由 CodeMirror 处理长文档虚拟行测量后的滚动定位，再按锚点对齐预览；
    // 期间忽略编辑器滚动触发的比例同步，避免预览被拉回比例位置。
    cancelCaretFollow();
    suppressEditorFollowBriefly();
    suppressCaretSync = true;
    editor.view.dispatch({ selection: { anchor: item.offset } });
    suppressCaretSync = false;
    editor.scrollToOffset(item.offset);
    sync.scrollPreviewToOffset(item.offset, 0);
    editor.focus();
  } else {
    editor.scrollToOffset(item.offset);
    editor.focus();
  }
  if (narrowLayout()) closeOutlineDrawer();
}

function outlineContextEntries(itemElement: HTMLElement): ContextMenuEntry[] {
  const id = itemElement.dataset.id ?? '';
  const item = outlineResult.flat.find((entry) => entry.id === id);
  if (item === undefined) return globalContextEntries();
  return [
    {
      label: t('跳转到标题'),
      run: () => jumpToOutlineItem(item),
    },
    { label: t('复制标题文字'), run: () => void copyTextToClipboard(item.text) },
    {
      label: t('复制标题链接'),
      run: () =>
        void copyTextToClipboard(
          markdownHeadingLink(item.text, item.id),
          t('已复制 Markdown 链接'),
        ),
    },
  ];
}

function globalContextEntries(): ContextMenuEntry[] {
  return [
    { label: t('新建标签页'), shortcut: 'Ctrl+T', run: () => void newFile() },
    { label: t('打开文件…'), shortcut: 'Ctrl+O', run: () => void openFile() },
    { label: t('保存'), shortcut: 'Ctrl+S', run: () => void saveFile() },
    { type: 'separator' },
    { label: t('查找与替换…'), shortcut: 'Ctrl+F', run: () => editor.openSearch() },
    { label: t('翻译…'), run: () => openTranslateDialog() },
    { type: 'separator' },
    { label: t('打开设置…'), shortcut: 'Ctrl+,', run: () => openSettings() },
    { label: t('命令面板…'), shortcut: 'Ctrl+Shift+P', run: () => commandPalette.open() },
  ];
}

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

function processorSettingsKey(): string {
  return [settings.gfm, settings.allowHtml, settings.math, settings.mermaid].join('|');
}

function processorPlugins() {
  return [
    ...(settings.gfm ? gfm() : []),
    taskSourceLines(),
    frontmatter(),
    container(),
    footnote(),
    headingIds(),
    toc(),
    ...(settings.math ? [math()] : []),
    ...(settings.mermaid ? [mermaid()] : []),
    wikilink(),
    blockAnchors(),
  ];
}

function buildProcessor(
  html: 'allow' | 'escape' = settings.allowHtml ? 'allow' : 'escape',
): Processor {
  return createProcessor({ html, plugins: processorPlugins() });
}

let safeProcessor: Processor | null = null;
let safeProcessorKey = '';

function ensureSafeProcessor(): Processor {
  const key = [settings.gfm, settings.math, settings.mermaid].join('|');
  if (safeProcessor !== null && key === safeProcessorKey) return safeProcessor;
  safeProcessor?.dispose();
  safeProcessor = buildProcessor('escape');
  safeProcessorKey = key;
  return safeProcessor;
}

function ensureProcessor(): Processor {
  const key = processorSettingsKey();
  if (processor !== null && key === processorKey) return processor;
  processor?.dispose();
  translatedProcessor?.dispose();
  translatedProcessor = null;
  translatedProcessorKey = '';
  processor = buildProcessor();
  processorKey = key;
  previousSource = null;
  return processor;
}

/** 译文渲染用独立 Processor，避免覆盖源码增量解析缓存的 incrementalState。 */
function ensureTranslatedProcessor(): Processor {
  const key = processorSettingsKey();
  if (translatedProcessor !== null && key === translatedProcessorKey) return translatedProcessor;
  translatedProcessor?.dispose();
  translatedProcessor = buildProcessor();
  translatedProcessorKey = key;
  return translatedProcessor;
}

/** 预览复选框 → 编辑器源码：只改同一行里的 `[ ]` / `[x]` 标记 */
function toggleTaskLine(lineNumber: number, checked: boolean): boolean {
  if (!requireLicense()) return false;
  const doc = editor.view.state.doc;
  if (lineNumber < 1 || lineNumber > doc.lines) return false;

  const line = doc.line(lineNumber);
  const match = /\[([ xX])\](?=[ \t]|$)/u.exec(line.text);
  if (match === null) return false;

  const next = checked ? 'x' : ' ';
  if (match[1] === next) return true;

  const from = line.from + (match.index ?? 0) + 1;
  editor.view.dispatch({ changes: { from, to: from + 1, insert: next } });
  return true;
}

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

/**
 * 内核抛出的错误按类型翻成界面文案。
 *
 * 内核的 message 是中文常量（例如「块嵌套超过上限 300」），直接塞进提示条会让
 * 英文界面夹一句中文，而且对用户没有解释价值。这里只认内核的错误家族。
 * S6 之后 `NestingLimitError` 不再只代表解析阶段：渲染侧的深度上限同样抛它
 * （`render/html.ts` 的 depth 护栏），并在入口处把调用栈溢出翻译成它，
 * 所以这条分支的文案不写「块级 / 解析」。`RangeError` 分支留给内核之外的
 * 递归爆栈（例如页面自己注册的渲染器），内核渲染路径已经不会再漏出裸 `RangeError`。
 */
function describeRenderError(error: unknown): string {
  if (error instanceof NestingLimitError) return t('文档嵌套过深，已停止渲染');
  if (error instanceof TokenizerStallError) return t('解析在这一行无法继续推进');
  if (error instanceof PluginShapeError) return t('某个插件返回了不符合约定的结果');
  if (error instanceof PluginConflictError) return t('插件之间发生冲突');
  if (error instanceof PluginMissingError) return t('引用的插件不存在');
  if (error instanceof MissingRendererError) return t('缺少对应节点的渲染器');
  if (error instanceof SanitizePolicyError) return t('安全策略拒绝了这份文档的写法');
  if (error instanceof RangeError) return t('文档嵌套过深，超出了运行栈上限');
  return errorMessage(error);
}

function renderNow(forceFull = false): void {
  const value = editor.getValue();
  const base = previousSource;
  let engine: Processor;
  let tree: Root;
  // 是否整棵重建预览：全量解析、强制刷新、或增量失败改走全量时都要整棵重建
  let rebuild = forceFull || base === null;

  try {
    engine = ensureProcessor();
    if (base === null || forceFull) {
      tree = engine.run(engine.parse(value));
    } else {
      try {
        tree = engine.run(engine.parseIncremental(value, editRange(base, value)));
      } catch {
        // 增量这条路这次不通（缓存被改动打散、定义集合变化后越界等）。
        // 立刻用全量顶上；下面会刷新 previousSource，所以**下一次输入仍然走增量**，
        // 不像原先那样一次失败就把整个会话永久降级成全量重解析。
        rebuild = true;
        tree = engine.run(engine.parse(value));
      }
    }
    previousSource = value;
  } catch (error) {
    // 连全量解析都失败：这一份源码对应的 AST 已经不可信，只有这种情况下才清掉缓存，
    // 让下一次输入从全量重新开始（成功后同样会自动恢复增量）。
    previousSource = null;
    showNotice(t('解析失败：{error}', { error: describeRenderError(error) }));
    toast(t('Markdown 解析失败，已保留上一次预览'), 'error', 4200);
    scheduleSession();
    statusBar.updateSaveState();
    return;
  }

  const translatedMode = previewTranslation.isTranslated();
  try {
    if (!translatedMode) {
      previewEl.removeAttribute('data-translated');
      if (rebuild) {
        const nodes = replacePreview(previewEl, engine.render(tree), previewPatchOptions());
        decoratePreviewNodes(nodes, previewOptions());
        enhanceTaskCheckboxes(previewEl, toggleTaskLine);
      } else {
        const { changed } = patchPreview(previewEl, engine.render(tree), previewPatchOptions());
        decoratePreviewNodes(changed, previewOptions());
        for (const node of changed) enhanceTaskCheckboxes(node, toggleTaskLine);
      }
    }

    anchors = blockAnchorsOf(tree);
    outlineResult = buildOutline(tree, 4);
    outlineView.render(outlineResult);
    frontmatterForm.render(value);
    knowledgePanel.update(value, currentPath);
    statusBar.updateStats(value);
    statusBar.updateEol(value);
    statusBar.updateEmpty(value);
    outlineView.updateActive(editor.getCursor());
    notice.hidden = true;
    if (translatedMode) previewTranslation.onSourceChanged(value);
  } catch (error) {
    // 解析与 transform 都成功了，失败出在渲染或界面同步：AST 与源码缓存依然可用，
    // 所以这里**不动 previousSource**，下一次输入照常走增量，逐键延迟不会被抬上去。
    showNotice(t('预览更新失败：{error}', { error: describeRenderError(error) }));
    toast(t('预览更新失败，已保留上一次预览'), 'error', 4200);
  }

  scheduleSession();
  statusBar.updateSaveState();
}

function scheduleRender(): void {
  if (renderTimer !== 0) clearTimeout(renderTimer);
  renderTimer = window.setTimeout(() => {
    renderTimer = 0;
    renderNow();
  }, 70);
}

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
  syncSettingsUI();
  syncMenuChecks();
}

function toggleGfmSetting(): void {
  settings.gfm = !settings.gfm;
  persistSettings();
  syncSettingsUI();
  syncMenuChecks();
  renderNow();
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

/* ---------------- 视图与布局 ---------------- */

function setView(mode: ViewMode, persist = true): void {
  sync?.cancelFollow();
  const previous = document.body.dataset.view as ViewMode | undefined;
  // 切换视图时把当前阅读位置换算成源码偏移，在新视图显示后恢复。
  // 隐藏的编辑器或预览没有布局尺寸，不能直接复用滚动像素值。
  let positionOffset: number | null = null;
  if (previous === 'edit' && (mode === 'preview' || mode === 'split')) {
    positionOffset = editor.getVisibleOffset(REFERENCE_FRACTION);
  } else if (previous === 'preview' && (mode === 'edit' || mode === 'split')) {
    positionOffset = sync?.previewOffsetAtReference() ?? null;
  }
  settings.view = mode;
  document.body.dataset.view = mode;
  for (const button of viewButtons) {
    const active = button.dataset.view === mode;
    button.classList.toggle('active', active);
    button.setAttribute('aria-selected', String(active));
    button.tabIndex = active ? 0 : -1;
  }
  if (positionOffset !== null) {
    if (previous === 'edit') sync?.scrollPreviewToOffset(positionOffset);
    else if (previous === 'preview') sync?.scrollEditorToOffset(positionOffset);
  }
  if (persist) persistSettings();
  syncMenuChecks();
}

function outlineVisible(): boolean {
  if (narrowLayout()) {
    return settings.outline && document.body.classList.contains('outline-open');
  }
  return settings.outline;
}

function syncOutlineToggle(): void {
  const visible = outlineVisible();
  outlineToggle.setAttribute('aria-pressed', String(visible));
  outlineToggle.classList.toggle('active', visible);
}

function applyOutlineSetting(): void {
  document.documentElement.dataset.outline = settings.outline ? 'on' : 'off';
  if (!settings.outline) closeOutlineDrawer();
  syncOutlineToggle();
}

function applyFocusMode(): void {
  document.documentElement.dataset.focus = settings.focusMode ? 'on' : 'off';
  focusExit.hidden = !settings.focusMode;
  if (settings.focusMode) closeOutlineDrawer();
}

function toggleFocusMode(): void {
  settings.focusMode = !settings.focusMode;
  persistSettings();
  applyFocusMode();
  syncSettingsUI();
  syncMenuChecks();
  toast(t(settings.focusMode ? '已进入专注模式' : '已退出专注模式'), 'info', 1600);
}

function narrowLayout(): boolean {
  return window.matchMedia('(max-width: 980px)').matches;
}

function closeOutlineDrawer(): void {
  document.body.classList.remove('outline-open');
  outlineBackdrop.hidden = true;
  syncOutlineToggle();
}

function toggleOutlineDrawer(): void {
  if (!narrowLayout()) {
    settings.outline = !settings.outline;
    persistSettings();
    applyOutlineSetting();
    syncSettingsUI();
    syncMenuChecks();
    return;
  }
  if (!settings.outline) {
    settings.outline = true;
    persistSettings();
    applyOutlineSetting();
    syncSettingsUI();
    syncMenuChecks();
  }
  const open = !document.body.classList.contains('outline-open');
  document.body.classList.toggle('outline-open', open);
  outlineBackdrop.hidden = !open;
  syncOutlineToggle();
}

function renderThemeButton(): void {
  themeButton.innerHTML = icon(theme === 'dark' ? 'moon' : 'sun');
  const action = t(theme === 'dark' ? '切换到浅色模式' : '切换到深色模式');
  themeButton.title = action;
  themeButton.setAttribute('aria-label', action);
}

function updateThemeButton(): void {
  /* 跟随系统时传 null，解除窗口主题锁定，让系统深浅色变化能继续生效 */
  void desktopSetWindowTheme(settings.theme === 'system' ? null : theme);
  renderThemeButton();
}

/** 系统模式下以窗口实际主题为准，避免 WebView2 被上一次显式主题锁定 */
async function syncSystemTone(): Promise<void> {
  if (!inDesktop() || settings.theme !== 'system') return;
  await desktopSetWindowTheme(null);
  const tone = await desktopWindowTheme();
  if (tone === null || tone === theme) return;
  theme = tone;
  applyTone(tone);
  renderThemeButton();
  renderNow(true);
}

/** 标题栏按钮只在浅色 / 深色之间切换，具体配色仍由设置里的主题决定 */
function toggleTone(): void {
  const next: ThemeMode = resolvedTheme(settings.theme) === 'dark' ? 'light' : 'dark';
  settings.theme = next;
  persistSettings();
  theme = applyTheme(settings.theme);
  updateThemeButton();
  syncSettingsUI();
  syncMenuChecks();
  renderNow(true);
}

/* ---------------- 设置 ---------------- */

function setSetting(key: keyof Settings, value: unknown): void {
  (settings as unknown as Record<string, unknown>)[key] = value;
}

function settingDisplay(key: keyof Settings, value: unknown): string {
  if (key === 'editorFontSize' || key === 'readingFontSize') return `${String(value)}px`;
  if (key === 'editorLineHeight' || key === 'readingLineHeight') return Number(value).toFixed(2);
  if (key === 'readingWidth') return `${String(value)}rem`;
  return String(value);
}

function applySettingChange(key: keyof Settings): void {
  persistSettings();
  switch (key) {
    case 'theme':
      theme = applyTheme(settings.theme);
      updateThemeButton();
      void syncSystemTone();
      renderNow(true);
      break;
    case 'gfm':
    case 'allowHtml':
    case 'math':
    case 'mermaid':
      renderNow();
      break;
    case 'blockRemoteContent':
      renderNow(true);
      break;
    case 'outline':
      applyOutlineSetting();
      break;
    case 'focusMode':
      applyFocusMode();
      break;
    case 'alwaysOnTop':
      if (inDesktop()) void desktopSetAlwaysOnTop(settings.alwaysOnTop);
      break;
    case 'lineNumbers':
      editor.setLineNumbers(settings.lineNumbers);
      break;
    case 'spellcheck':
      editor.setSpellcheck(settings.spellcheck);
      break;
    case 'snippets':
      editor.setSnippets(settings.snippets);
      break;
    case 'lintHints':
      editor.setLintHints(settings.lintHints);
      break;
    case 'autosave':
      if (settings.autosave) {
        if (dirty) autosave.schedule();
      } else autosave.cancel();
      break;
    case 'checkUpdates':
      if (settings.checkUpdates) void autoCheckUpdates();
      break;
    case 'view':
      setView(settings.view, false);
      break;
    case 'editorFontSize':
    case 'editorLineHeight':
    case 'readingWidth':
    case 'readingFontSize':
    case 'readingLineHeight':
      applyAppearance(settings);
      break;
    case 'customCss':
      applyAppearance(settings);
      break;
    case 'splitRatio':
      document.documentElement.style.setProperty('--split-left', `${settings.splitRatio * 100}%`);
      break;
    case 'outlineWidth':
      applyAppearance(settings);
      break;
    case 'writingGoal':
      statusBar.updateStats(editor.getValue());
      break;
    case 'syncScroll':
      break;
    case 'language':
      setUiLanguage(resolveUiLanguage(settings.language));
      translateStaticDom();
      if (inDesktop()) void desktopSetUiLanguage(uiLanguage());
      syncSpeechUi(speech.state());
      editor.syncLanguage();
      updateFileName();
      updateBadges();
      renderThemeButton();
      previewTranslation.syncTarget(currentTargetLanguage(), false);
      statusBar.updateStats(editor.getValue());
      renderNow(true);
      break;
  }
  syncSettingsUI();
  syncMenuChecks();
  updateBadges();
}

/**
 * 「允许原始 HTML」是安全边界开关：开启后文档里的 HTML 原样进入预览 DOM，
 * 内联事件处理器属性（onerror / onload / ontoggle）就成了脚本执行点，
 * 而这份设置会写进 localStorage 永久生效。所以开启必须过一次确认，
 * 取消时设置、存储、菜单 aria-checked、复选框都不留痕迹；关闭不需要确认。
 *
 * 视图菜单与设置面板复选框是两个独立入口，都走这里，避免只堵住一半。
 */
async function setAllowHtml(next: boolean): Promise<void> {
  if (next && !settings.allowHtml) {
    // 同一个文档不能叠两个 showModal 对话框：设置面板开着时先让位给确认框
    const reopenSettings = settingsDialog.open;
    if (reopenSettings) settingsDialog.close();
    const ok = await confirmPrompt.ask(
      t(
        '开启后，文档中的 HTML 会原样进入预览，包括 onerror 这类事件处理器属性。恶意文档可以借此在本机执行脚本，请只在处理你自己信任的文档时开启。',
      ),
      t('仍要开启'),
      t('允许原始 HTML'),
    );
    if (reopenSettings) settingsDialog.showModal();
    if (!ok) {
      // 复选框与菜单勾回到原状态，localStorage 不动
      syncSettingsUI();
      syncMenuChecks();
      return;
    }
  }
  settings.allowHtml = next;
  persistSettings();
  syncSettingsUI();
  syncMenuChecks();
  renderNow();
}

function refreshCustomCssStatus(): void {
  const result = sanitizeCustomCss(settings.customCss);
  if (settings.customCss.trim() !== '' && result.removed > 0) {
    customCssStatus.textContent = t('已移除 {count} 处不安全的 @import 或外部 url()', {
      count: result.removed,
    });
    customCssStatus.dataset.tone = 'warning';
    customCssStatus.hidden = false;
    return;
  }
  customCssStatus.textContent = '';
  customCssStatus.hidden = true;
  delete customCssStatus.dataset.tone;
}

function syncSettingsUI(): void {
  for (const input of settingInputs) {
    const key = input.dataset.setting as keyof Settings | undefined;
    if (key === undefined) continue;
    const value = settings[key];
    if (input instanceof HTMLInputElement && input.type === 'checkbox')
      input.checked = Boolean(value);
    else input.value = String(value);
    const output = document.querySelector<HTMLOutputElement>(
      `output[data-output-for="${input.id}"]`,
    );
    if (output !== null) output.textContent = settingDisplay(key, value);
  }
  for (const input of translateSettingInputs) {
    const key = input.dataset.translateSetting;
    if (!isTranslateSettingKey(key)) continue;
    input.value = settings[key];
  }
  for (const button of themeChoices) {
    const active = button.dataset.themeChoice === settings.theme;
    button.classList.toggle('active', active);
    button.setAttribute('aria-checked', String(active));
  }
  for (const button of document.querySelectorAll<HTMLButtonElement>(
    '#language-switch [data-language]',
  )) {
    const active = button.dataset.language === settings.language;
    button.classList.toggle('active', active);
    button.setAttribute('aria-checked', String(active));
  }
  translateSettingsController?.refresh();
  updateBadges();
  refreshCustomCssStatus();
  licensePanel?.syncUI();
  syncUpdateUI();
}

function syncMenuChecks(): void {
  const values: Record<ToggleId, boolean> = {
    outline: settings.outline,
    sync: settings.syncScroll,
    focus: settings.focusMode,
    gfm: settings.gfm,
    'allow-html': settings.allowHtml,
    math: settings.math,
    mermaid: settings.mermaid,
  };
  for (const id of TOGGLE_IDS) {
    const checked = String(values[id]);
    for (const row of menubar.querySelectorAll<HTMLElement>(`[data-menu-check="${id}"]`)) {
      row.dataset.checked = checked;
      row.setAttribute('aria-checked', checked);
    }
  }
  for (const row of menubar.querySelectorAll<HTMLElement>('[data-menu-view]')) {
    const active = String(row.dataset.menuView === settings.view);
    row.dataset.active = active;
    row.setAttribute('aria-checked', active);
  }
}

/* ---------------- 应用菜单 ---------------- */

function openSettings(tab?: string): void {
  if (tab !== undefined) settingsNav?.activate(tab);
  syncSettingsUI();
  if (!settingsDialog.open) settingsDialog.showModal();
}

function applyAllSettings(): void {
  setUiLanguage(resolveUiLanguage(settings.language));
  translateStaticDom();
  if (inDesktop()) void desktopSetUiLanguage(uiLanguage());
  editor.syncLanguage();
  theme = applyTheme(settings.theme);
  applyAppearance(settings);
  applyOutlineSetting();
  applyFocusMode();
  if (inDesktop()) void desktopSetAlwaysOnTop(settings.alwaysOnTop);
  editor.setLineNumbers(settings.lineNumbers);
  editor.setSpellcheck(settings.spellcheck);
  editor.setSnippets(settings.snippets);
  editor.setLintHints(settings.lintHints);
  if (!settings.autosave) autosave.cancel();
  updateThemeButton();
  setView(settings.view, false);
  sidebarResize.syncBounds();
  syncSettingsUI();
  syncMenuChecks();
  previewTranslation.syncTarget(currentTargetLanguage(), false);
}

/* ---------------- 文档与文件 ---------------- */

function cancelTimers(): void {
  if (renderTimer !== 0) {
    clearTimeout(renderTimer);
    renderTimer = 0;
  }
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
  previousSource = null;
  updateFileName();
  renderNow();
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

async function newFile(): Promise<void> {
  if (!requireLicense()) return;
  closePopovers();
  await showDocument('未命名.md', '', null, null);
}

function templateDocumentBaseName(title: string, templateName: string): string {
  const raw = title.trim() || templateName;
  return (
    raw
      .trim()
      .replace(/[\\/:*?"<>|\s]+/gu, '-')
      .replace(/^-+|-+$/gu, '')
      .slice(0, 60) || '未命名'
  );
}

function createDocumentFromTemplate(template: DocTemplate, content: string, title: string): void {
  if (!requireLicense()) return;
  const fileName = `${templateDocumentBaseName(title, template.name)}.md`;
  void showDocument(fileName, content, null, null, false).then(() => {
    toast(t('已根据模板新建文档'), 'success');
  });
}

async function loadSample(): Promise<void> {
  if (!requireLicense()) return;
  await showDocument('未命名.md', sampleDocument(), null, null);
  toast(t('已载入示例文档'), 'success');
}

function openFilePicker():
  | ((options?: {
      multiple?: boolean;
      types?: { description?: string; accept: Record<string, string[]> }[];
    }) => Promise<FileSystemFileHandle[]>)
  | null {
  const picker = (
    window as unknown as {
      showOpenFilePicker?: (options?: {
        multiple?: boolean;
        types?: { description?: string; accept: Record<string, string[]> }[];
      }) => Promise<FileSystemFileHandle[]>;
    }
  ).showOpenFilePicker;
  return typeof picker === 'function' ? picker.bind(window) : null;
}

function saveFilePicker():
  | ((options?: {
      suggestedName?: string;
      types?: { description?: string; accept: Record<string, string[]> }[];
    }) => Promise<FileSystemFileHandle>)
  | null {
  const picker = (
    window as unknown as {
      showSaveFilePicker?: (options?: {
        suggestedName?: string;
        types?: { description?: string; accept: Record<string, string[]> }[];
      }) => Promise<FileSystemFileHandle>;
    }
  ).showSaveFilePicker;
  return typeof picker === 'function' ? picker.bind(window) : null;
}

async function writeHandle(handle: FileSystemFileHandle, contents: string): Promise<void> {
  const writable = await handle.createWritable();
  await writable.write(contents);
  await writable.close();
}

async function openBrowserFile(): Promise<void> {
  const picker = openFilePicker();
  if (picker !== null) {
    const handles = await picker({
      multiple: false,
      types: [
        {
          description: 'Markdown',
          accept: {
            'text/markdown': ['.md', '.markdown', '.mdx'],
            'text/plain': ['.txt'],
          },
        },
      ],
    });
    const handle = handles[0];
    if (handle === undefined) return;
    const file = await handle.getFile();
    const contents = await file.text();
    await showDocument(handle.name, contents, null, handle);
    toast(t('已打开 {name}', { name: handle.name }), 'success');
    return;
  }

  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.md,.markdown,.mdx,.txt,text/markdown,text/plain';
  const file = await new Promise<File | null>((resolve) => {
    input.addEventListener('change', () => resolve(input.files?.[0] ?? null), { once: true });
    input.addEventListener('cancel', () => resolve(null), { once: true });
    input.click();
  });
  input.remove();
  if (file === null) return;
  const contents = await file.text();
  await showDocument(file.name, contents, null, null, true);
  toast(t('已打开 {name}', { name: file.name }), 'success');
}

async function openDroppedFile(file: File): Promise<void> {
  try {
    const contents = await file.text();
    await showDocument(file.name, contents, null, null, true);
    toast(t('已打开 {name}', { name: file.name }), 'success');
  } catch (error) {
    toast(t('打开失败：{error}', { error: errorMessage(error) }), 'error', 4200);
  }
}

async function openFile(): Promise<void> {
  closePopovers();
  try {
    if (inDesktop()) {
      const file = await desktopOpen();
      if (file === null) return;
      await showDocument(file.name, file.contents, file.path, null);
      recentFiles = addRecent({ path: file.path, name: file.name });
      renderRecentList(recentList, recentFiles, inDesktop());
      toast(t('已打开 {name}', { name: file.name }), 'success');
    } else {
      await openBrowserFile();
    }
  } catch (error) {
    if (isAbort(error)) return;
    toast(t('打开失败：{error}', { error: errorMessage(error) }), 'error', 4200);
  }
}

async function openPath(path: string): Promise<void> {
  if (!inDesktop()) {
    toast(t('浏览器模式无法按路径重新打开文件'), 'warning');
    return;
  }
  try {
    const file = await desktopRead(path);
    await showDocument(file.name, file.contents, file.path, null);
    if (inDesktop() && currentPath !== null) void externalWatch?.noteSaved(currentPath);
    workspaceController?.setActiveFile(file.path);
    recentFiles = addRecent({ path: file.path, name: file.name });
    renderRecentList(recentList, recentFiles, inDesktop());
    toast(t('已打开 {name}', { name: file.name }), 'success');
  } catch (error) {
    toast(t('打开失败：{error}', { error: errorMessage(error) }), 'error', 4200);
  }
}

function rememberRecent(path: string, name: string): void {
  if (!inDesktop()) return;
  recentFiles = addRecent({ path, name });
  renderRecentList(recentList, recentFiles, inDesktop());
}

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
        previousSource = null;
        tab.contents = file.contents;
        tab.dirty = false;
        tab.editorState = undefined;
        updateFileName();
        renderNow();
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
  if (inDesktop() && workspaceController?.root() != null) void refreshKnowledgeIndex();
}

function scheduleKnowledgeRefresh(): void {
  if (knowledgeRefreshTimer !== 0) clearTimeout(knowledgeRefreshTimer);
  knowledgeRefreshTimer = window.setTimeout(() => {
    knowledgeRefreshTimer = 0;
    void refreshKnowledgeIndex();
  }, 400);
}

async function refreshKnowledgeIndex(): Promise<void> {
  const root = workspaceController?.root() ?? null;
  if (!inDesktop() || root === null) {
    knowledgeToken += 1;
    knowledgeRoot = null;
    knowledgeIndex = null;
    knowledgePanel.setIndex(null);
    return;
  }
  const token = ++knowledgeToken;
  knowledgeRoot = root;
  try {
    const entries = await desktopWorkspaceKnowledge(root);
    if (
      token !== knowledgeToken ||
      knowledgeRoot !== root ||
      workspaceController?.root() !== root
    ) {
      return;
    }
    knowledgeIndex = createKnowledgeIndex(entries, root);
    knowledgePanel.setIndex(knowledgeIndex);
  } catch {
    if (token !== knowledgeToken || knowledgeRoot !== root) return;
    knowledgeIndex = null;
    knowledgePanel.setIndex(null);
  }
}

async function openKnowledgeGraph(): Promise<void> {
  if (!inDesktop()) {
    toast(t('知识关系图仅在桌面端可用'), 'info', 3200);
    return;
  }
  const root = workspaceController?.root() ?? null;
  if (root === null) {
    toast(t('请先打开工作区文件夹'), 'info', 3200);
    return;
  }
  if (knowledgeIndex === null || knowledgeRoot !== root) {
    await refreshKnowledgeIndex();
  }
  knowledgeGraphDialogBox.open(knowledgeIndex, currentPath);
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
  onChanged: () => void refreshKnowledgeIndex(),
  notify: (message, kind) => toast(message, kind ?? 'info', kind === 'error' ? 4200 : 2400),
});

/** 打开工作区后确保大纲面板可见，并同步相关设置与菜单勾选。 */
function ensureOutlineVisible(): void {
  if (settings.outline) return;
  settings.outline = true;
  persistSettings();
  applyOutlineSetting();
  syncSettingsUI();
  syncMenuChecks();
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
    scheduleKnowledgeRefresh();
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

async function exportDocument(
  config: ExportDialogConfig = { templateId: 'default', layout: {} },
): Promise<void> {
  if (!requireLicense()) return;
  const name = exportFileName(fileName);
  const title = fileName.replace(/\.(md|markdown|mdx|txt)$/iu, '');
  // 懒渲染下屏幕外的图表可能还没生成 SVG，导出前先补齐
  await renderAllMermaid(previewEl, previewOptions());
  const html = await standaloneHtml(
    title === '' ? t('未命名') : title,
    previewEl,
    imageTools.resolveExportImage,
    config.templateId,
    config.layout,
    exportLanguage(),
  );
  try {
    if (inDesktop()) {
      const target = await desktopSave(null, html, name, HTML_FILTER);
      if (target !== null) toast(t('已导出 {name}', { name: nameOf(target) }), 'success');
    } else {
      downloadFile(name, html, 'text/html');
      toast(t('已导出 HTML'), 'success');
    }
  } catch (error) {
    if (!isAbort(error))
      toast(t('导出失败：{error}', { error: errorMessage(error) }), 'error', 4200);
  }
}

function documentBaseName(): string {
  const base = fileName.replace(/\.(md|markdown|mdx|txt)$/iu, '');
  return base === '' ? t('未命名') : base;
}

async function exportWord(): Promise<void> {
  if (!requireLicense()) return;
  try {
    await renderAllMermaid(previewEl, previewOptions());
    const base = documentBaseName();
    const bytes = buildDocx(previewEl, base);
    if (inDesktop()) {
      const target = await desktopSaveDocument(`${base}.docx`, bytes, 'docx');
      if (target !== null) toast(t('已导出 {name}', { name: nameOf(target) }), 'success');
    } else {
      downloadBinaryFile(
        `${base}.docx`,
        bytes,
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      );
      toast(t('已导出 Word 文档'), 'success');
    }
  } catch (error) {
    if (!isAbort(error))
      toast(t('导出失败：{error}', { error: errorMessage(error) }), 'error', 4200);
  }
}

async function exportEpub(): Promise<void> {
  if (!requireLicense()) return;
  try {
    await renderAllMermaid(previewEl, previewOptions());
    const base = documentBaseName();
    const bytes = await buildEpub(previewEl, base, {
      resolveImage: imageTools.resolveExportImage,
      lang: exportLanguage(),
    });
    if (inDesktop()) {
      const target = await desktopSaveDocument(`${base}.epub`, bytes, 'epub');
      if (target !== null) toast(t('已导出 {name}', { name: nameOf(target) }), 'success');
    } else {
      downloadBinaryFile(`${base}.epub`, bytes, 'application/epub+zip');
      toast(t('已导出 EPUB'), 'success');
    }
  } catch (error) {
    if (!isAbort(error))
      toast(t('导出失败：{error}', { error: errorMessage(error) }), 'error', 4200);
  }
}

function normalizePathForCompare(path: string): string {
  return path.replace(/\\/gu, '/').replace(/\/+$/u, '').toLowerCase();
}

async function buildStandaloneFromMarkdown(markdown: string, name: string): Promise<string> {
  const container = document.createElement('div');
  container.className = 'markdown-body';
  container.innerHTML = renderMarkdownFragment(markdown);
  const options: PreviewOptions = {
    theme,
    math: settings.math,
    mermaid: settings.mermaid,
  };
  decoratePreviewNodes([container], options);
  await renderAllMermaid(container, options);
  const title = name.replace(/\.(md|markdown|mdx|txt)$/iu, '');
  return standaloneHtml(
    title === '' ? t('未命名') : title,
    container,
    undefined,
    'default',
    {},
    exportLanguage(),
  );
}

function batchExportWorkspace(): void {
  if (!requireLicense()) return;
  if (!inDesktop()) {
    toast(t('批量导出仅在桌面端可用'), 'warning', 3200);
    return;
  }
  const sourceRoot = workspaceController?.root() ?? null;
  if (sourceRoot === null) {
    toast(t('请先打开工作区文件夹'), 'warning', 3200);
    return;
  }
  batchExportDialogBox.open();
}

async function runBatchExport(format: BatchExportFormat): Promise<void> {
  const sourceRoot = workspaceController?.root() ?? null;
  if (sourceRoot === null) {
    toast(t('请先打开工作区文件夹'), 'warning', 3200);
    return;
  }
  try {
    const destDir = await desktopPickFolder();
    if (destDir === null) return;
    if (normalizePathForCompare(destDir) === normalizePathForCompare(sourceRoot)) {
      toast(t('输出文件夹不能与工作区相同'), 'warning', 3200);
      return;
    }
    const result = await exportBatchWorkspace({
      sourceRoot,
      destDir,
      format,
      listFiles: desktopListWorkspace,
      renderHtml: async (file) => {
        const doc = await desktopRead(file);
        return buildStandaloneFromMarkdown(doc.contents, doc.name);
      },
      writeText: desktopWriteText,
      htmlToPdf: desktopHtmlToPdf,
    });
    toast(
      t('已导出 {html} 个 HTML、{pdf} 个 PDF', { html: result.html, pdf: result.pdf }),
      'success',
    );
    if (result.failed.length > 0) {
      toast(t('{count} 个文件导出失败', { count: result.failed.length }), 'warning', 4200);
    }
  } catch (error) {
    toast(t('批量导出失败：{error}', { error: errorMessage(error) }), 'error', 4200);
  }
}

const SITE_IMAGE_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
  avif: 'image/avif',
  ico: 'image/x-icon',
};

const SITE_TRAVERSAL = /(?:^|[/\\])\.\.(?:[/\\]|$)/u;

function siteImageMime(path: string): string {
  const extension = path.split('.').pop()?.toLowerCase() ?? '';
  return SITE_IMAGE_MIME[extension] ?? 'application/octet-stream';
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

async function resolveSiteImage(sourceFilePath: string, src: string): Promise<string | null> {
  const raw = src.trim();
  if (raw === '' || raw.startsWith('#')) return null;
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/iu.test(raw)) return null;
  if (/^[\\/]/u.test(raw) || SITE_TRAVERSAL.test(raw)) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return null;
  }
  if (decoded === '' || decoded.startsWith('#')) return null;
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/iu.test(decoded)) return null;
  if (/^[\\/]/u.test(decoded) || SITE_TRAVERSAL.test(decoded)) return null;
  const path = joinPath(directoryOf(sourceFilePath), decoded);
  try {
    const bytes = await desktopReadBinary(path);
    return `data:${siteImageMime(path)};base64,${bytesToBase64(bytes)}`;
  } catch {
    return null;
  }
}

function staticSiteEntries(root: string, knowledge: WorkspaceKnowledge): StaticSiteEntry[] {
  const entries: StaticSiteEntry[] = [];
  for (const entry of knowledge.entries) {
    const relative = relativeToRoot(root, entry.path);
    if (relative === null) continue;
    const fallback = nameOf(entry.path).replace(/\.(?:md|markdown|mdx|txt)$/iu, '') || t('未命名');
    entries.push({
      path: entry.path,
      relative,
      htmlRelative: staticPageHtmlRelative(relative),
      title: entry.title.trim() || fallback,
    });
  }
  return entries;
}

function buildSiteHomeHtml(config: StaticSiteConfig, pages: readonly StaticSiteEntry[]): string {
  const title = config.siteTitle.trim() || t('我的文档站点');
  const items = [...pages]
    .map(
      (page) =>
        `<li><a href="${escapeHtml(relativeSiteLink('index.html', page.htmlRelative))}">${escapeHtml(page.title)}</a></li>`,
    )
    .join('\n');
  const bodyHtml = `<main class="site-index">\n<h1>${escapeHtml(title)}</h1>\n<ul>\n${items}\n</ul>\n</main>`;
  const templateCss = findExportTemplate(config.templateId)?.css ?? '';
  const siteCss = `${templateCss}\n.site-index ul{list-style:none;padding:0}.site-index li{margin:.5em 0;padding-bottom:.5em;border-bottom:1px solid var(--line)}.site-index a{border:0;font-weight:600}`;
  return buildExportDocument(title, bodyHtml, siteCss, config.layout, exportLanguage());
}

async function renderMarkdownForSite(
  root: string,
  knowledge: WorkspaceKnowledge | null,
  sourcePath: string,
  markdown: string,
  title: string,
  config: StaticSiteConfig,
): Promise<string> {
  const container = document.createElement('div');
  container.className = 'markdown-body';
  container.innerHTML = renderMarkdownFragment(markdown);
  const options: PreviewOptions = {
    theme,
    math: settings.math,
    mermaid: settings.mermaid,
  };
  decoratePreviewNodes([container], options);
  await renderAllMermaid(container, options);
  if (knowledge !== null) {
    for (const anchor of [...container.querySelectorAll<HTMLAnchorElement>('a.wiki-link')]) {
      const target = anchor.dataset.wikiTarget ?? '';
      const section = anchor.dataset.wikiSection ?? '';
      const href = rewriteWikiLinkHref(knowledge, root, sourcePath, target, section);
      if (href !== null) {
        anchor.setAttribute('href', href);
        delete anchor.dataset.wikiTarget;
        delete anchor.dataset.wikiSection;
      } else {
        const span = document.createElement('span');
        span.className = 'wiki-link unresolved';
        span.textContent = anchor.textContent ?? '';
        anchor.replaceWith(span);
      }
    }
  }
  return standaloneHtml(
    title,
    container,
    (src) => resolveSiteImage(sourcePath, src),
    config.templateId,
    config.layout,
    exportLanguage(),
  );
}

async function buildSiteIntoDirectory(
  root: string,
  destDir: string,
  config: StaticSiteConfig,
  knowledge: WorkspaceKnowledge,
): Promise<StaticSitePagesResult> {
  const entries = staticSiteEntries(root, knowledge);
  return buildStaticSite({
    entries,
    destDir,
    includeHome: config.includeHome,
    writeText: desktopWriteText,
    renderPage: async (entry) => {
      const doc = await desktopRead(entry.path);
      return renderMarkdownForSite(root, knowledge, entry.path, doc.contents, entry.title, config);
    },
    renderHome: async (pages) => buildSiteHomeHtml(config, pages),
  });
}

function workspaceFolderName(root: string): string {
  return nameOf(root.replace(/[\\/]+$/u, '')) || root;
}

async function exportStaticSiteFlow(): Promise<void> {
  if (!requireLicense()) return;
  if (!inDesktop()) {
    toast(t('静态站点导出仅在桌面端可用'), 'warning', 3200);
    return;
  }
  const root = workspaceController?.root() ?? null;
  if (root === null) {
    toast(t('请先打开工作区文件夹'), 'warning', 3200);
    return;
  }
  if (knowledgeIndex === null || knowledgeRoot !== root) await refreshKnowledgeIndex();
  if (knowledgeIndex === null || knowledgeRoot !== root) {
    toast(t('导出静态站点失败：{error}', { error: t('无法读取工作区文档列表') }), 'error', 4200);
    return;
  }
  staticSiteDialogBox.open(workspaceFolderName(root));
}

async function runStaticSiteExport(config: StaticSiteConfig): Promise<void> {
  const root = workspaceController?.root() ?? null;
  if (root === null) {
    toast(t('请先打开工作区文件夹'), 'warning', 3200);
    return;
  }
  const knowledge = knowledgeIndex;
  if (knowledge === null || knowledgeRoot !== root) {
    toast(t('导出静态站点失败：{error}', { error: t('无法读取工作区文档列表') }), 'error', 4200);
    return;
  }
  try {
    const destDir = await desktopPickFolder();
    if (destDir === null) return;
    if (isPathSameOrInside(destDir, root)) {
      toast(t('输出文件夹不能与工作区相同或位于工作区内'), 'warning', 3200);
      return;
    }
    const result = await buildSiteIntoDirectory(root, destDir, config, knowledge);
    toast(t('已生成静态站点：{pages} 个页面', { pages: result.pages }), 'success');
    if (result.failed.length > 0) {
      toast(t('{count} 个页面生成失败', { count: result.failed.length }), 'warning', 4200);
    }
  } catch (error) {
    toast(t('导出静态站点失败：{error}', { error: errorMessage(error) }), 'error', 4200);
  }
}

async function startLanShareFlow(): Promise<void> {
  if (!requireLicense()) return;
  if (!inDesktop()) {
    toast(t('局域网分享仅在桌面端可用'), 'warning', 3200);
    return;
  }
  const root = workspaceController?.root() ?? null;
  if (root === null) {
    toast(t('请先打开工作区文件夹'), 'warning', 3200);
    return;
  }
  const token = ++lanShareToken;
  lanShareDialogBox.open();
  lanShareDialogBox.setGenerating();
  try {
    if (knowledgeIndex === null || knowledgeRoot !== root) await refreshKnowledgeIndex();
    if (token !== lanShareToken) return;
    const knowledge = knowledgeIndex;
    if (knowledge === null || knowledgeRoot !== root) {
      throw new Error(t('无法读取工作区文档列表'));
    }
    const tempDir = await desktopCreateShareTempDir();
    if (token !== lanShareToken) return;
    const config: StaticSiteConfig = {
      siteTitle: workspaceFolderName(root),
      templateId: 'default',
      layout: { includeToc: true, paper: 'a4', header: '', footer: '' },
      includeHome: true,
    };
    await buildSiteIntoDirectory(root, tempDir, config, knowledge);
    if (token !== lanShareToken) return;
    const info = await desktopStartLanShare(tempDir);
    if (token !== lanShareToken) {
      await desktopStopLanShare().catch(() => undefined);
      return;
    }
    lanShareDialogBox.setInfo(info);
  } catch (error) {
    if (token !== lanShareToken) return;
    const message = errorMessage(error);
    lanShareDialogBox.setError(t('启动局域网分享失败：{error}', { error: message }));
    toast(t('启动局域网分享失败：{error}', { error: message }), 'error', 4200);
  }
}

async function exportBilingual(): Promise<void> {
  if (!requireLicense()) return;
  const current = previewTranslation.currentTranslation();
  if (current === null) {
    toast(t('请先在预览区切换到「译文」生成翻译后再导出'), 'info');
    return;
  }
  try {
    // 与独立 HTML 导出走同一条增强管线：公式、Mermaid 图表与本地图片都要处理，
    // 不能把内核原始 HTML 直接塞进导出文件（否则公式/图表显示源码、本地图片失联）。
    const options: PreviewOptions = {
      theme,
      math: settings.math,
      mermaid: settings.mermaid,
    };
    const originalContainer = document.createElement('div');
    originalContainer.className = 'markdown-body';
    originalContainer.innerHTML = renderMarkdownFragment(current.source);
    const translatedContainer = document.createElement('div');
    translatedContainer.className = 'markdown-body';
    translatedContainer.innerHTML = renderMarkdownSafeFragment(current.markdown);
    decoratePreviewNodes([originalContainer, translatedContainer], options);
    await Promise.all([
      renderAllMermaid(originalContainer, options),
      renderAllMermaid(translatedContainer, options),
    ]);
    const originalHtml = await renderExportFragment(
      originalContainer,
      imageTools.resolveExportImage,
    );
    const translatedHtml = await renderExportFragment(
      translatedContainer,
      imageTools.resolveExportImage,
    );
    const title = fileName.replace(/\.(md|markdown|mdx|txt)$/iu, '');
    const html = buildBilingualHtml({
      title: title === '' ? t('未命名') : title,
      originalHtml,
      translatedHtml,
      originalLabel: t('原文'),
      translatedLabel: t('译文 · {language}', { language: current.target }),
      lang: exportLanguage(),
    });
    const name = bilingualFileName(fileName, current.target);
    if (inDesktop()) {
      const target = await desktopSave(null, html, name, HTML_FILTER);
      if (target !== null) toast(t('已导出 {name}', { name: nameOf(target) }), 'success');
    } else {
      downloadFile(name, html, 'text/html');
      toast(t('已导出双语对照 HTML'), 'success');
    }
  } catch (error) {
    if (!isAbort(error))
      toast(t('导出失败：{error}', { error: errorMessage(error) }), 'error', 4200);
  }
}

async function requestQuit(): Promise<void> {
  if (!anyDirtyTab()) {
    await captureHistoryForExit();
    await saveSession(sessionSnapshot(), sessionHandles());
    speech.stop();
    allowUnload = true;
    await quitApp();
    return;
  }
  const count = tabs.filter((tab) => (tab.id === activeTabId ? dirty : tab.dirty)).length;
  const ok = await confirmPrompt.ask(
    count > 1
      ? t('还有 {count} 个标签页有未保存的修改，退出后会丢失。确定退出吗？', { count })
      : t('有未保存的修改，退出后会丢失。确定退出吗？'),
    t('退出'),
    t('退出 Mdleaf'),
  );
  if (!ok) return;
  await captureHistoryForExit();
  await saveSession(sessionSnapshot(), sessionHandles());
  speech.stop();
  allowUnload = true;
  await quitApp();
}

/** 关闭按钮在「关闭时最小化到托盘」开启时：保存现场后隐藏窗口，不退出应用 */
async function hideToTray(): Promise<void> {
  speech.stop();
  cancelHistorySnapshot();
  await captureHistoryForExit();
  if (settings.autosave) await autosave.flush();
  await saveSession(sessionSnapshot(), sessionHandles());
  try {
    await desktopHideWindow();
  } catch (error) {
    toast(t('最小化到托盘失败：{error}', { error: errorMessage(error) }), 'error', 4200);
  }
}

function handleWindowClose(): void {
  if (inDesktop() && settings.closeToTray) {
    void hideToTray();
    return;
  }
  void requestQuit();
}

/* ---------------- 最近文件 ---------------- */

function closeRecent(): void {
  recentMenu.hidden = true;
  docButton.setAttribute('aria-expanded', 'false');
}

function closeHeading(): void {
  headingMenu.hidden = true;
  headingTool.setAttribute('aria-expanded', 'false');
}

function closePopovers(): void {
  closeRecent();
  closeHeading();
}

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
applyAllSettings();
renderRecentList(recentList, recentFiles, inDesktop());
updateFileName();
translateStaticDom();
licensePanel?.applyState(currentLicenseState());
syncUpdateUI();
if (initialTab.cursor !== undefined) editor.setCursor(initialTab.cursor);
renderNow();
captureHistoryForActive('auto');
syncMenuChecks();
statusBar.updateSaveState();

void licensePanel?.revalidate();
window.addEventListener('focus', () => void licensePanel?.revalidate());
window.addEventListener('online', () => void licensePanel?.revalidate());
window.setTimeout(() => void autoCheckUpdates(), 1200);
window.addEventListener('focus', () => void autoCheckUpdates());
window.addEventListener('online', () => void autoCheckUpdates());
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

viewButtons.forEach((button) => {
  button.addEventListener('click', () => {
    const mode = button.dataset.view as ViewMode | undefined;
    if (mode !== undefined) setView(mode);
  });
});

document.querySelector('.view-switch')?.addEventListener('keydown', (event) => {
  if (!(event instanceof KeyboardEvent)) return;
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const current = viewButtons.findIndex((button) => button.classList.contains('active'));
  const last = viewButtons.length - 1;
  const nextIndex =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? last
        : Math.min(last, Math.max(0, current + (event.key === 'ArrowRight' ? 1 : -1)));
  const next = viewButtons[nextIndex];
  if (next === undefined) return;
  const mode = next.dataset.view as ViewMode | undefined;
  if (mode !== undefined) setView(mode);
  next.focus();
});

tabbar.addEventListener('click', (event) => {
  const target = event.target as Element;
  const close = target.closest<HTMLButtonElement>('[data-close-tab]');
  if (close !== null) {
    event.stopPropagation();
    const id = close.dataset.closeTab;
    if (id !== undefined) void closeTab(id);
    return;
  }
  if (target.closest('[data-new-tab]') !== null) {
    void newFile();
    return;
  }
  const tab = target.closest<HTMLElement>('.tab');
  const id = tab?.dataset.tabId;
  if (id !== undefined) void activateTab(id);
});

tabbar.addEventListener('auxclick', (event) => {
  if (event.button !== 1) return;
  const tab = (event.target as Element).closest<HTMLElement>('.tab');
  const id = tab?.dataset.tabId;
  if (id !== undefined) {
    event.preventDefault();
    void closeTab(id);
  }
});

tabbar.addEventListener('keydown', (event) => {
  const main = (event.target as Element).closest<HTMLElement>('.tab-main');
  if (main === null) return;
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault();
    cycleTab(event.key === 'ArrowLeft' ? -1 : 1);
    requestAnimationFrame(() => {
      tabbar.querySelector<HTMLButtonElement>('.tab.active .tab-main')?.focus();
    });
  } else if (event.key === 'Home' || event.key === 'End') {
    event.preventDefault();
    activateTabAt(event.key === 'Home' ? 0 : tabs.length - 1);
    requestAnimationFrame(() => {
      tabbar.querySelector<HTMLButtonElement>('.tab.active .tab-main')?.focus();
    });
  }
});

outlineToggle.addEventListener('click', toggleOutlineDrawer);
outlineBackdrop.addEventListener('click', closeOutlineDrawer);

document.querySelectorAll<HTMLButtonElement>('[data-cmd]').forEach((button) => {
  button.addEventListener('click', () => {
    const command = button.dataset.cmd as EditorCommand | 'heading' | 'table' | undefined;
    if (command === undefined) return;
    if (!requireLicense()) return;
    if (command === 'heading') {
      const show = headingMenu.hidden;
      closePopovers();
      if (show) {
        headingMenu.hidden = false;
        headingTool.setAttribute('aria-expanded', 'true');
      }
      return;
    }
    if (command === 'table') {
      tableEditor.open();
      return;
    }
    editor.command(command);
  });
});

headingMenu.addEventListener('click', (event) => {
  const target = event.target as Element;
  const button = target.closest<HTMLButtonElement>('[data-depth]');
  if (button === null) return;
  runHeading(Number(button.dataset.depth ?? 1));
  closeHeading();
});

docButton.addEventListener('click', (event) => {
  event.stopPropagation();
  const willOpen = recentMenu.hidden;
  closePopovers();
  if (willOpen) {
    renderRecentList(recentList, recentFiles, inDesktop());
    recentMenu.hidden = false;
    docButton.setAttribute('aria-expanded', 'true');
  }
});

recentList.addEventListener('click', (event) => {
  const target = event.target as Element;
  if (target.closest('[data-clear-recent]') !== null) {
    clearRecent();
    recentFiles = [];
    renderRecentList(recentList, recentFiles, inDesktop());
    return;
  }
  const item = target.closest<HTMLButtonElement>('[data-recent-path]');
  if (item === null) return;
  const path = item.dataset.recentPath;
  closePopovers();
  if (path !== undefined) void openPath(path);
});

updateBannerDownload.addEventListener('click', () => {
  if (inDesktop()) {
    void runInAppUpdate();
    return;
  }
  const available = updateManager.getAvailableUpdate();
  if (available !== null) openUpdateAsset(available.installer);
});
updateBannerIgnore.addEventListener('click', () => {
  const available = updateManager.getAvailableUpdate();
  if (available !== null) dismissUpdateVersion(available);
});
updateCheckButton.addEventListener('click', () => void runUpdateCheck(true));
updateInstallButton.addEventListener('click', () => void runInAppUpdate());
updateDownloadButton.addEventListener('click', () => {
  const available = updateManager.getAvailableUpdate();
  if (available !== null) openUpdateAsset(available.installer);
});
updatePortableButton.addEventListener('click', () => {
  const available = updateManager.getAvailableUpdate();
  if (available?.portable !== undefined) openUpdateAsset(available.portable);
});
updateDismissButton.addEventListener('click', () => {
  const available = updateManager.getAvailableUpdate();
  if (available !== null) dismissUpdateVersion(available);
});

settingsButton.addEventListener('click', () => openSettings());
searchButton.addEventListener('click', () => editor.openSearch());
themeButton.addEventListener('click', toggleTone);
focusExit.addEventListener('click', () => {
  if (!settings.focusMode) return;
  settings.focusMode = false;
  persistSettings();
  applyFocusMode();
  syncSettingsUI();
  syncMenuChecks();
});

saveStateEl.addEventListener('click', () => void saveFile());

outlineEl.addEventListener('click', (event) => {
  const target = event.target as Element;
  const caret = target.closest<HTMLButtonElement>('[data-caret]');
  if (caret !== null) {
    const id = caret.dataset.caret;
    if (id !== undefined) {
      if (outlineView.collapsed.has(id)) outlineView.collapsed.delete(id);
      else outlineView.collapsed.add(id);
      outlineView.render(outlineResult);
    }
    return;
  }
  const link = target.closest<HTMLButtonElement>('.outline-item');
  if (link === null) return;
  const item = outlineResult.flat.find((entry) => entry.id === link.dataset.id);
  if (item === undefined) return;
  jumpToOutlineItem(item);
});

outlineEl.addEventListener('keydown', (event) => {
  const link = (event.target as Element).closest<HTMLButtonElement>('.outline-item');
  if (link === null) return;
  const items = [...outlineEl.querySelectorAll<HTMLButtonElement>('.outline-item')];
  const index = items.indexOf(link);
  if (index < 0) return;

  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    items[index + (event.key === 'ArrowDown' ? 1 : -1)]?.focus();
    return;
  }
  if (event.key === 'Home' || event.key === 'End') {
    event.preventDefault();
    (event.key === 'Home' ? items[0] : items[items.length - 1])?.focus();
    return;
  }
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;

  const caret = link
    .closest('.outline-row')
    ?.querySelector<HTMLButtonElement>('.outline-caret:not(.empty)');
  if (caret === null || caret === undefined) return;
  const expanded = caret.getAttribute('aria-expanded') === 'true';
  const shouldToggle = event.key === 'ArrowRight' ? !expanded : expanded;
  if (!shouldToggle) return;

  event.preventDefault();
  const id = link.dataset.id;
  caret.click();
  requestAnimationFrame(() => {
    for (const item of outlineEl.querySelectorAll<HTMLButtonElement>('.outline-item')) {
      if (item.dataset.id !== id) continue;
      item.focus();
      return;
    }
  });
});

outlineFilter.addEventListener('input', () => outlineView.render(outlineResult));

settingsDialog.addEventListener('close', () => settingsButton.focus());
shortcutsDialog.addEventListener('close', () => editor.focus());

for (const button of document.querySelectorAll<HTMLButtonElement>('[data-close]')) {
  button.addEventListener('click', () =>
    (button.closest('dialog') as HTMLDialogElement | null)?.close(),
  );
}

settingInputs.forEach((input) => {
  input.addEventListener('input', () => {
    const key = input.dataset.setting as keyof Settings | undefined;
    if (key === undefined) return;
    // 安全边界开关要先确认，不能在这里直接落盘
    if (key === 'allowHtml') {
      if (input instanceof HTMLInputElement) void setAllowHtml(input.checked);
      return;
    }
    if (input instanceof HTMLInputElement && input.type === 'checkbox') {
      setSetting(key, input.checked);
    } else if (key === 'customCss' || key === 'docTemplates') {
      setSetting(key, input.value);
    } else if (key === 'writingGoal') {
      setSetting(key, normalizeWritingGoal(Number(input.value)));
    } else {
      setSetting(key, Number(input.value));
    }
    const output = document.querySelector<HTMLOutputElement>(
      `output[data-output-for="${input.id}"]`,
    );
    if (output !== null) output.textContent = settingDisplay(key, settings[key]);
    if (input.type === 'range') applySettingChange(key);
  });
  input.addEventListener('change', () => {
    const key = input.dataset.setting as keyof Settings | undefined;
    if (key === undefined || key === 'allowHtml' || input.type === 'range') return;
    applySettingChange(key);
  });
});

customCssImport.addEventListener('click', () => {
  customCssFile.click();
});

customCssFile.addEventListener('change', () => {
  const file = customCssFile.files?.[0];
  if (file === undefined) return;
  void (async () => {
    try {
      const text = await file.text();
      if (text.length > CUSTOM_THEME_MAX_LENGTH) {
        toast(t('CSS 文件超过 64 KB 上限'), 'warning');
        return;
      }
      settings.customCss = text;
      customCssInput.value = text;
      persistSettings();
      applyAppearance(settings);
      refreshCustomCssStatus();
      toast(t('已导入自定义样式'), 'success');
    } catch (error) {
      toast(t('读取 CSS 文件失败：{error}', { error: errorMessage(error) }), 'error', 4200);
    } finally {
      customCssFile.value = '';
    }
  })();
});

customCssClear.addEventListener('click', () => {
  settings.customCss = '';
  customCssInput.value = '';
  persistSettings();
  applyAppearance(settings);
  refreshCustomCssStatus();
  toast(t('已清空自定义样式'), 'info');
});

themeChoices.forEach((button) => {
  button.addEventListener('click', () => {
    const choice = button.dataset.themeChoice as ThemeMode | undefined;
    if (choice === undefined) return;
    settings.theme = choice;
    applySettingChange('theme');
  });
});

translateSettingInputs.forEach((input) => {
  input.addEventListener('input', () => {
    const key = input.dataset.translateSetting;
    if (!isTranslateSettingKey(key)) return;
    settings[key] = input.value;
    persistSettings();
    translateSettingsController?.refresh();
  });
  input.addEventListener('change', () => {
    const key = input.dataset.translateSetting;
    if (!isTranslateSettingKey(key)) return;
    settings[key] = input.value.trim();
    input.value = settings[key];
    persistSettings();
    translateSettingsController?.refresh();
    if (key === 'translateTarget') previewTranslation.syncTarget(currentTargetLanguage(), false);
  });
});

for (const button of document.querySelectorAll<HTMLButtonElement>(
  '#language-switch [data-language]',
)) {
  button.addEventListener('click', () => {
    const choice = button.dataset.language as LanguagePreference | undefined;
    if (choice === undefined) return;
    settings.language = choice;
    applySettingChange('language');
  });
}

resetSettings.addEventListener('click', () => {
  settings = { ...DEFAULT_SETTINGS };
  persistSettings();
  applyAllSettings();
  translateSettingsController?.reset();
  void syncSystemTone();
  previousSource = null;
  renderNow();
  toast(t('已恢复默认设置'), 'success');
});

noticeClose.addEventListener('click', () => {
  notice.hidden = true;
});

noticeAction.addEventListener('click', () => {
  const run = noticeActionHandler;
  notice.hidden = true;
  noticeAction.hidden = true;
  noticeActionHandler = null;
  run?.();
});

editor.view.contentDOM.addEventListener(
  'paste',
  (event) => {
    if (isLicenseLocked()) {
      event.preventDefault();
      showLicenseRequired();
      return;
    }
    const items = event.clipboardData?.items;
    if (items === undefined) return;
    for (const item of items) {
      if (!item.type.startsWith('image/')) continue;
      const file = item.getAsFile();
      if (file !== null) {
        event.preventDefault();
        void imageTools.insertImageFile(file);
      }
      return;
    }
  },
  true,
);

if (editorPane !== null) {
  editorPane.addEventListener(
    'dragover',
    (event) => {
      if (event.dataTransfer?.types.includes('Files') === true) event.preventDefault();
    },
    true,
  );
  editorPane.addEventListener(
    'drop',
    (event) => {
      // 桌面端由 Tauri 原生 drag-drop 接管，避免同一文件被处理两次
      if (inDesktop()) return;
      const files = [...(event.dataTransfer?.files ?? [])];
      const image = files.find((candidate) => candidate.type.startsWith('image/'));
      if (image !== undefined) {
        event.preventDefault();
        if (!requireLicense()) return;
        void imageTools.insertImageFile(image);
        return;
      }
      const markdown = files.find(
        (candidate) =>
          /\.(md|markdown|mdx|txt)$/iu.test(candidate.name) ||
          candidate.type === 'text/markdown' ||
          candidate.type === 'text/plain',
      );
      if (markdown !== undefined) {
        event.preventDefault();
        void openDroppedFile(markdown);
      }
    },
    true,
  );
}

previewEl.addEventListener(
  'click',
  (event) => {
    const target = event.target as Element;
    const anchor = target.closest<HTMLAnchorElement>('a[href]');
    if (anchor !== null) {
      const href = anchor.getAttribute('href') ?? '';
      if (anchor.classList.contains('wiki-link')) {
        event.preventDefault();
        handleWikiLinkClick(anchor.dataset.wikiTarget ?? '', anchor.dataset.wikiSection ?? '');
        return;
      }
      if (anchor.classList.contains('heading-anchor')) {
        event.preventDefault();
        void copyTextToClipboard(headingAnchorMarkdown(anchor), t('已复制 Markdown 链接'));
        return;
      }
      if (isExternalHref(href)) {
        if (inDesktop()) {
          event.preventDefault();
          void openExternal(href).catch((error: unknown) => {
            toast(t('无法打开链接：{error}', { error: errorMessage(error) }), 'error', 3200);
          });
        }
        return;
      }
      // 除页内锚点（#...）外，不允许链接在应用窗口内导航：
      // 相对路径、协议相对地址（//evil.example）等若放行会把整个应用窗口带去外部页面。
      if (!href.startsWith('#')) {
        event.preventDefault();
      }
      return;
    }
    const image = target.closest<HTMLImageElement>('img.zoomable');
    if (image !== null) imageTools.openLightbox(image.src, image.alt);
  },
  false,
);

previewEl.addEventListener(
  'auxclick',
  (event) => {
    if (event.button !== 1) return;
    const target = event.target as Element;
    if (target.closest('a[href]') !== null) event.preventDefault();
  },
  false,
);

previewPane.addEventListener(
  'scroll',
  () => {
    if (settings.syncScroll) sync?.previewToEditor();
  },
  { passive: true },
);
// 用户主动操作预览时立即停止尚未结束的平滑跟随，让滚动控制权交还给用户
previewPane.addEventListener('wheel', () => sync?.cancelFollow(), { passive: true });
previewPane.addEventListener('pointerdown', () => sync?.cancelFollow(), { passive: true });

emptySample.addEventListener('click', () => void loadSample());
emptyOpen.addEventListener('click', () => void openFile());

window.addEventListener('beforeunload', (event) => {
  speech.stop();
  cancelHistorySnapshot();
  void captureHistoryForExit();
  const snapshot = sessionSnapshot();
  void saveSession(snapshot, sessionHandles());
  if (!anyDirtyTab() || allowUnload) return;
  event.preventDefault();
  event.returnValue = '';
});

window.addEventListener('resize', () => {
  if (!narrowLayout()) closeOutlineDrawer();
  sidebarResize.syncBounds();
  syncOutlineToggle();
});

document.addEventListener('click', (event) => {
  const target = event.target as Element;
  if (target.closest('#recent-menu') === null && target.closest('#doc-button') === null)
    closeRecent();
  if (target.closest('#heading-menu') === null && target.closest('#heading-tool') === null)
    closeHeading();
});

document.addEventListener('contextmenu', (event) => {
  if (event.defaultPrevented) return;
  const target = event.target instanceof Element ? event.target : null;
  if (target === null) return;
  if (target.closest('.language-menu') !== null) return;
  if (
    target.closest('dialog, input, textarea, select, [contenteditable="true"]:not(.cm-content)') !==
    null
  ) {
    return;
  }

  const editorContent = target.closest('.cm-content');
  if (editorContent !== null) {
    event.preventDefault();
    prepareEditorContext(event);
    contextMenu.open(event.clientX, event.clientY, editorContextEntries());
    return;
  }
  if (previewEl.contains(target)) {
    event.preventDefault();
    contextMenu.open(event.clientX, event.clientY, previewContextEntries(target));
    return;
  }
  const tabElement = target.closest<HTMLElement>('.tab');
  if (tabElement !== null && tabbar.contains(tabElement)) {
    event.preventDefault();
    contextMenu.open(event.clientX, event.clientY, tabContextEntries(tabElement));
    return;
  }
  const outlineItemElement =
    target.closest<HTMLElement>('.outline-item') ??
    target.closest('.outline-row')?.querySelector<HTMLElement>('.outline-item') ??
    null;
  if (outlineItemElement !== null && outlineEl.contains(outlineItemElement)) {
    event.preventDefault();
    contextMenu.open(event.clientX, event.clientY, outlineContextEntries(outlineItemElement));
    return;
  }
  event.preventDefault();
  contextMenu.open(event.clientX, event.clientY, globalContextEntries());
});

bindEditorShortcuts(
  {
    cycleTab,
    newFile: () => void newFile(),
    closeActiveTab: () => void closeActiveTab(),
    activateTabAt,
    toggleFullscreen: () => void windowControls.toggleFullscreen(),
    openPalette: () => commandPalette.open(),
    toggleFocusMode,
    openPrintPreview: () => openPrintPreview(),
    save: () => void saveFile(),
    saveAs: () => void saveAs(),
    openFile: () => void openFile(),
    openSettings,
    openShortcuts: () => {
      if (!shortcutsDialog.open) shortcutsDialog.showModal();
    },
    exportDocument: () => void exportDocument(),
    openSearch: () => editor.openSearch(),
    toggleTone,
    setView,
    requestQuit: () => void requestQuit(),
    closeMenu: () => {
      if (!menuController.isOpen()) return false;
      menuController.close(true);
      return true;
    },
    closePopovers,
    isLightboxOpen: () => !lightbox.hidden,
    closeLightbox: () => imageTools.closeLightbox(),
  },
  inDesktop,
);

window.addEventListener('keydown', (event) => {
  if (event.defaultPrevented) return;
  if (event.key !== 'F5') return;
  if (event.ctrlKey || event.altKey || event.metaKey) return;
  if (document.querySelector('dialog[open]') !== null) return;
  if (presentation.isOpen()) return;
  const target = event.target;
  if (
    target instanceof Element &&
    target.closest('input, textarea, select, [contenteditable="true"]:not(.cm-content)') !== null
  ) {
    return;
  }
  event.preventDefault();
  startPresentation();
});

const baseRouteMenu = createMenuRouter({
  onNew: () => void newFile(),
  onOpen: () => void openFile(),
  onOpenFolder: () => void openWorkspaceFolder(),
  onCloseTab: () => void closeActiveTab(),
  onSave: () => void saveFile(),
  onSaveAs: () => void saveAs(),
  onHistory: () => void openHistoryDialog(),
  onExport: () => exportDocument(),
  onExportThemed: () => exportThemedDocument(),
  onExportBilingual: () => void exportBilingual(),
  onPrint: () => openPrintPreview(),
  onQuit: () => void requestQuit(),
  onCut: () => void cutSelection(),
  onCopy: () => void clipboardActions.copy(),
  onPaste: () => void pasteClipboard(),
  onFind: () => editor.openSearch(),
  onReplace: () => editor.openSearch(),
  onTranslate: openTranslateDialog,
  onBatchTranslate: () => openBatchTranslateDialog(),
  onCsvTable: () => openCsvDialog(),
  onLint: () => lintDialogBox.open(),
  onSpeak: () => toggleSpeech(),
  onUndo: () => runEditorCommand('undo'),
  onRedo: () => runEditorCommand('redo'),
  onSelectAll: () => editor.command('selectAll'),
  onBold: () => runEditorCommand('bold'),
  onItalic: () => runEditorCommand('italic'),
  onCode: () => runEditorCommand('code'),
  onLink: () => openLinkDialog(),
  onStrike: () => runEditorCommand('strike'),
  onHeading: (depth) => runHeading(depth),
  onUnordered: () => runEditorCommand('ul'),
  onOrdered: () => runEditorCommand('ol'),
  onQuote: () => runEditorCommand('quote'),
  onToggleOutline: toggleOutlineDrawer,
  onToggleSync: toggleSyncScrollSetting,
  onToggleFocus: toggleFocusMode,
  onToggleGfm: toggleGfmSetting,
  onToggleAllowHtml: () => {
    void setAllowHtml(!settings.allowHtml);
  },
  onToggleMath: () => {
    settings.math = !settings.math;
    persistSettings();
    syncSettingsUI();
    syncMenuChecks();
    renderNow();
  },
  onToggleMermaid: () => {
    settings.mermaid = !settings.mermaid;
    persistSettings();
    syncSettingsUI();
    syncMenuChecks();
    renderNow();
  },
  onToggleTheme: toggleTone,
  onToggleFullscreen: () => void windowControls.toggleFullscreen(),
  onPresent: () => startPresentation(),
  onSettings: openSettings,
  onShortcuts: () => {
    if (!shortcutsDialog.open) shortcutsDialog.showModal();
  },
  onCommands: () => commandPalette.open(),
  onView: (mode) => setView(mode),
});

function routeMenu(id: string): boolean {
  if (id === 'new-workspace') {
    void createWorkspaceFlow();
    return true;
  }
  if (id === 'new-from-template') {
    newFromTemplateFlow();
    return true;
  }
  if (id === 'export-docx') {
    void exportWord();
    return true;
  }
  if (id === 'export-epub') {
    void exportEpub();
    return true;
  }
  if (id === 'export-folder') {
    batchExportWorkspace();
    return true;
  }
  if (id === 'export-site') {
    void exportStaticSiteFlow();
    return true;
  }
  if (id === 'lan-share') {
    void startLanShareFlow();
    return true;
  }
  if (id === 'ai-template') {
    runPromptTemplateFlow();
    return true;
  }
  if (id === 'ai-chat') {
    openAiChat();
    return true;
  }
  if (id === 'knowledge-graph') {
    void openKnowledgeGraph();
    return true;
  }
  return baseRouteMenu(id);
}

/* ---------------- 命令面板 ---------------- */

function paletteCommands(): readonly PaletteCommand[] {
  return [
    { label: t('新建标签页'), hint: 'Ctrl N', keywords: 'new tab', run: () => routeMenu('new') },
    {
      label: t('从模板新建…'),
      hint: '',
      keywords: 'template new document weekly tech reading paper',
      run: () => routeMenu('new-from-template'),
    },
    { label: t('打开文件…'), hint: 'Ctrl O', keywords: 'open file', run: () => routeMenu('open') },
    {
      label: t('新建工作区…'),
      hint: '',
      keywords: 'new workspace create folder',
      run: () => routeMenu('new-workspace'),
    },
    {
      label: t('打开文件夹…'),
      hint: '',
      keywords: 'open folder workspace directory',
      run: () => void openWorkspaceFolder(),
    },
    {
      label: t('关闭工作区'),
      hint: '',
      keywords: 'close folder workspace',
      run: () => {
        if (workspaceController?.root() == null) return;
        workspaceController.close();
      },
    },
    {
      label: t('关闭标签页'),
      hint: 'Ctrl W',
      keywords: 'close tab',
      run: () => routeMenu('close-tab'),
    },
    { label: t('保存'), hint: 'Ctrl S', keywords: 'save', run: () => routeMenu('save') },
    {
      label: t('另存为…'),
      hint: 'Ctrl Shift S',
      keywords: 'save as',
      run: () => routeMenu('save-as'),
    },
    {
      label: t('历史版本…'),
      hint: '',
      keywords: 'history version snapshot restore',
      run: () => void openHistoryDialog(),
    },
    {
      label: t('导出独立 HTML…'),
      hint: 'Ctrl Shift E',
      keywords: 'export html',
      run: () => routeMenu('export'),
    },
    {
      label: t('导出主题 HTML…'),
      hint: '',
      keywords: 'export theme html template',
      run: () => routeMenu('export-themed'),
    },
    {
      label: t('导出 Word (DOCX)…'),
      hint: '',
      keywords: 'docx word export',
      run: () => routeMenu('export-docx'),
    },
    {
      label: t('导出 EPUB…'),
      hint: '',
      keywords: 'epub ebook export',
      run: () => routeMenu('export-epub'),
    },
    {
      label: t('批量导出工作区…'),
      hint: '',
      keywords: 'batch export folder workspace',
      run: () => routeMenu('export-folder'),
    },
    {
      label: t('导出静态站点…'),
      hint: '',
      keywords: 'static site publish',
      run: () => routeMenu('export-site'),
    },
    {
      label: t('局域网分享…'),
      hint: '',
      keywords: 'lan share server',
      run: () => routeMenu('lan-share'),
    },
    {
      label: t('导出双语对照…'),
      hint: '',
      keywords: 'export bilingual translation',
      run: () => routeMenu('export-bilingual'),
    },
    {
      label: t('打印预览 / 保存为 PDF…'),
      hint: 'Ctrl P',
      keywords: 'print pdf',
      run: () => routeMenu('print'),
    },
    { label: t('查找…'), hint: 'Ctrl F', keywords: 'find search', run: () => routeMenu('find') },
    { label: t('替换…'), hint: 'Ctrl H', keywords: 'replace', run: () => routeMenu('replace') },
    {
      label: t('翻译…'),
      hint: '',
      keywords: 'translate translation language',
      run: () => openTranslateDialog(),
    },
    {
      label: t('批量翻译标签页…'),
      hint: '',
      keywords: 'batch translate tabs translation',
      run: () => openBatchTranslateDialog(),
    },
    {
      label: t('CSV 转表格…'),
      hint: '',
      keywords: 'csv table convert',
      run: () => routeMenu('csv-table'),
    },
    {
      label: t('检查 Markdown…'),
      hint: '',
      keywords: 'lint check markdown diagnostics',
      run: () => routeMenu('lint'),
    },
    {
      label: t('朗读 / 停止朗读'),
      hint: '',
      keywords: 'speak read aloud tts speech',
      run: () => toggleSpeech(),
    },
    {
      label: t('暂停 / 继续朗读'),
      hint: '',
      keywords: 'pause resume speech tts',
      run: () => speech.togglePause(),
    },
    {
      label: t('AI 润色'),
      hint: '',
      keywords: 'ai polish writing',
      run: () => runAiWriting('polish'),
    },
    {
      label: t('AI 改写'),
      hint: '',
      keywords: 'ai rewrite writing',
      run: () => runAiWriting('rewrite'),
    },
    {
      label: t('AI 摘要'),
      hint: '',
      keywords: 'ai summarize summary writing',
      run: () => runAiWriting('summarize'),
    },
    {
      label: t('AI 校对'),
      hint: '',
      keywords: 'ai proofread proofreading writing',
      run: () => runAiWriting('proofread'),
    },
    {
      label: t('AI 续写'),
      hint: '',
      keywords: 'ai continue writing',
      run: () => runAiWriting('continue'),
    },
    {
      label: t('AI 文档问答…'),
      hint: '',
      keywords: 'ai chat qa document',
      run: () => openAiChat(),
    },
    {
      label: t('AI 提示词模板…'),
      hint: '',
      keywords: 'prompt template ai',
      run: () => runPromptTemplateFlow(),
    },
    {
      label: t('知识关系图…'),
      hint: '',
      keywords: 'graph knowledge backlink',
      run: () => void openKnowledgeGraph(),
    },
    {
      label: t('编辑模式'),
      hint: 'Ctrl Shift 1',
      keywords: 'view edit',
      run: () => routeMenu('view-edit'),
    },
    {
      label: t('分栏模式'),
      hint: 'Ctrl Shift 2',
      keywords: 'view split',
      run: () => routeMenu('view-split'),
    },
    {
      label: t('预览模式'),
      hint: 'Ctrl Shift 3',
      keywords: 'view preview',
      run: () => routeMenu('view-preview'),
    },
    {
      label: t('切换专注模式'),
      hint: 'Ctrl Shift F',
      keywords: 'focus zen',
      run: () => toggleFocusMode(),
    },
    { label: t('切换深浅色'), hint: 'Ctrl Shift L', keywords: 'theme dark light', run: toggleTone },
    {
      label: t('开始演示'),
      hint: 'F5',
      keywords: 'present presentation slides slideshow',
      run: () => startPresentation(),
    },
    { label: t('显示 / 隐藏大纲'), hint: '', keywords: 'outline', run: () => routeMenu('outline') },
    { label: t('开关滚动同步'), hint: '', keywords: 'sync scroll', run: () => routeMenu('sync') },
    { label: t('开关 GFM 扩展'), hint: '', keywords: 'gfm table', run: () => routeMenu('gfm') },
    { label: t('开关数学公式'), hint: '', keywords: 'math katex', run: () => routeMenu('math') },
    {
      label: t('开关 Mermaid 图表'),
      hint: '',
      keywords: 'mermaid diagram',
      run: () => routeMenu('mermaid'),
    },
    {
      label: t('开关原始 HTML'),
      hint: '',
      keywords: 'html allow',
      run: () => routeMenu('allow-html'),
    },
    {
      label: t('设置…'),
      hint: 'Ctrl ,',
      keywords: 'settings preferences',
      run: () => routeMenu('settings'),
    },
    {
      label: t('快捷键…'),
      hint: 'Ctrl /',
      keywords: 'shortcuts keys',
      run: () => routeMenu('shortcuts'),
    },
    {
      label: t('检查更新…'),
      hint: '',
      keywords: 'update upgrade version latest',
      run: () => {
        openSettings('update');
        void runUpdateCheck(true);
      },
    },
    { label: t('加粗'), hint: 'Ctrl B', keywords: 'bold', run: () => routeMenu('bold') },
    { label: t('斜体'), hint: 'Ctrl I', keywords: 'italic', run: () => routeMenu('italic') },
    { label: t('行内代码'), hint: 'Ctrl E', keywords: 'code', run: () => routeMenu('code') },
    { label: t('插入链接…'), hint: 'Ctrl K', keywords: 'link', run: () => routeMenu('link') },
    { label: t('标题 1'), hint: 'Alt 1', keywords: 'heading h1', run: () => routeMenu('h1') },
    { label: t('标题 2'), hint: 'Alt 2', keywords: 'heading h2', run: () => routeMenu('h2') },
    { label: t('标题 3'), hint: 'Alt 3', keywords: 'heading h3', run: () => routeMenu('h3') },
    {
      label: t('编辑表格…'),
      hint: '',
      keywords: 'table cell grid',
      run: () => openTableEditor(),
    },
  ];
}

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
  route: (id) => routeMenu(id),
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
      previousSource = null;
      tab.contents = contents;
      tab.dirty = false;
      tab.editorState = undefined;
      updateFileName();
      renderNow();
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
  desktopListen('update-progress', (payload) => {
    if (!updateDownloading || typeof payload !== 'object' || payload === null) return;
    const { downloaded, total } = payload as { downloaded?: unknown; total?: unknown };
    if (typeof downloaded !== 'number' || !Number.isFinite(downloaded) || downloaded < 0) return;
    if (typeof total === 'number' && Number.isFinite(total) && total > 0) {
      updateProgressTotal = total;
    }
    updateProgressDownloaded = downloaded;
    syncUpdateProgress();
  });
  void desktopInitialFile().then((path) => {
    if (path !== null) void openPath(path);
  });
}

/* 桌面端直接监听系统主题变化，避免 WebView2 媒体查询延迟或失准 */
desktopOnThemeChanged((next) => {
  if (settings.theme !== 'system') return;
  theme = next;
  applyTone(next);
  renderThemeButton();
  renderNow(true);
});

watchSystemTheme(() => {
  if (settings.theme !== 'system') return;
  theme = applyTheme('system');
  updateThemeButton();
  void syncSystemTone();
  renderNow(true);
});

window.addEventListener('focus', () => {
  if (settings.theme !== 'system') return;
  const next = resolvedTheme('system');
  if (next !== theme) {
    theme = applyTheme('system');
    updateThemeButton();
    renderNow(true);
  }
  void syncSystemTone();
});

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
