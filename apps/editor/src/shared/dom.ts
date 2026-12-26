import { t } from './i18n.js';

/**
 * 编辑器用到的 DOM 元素引用集中在这里。
 * `main.ts` 只负责编排，元素缺失会在启动时立即报错。
 */
function byId<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (node === null) throw new Error(t('缺少 DOM 节点 #{id}', { id }));
  return node as T;
}

export const fileNameEl: HTMLSpanElement = byId<HTMLSpanElement>('file-name');
export const dirtyDot: HTMLSpanElement = byId<HTMLSpanElement>('dirty-dot');
export const docButton: HTMLButtonElement = byId<HTMLButtonElement>('doc-button');
export const recentMenu: HTMLDivElement = byId<HTMLDivElement>('recent-menu');
export const recentList: HTMLDivElement = byId<HTMLDivElement>('recent-list');
export const menubar: HTMLElement = byId<HTMLElement>('menubar');
export const menuGroups: HTMLElement[] = [...menubar.querySelectorAll<HTMLElement>('.menu-group')];
export const menuTriggers: HTMLButtonElement[] = [
  ...menubar.querySelectorAll<HTMLButtonElement>('.menu-trigger'),
];
export const menuRows: HTMLButtonElement[] = [
  ...menubar.querySelectorAll<HTMLButtonElement>('.menu-row'),
];
export const windowMinimize: HTMLButtonElement = byId<HTMLButtonElement>('window-minimize');
export const windowMaximize: HTMLButtonElement = byId<HTMLButtonElement>('window-maximize');
export const windowClose: HTMLButtonElement = byId<HTMLButtonElement>('window-close');
export const viewButtons: HTMLButtonElement[] = [
  ...document.querySelectorAll<HTMLButtonElement>('.segmented [data-view]'),
];
export const outlineToggle: HTMLButtonElement = byId<HTMLButtonElement>('outline-toggle');
export const outlineResizer: HTMLDivElement = byId<HTMLDivElement>('outline-resizer');
export const outlineEl: HTMLDivElement = byId<HTMLDivElement>('outline');
export const outlineFilter: HTMLInputElement = byId<HTMLInputElement>('outline-filter');
export const outlineCount: HTMLSpanElement = byId<HTMLSpanElement>('outline-count');
export const frontmatterCard: HTMLDivElement = byId<HTMLDivElement>('frontmatter-card');
export const frontmatterEl: HTMLElement = byId<HTMLElement>('frontmatter');
export const knowledgeCard: HTMLDivElement = byId<HTMLDivElement>('knowledge-card');
export const knowledgeBody: HTMLDivElement = byId<HTMLDivElement>('knowledge-body');
export const knowledgeGraphDialog: HTMLDialogElement =
  byId<HTMLDialogElement>('knowledge-graph-dialog');
export const knowledgeGraphClose: HTMLButtonElement =
  byId<HTMLButtonElement>('knowledge-graph-close');
export const knowledgeGraphCloseAction: HTMLButtonElement = byId<HTMLButtonElement>(
  'knowledge-graph-close-action',
);
export const knowledgeGraphCanvas: HTMLDivElement = byId<HTMLDivElement>('knowledge-graph-canvas');
export const knowledgeGraphExport: HTMLButtonElement =
  byId<HTMLButtonElement>('knowledge-graph-export');
export const editorHost: HTMLDivElement = byId<HTMLDivElement>('editor');
export const editorPane: HTMLElement | null = document.querySelector<HTMLElement>('.editor-pane');
export const previewEl: HTMLDivElement = byId<HTMLDivElement>('preview');
export const previewPane: HTMLElement = byId<HTMLElement>('preview-pane');
export const previewOriginalButton: HTMLButtonElement =
  byId<HTMLButtonElement>('preview-original-button');
export const previewTranslatedButton: HTMLButtonElement = byId<HTMLButtonElement>(
  'preview-translated-button',
);
export const previewTranslateLang: HTMLInputElement =
  byId<HTMLInputElement>('preview-translate-lang');
export const previewTranslationStatus: HTMLSpanElement = byId<HTMLSpanElement>(
  'preview-translation-status',
);
export const previewRetranslate: HTMLButtonElement = byId<HTMLButtonElement>('preview-retranslate');
export const previewExportBilingual: HTMLButtonElement = byId<HTMLButtonElement>(
  'preview-export-bilingual',
);
export const panesEl: HTMLDivElement = byId<HTMLDivElement>('panes');
export const divider: HTMLDivElement = byId<HTMLDivElement>('divider');
export const emptyEditor: HTMLDivElement = byId<HTMLDivElement>('empty-editor');
export const emptyPreview: HTMLDivElement = byId<HTMLDivElement>('empty-preview');
export const emptySample: HTMLButtonElement = byId<HTMLButtonElement>('empty-sample');
export const emptyOpen: HTMLButtonElement = byId<HTMLButtonElement>('empty-open');
export const cursorPos: HTMLSpanElement = byId<HTMLSpanElement>('cursor-pos');
export const statsEl: HTMLDivElement = byId<HTMLDivElement>('stats');
export const saveStateEl: HTMLButtonElement = byId<HTMLButtonElement>('save-state');
export const gfmBadge: HTMLButtonElement = byId<HTMLButtonElement>('gfm-badge');
export const syncBadge: HTMLButtonElement = byId<HTMLButtonElement>('sync-badge');
export const eolEl: HTMLSpanElement = byId<HTMLSpanElement>('eol');
export const notice: HTMLDivElement = byId<HTMLDivElement>('notice');
export const noticeText: HTMLSpanElement = byId<HTMLSpanElement>('notice-text');
export const noticeAction: HTMLButtonElement = byId<HTMLButtonElement>('notice-action');
export const noticeClose: HTMLButtonElement = byId<HTMLButtonElement>('notice-close');
export const settingsButton: HTMLButtonElement = byId<HTMLButtonElement>('settings-button');
export const clearLocalDataButton: HTMLButtonElement = byId<HTMLButtonElement>('clear-local-data');
export const localDataUsage: HTMLParagraphElement = byId<HTMLParagraphElement>('local-data-usage');
export const themeButton: HTMLButtonElement = byId<HTMLButtonElement>('theme-button');
export const searchButton: HTMLButtonElement = byId<HTMLButtonElement>('search-button');
export const commandDialog: HTMLDialogElement = byId<HTMLDialogElement>('command-dialog');
export const commandInput: HTMLInputElement = byId<HTMLInputElement>('command-input');
export const commandList: HTMLDivElement = byId<HTMLDivElement>('command-list');
export const settingsDialog: HTMLDialogElement = byId<HTMLDialogElement>('settings-dialog');
export const shortcutsDialog: HTMLDialogElement = byId<HTMLDialogElement>('shortcuts-dialog');
export const printDialog: HTMLDialogElement = byId<HTMLDialogElement>('print-dialog');
export const printSheet: HTMLElement = byId<HTMLElement>('print-sheet');
export const printDocumentEl: HTMLElement = byId<HTMLElement>('print-document');
export const printTitle: HTMLElement = byId<HTMLElement>('print-title');
export const printMeta: HTMLElement = byId<HTMLElement>('print-meta');
export const printCancel: HTMLButtonElement = byId<HTMLButtonElement>('print-cancel');
export const printConfirm: HTMLButtonElement = byId<HTMLButtonElement>('print-confirm');
export const printOrientationButtons: HTMLButtonElement[] = [
  ...document.querySelectorAll<HTMLButtonElement>('[data-print-orientation]'),
];
export const printJobDialog: HTMLDialogElement = byId<HTMLDialogElement>('print-job-dialog');
export const printJobForm: HTMLFormElement = byId<HTMLFormElement>('print-job-form');
export const printJobDocument: HTMLElement = byId<HTMLElement>('print-job-document');
export const printJobPaper: HTMLElement = byId<HTMLElement>('print-job-paper');
export const printJobClose: HTMLButtonElement = byId<HTMLButtonElement>('print-job-close');
export const printJobCancel: HTMLButtonElement = byId<HTMLButtonElement>('print-job-cancel');
export const printJobSubmit: HTMLButtonElement = byId<HTMLButtonElement>('print-job-submit');
export const printJobSubmitLabel: HTMLElement = byId<HTMLElement>('print-job-submit-label');
export const printJobModeButtons: HTMLButtonElement[] = [
  ...document.querySelectorAll<HTMLButtonElement>('[data-print-job-mode]'),
];
export const printJobPanels: HTMLElement[] = [
  ...document.querySelectorAll<HTMLElement>('[data-print-job-panel]'),
];
export const printJobPrinter: HTMLSelectElement = byId<HTMLSelectElement>('print-job-printer');
export const printJobRefresh: HTMLButtonElement = byId<HTMLButtonElement>('print-job-refresh');
export const printJobOrientationButtons: HTMLButtonElement[] = [
  ...document.querySelectorAll<HTMLButtonElement>('[data-print-job-orientation]'),
];
export const printJobCopies: HTMLInputElement = byId<HTMLInputElement>('print-job-copies');
export const printJobCollation: HTMLSelectElement = byId<HTMLSelectElement>('print-job-collation');
export const printJobDuplex: HTMLSelectElement = byId<HTMLSelectElement>('print-job-duplex');
export const printJobPaperSize: HTMLSelectElement = byId<HTMLSelectElement>('print-job-paper-size');
export const printJobMargins: HTMLSelectElement = byId<HTMLSelectElement>('print-job-margins');
export const printJobScale: HTMLSelectElement = byId<HTMLSelectElement>('print-job-scale');
export const printJobPagesPerSide: HTMLSelectElement = byId<HTMLSelectElement>(
  'print-job-pages-per-side',
);
export const printJobColor: HTMLSelectElement = byId<HTMLSelectElement>('print-job-color');
export const printJobPageRanges: HTMLInputElement = byId<HTMLInputElement>('print-job-page-ranges');
export const printJobBackgrounds: HTMLInputElement =
  byId<HTMLInputElement>('print-job-backgrounds');
export const printJobHeaderFooter: HTMLInputElement =
  byId<HTMLInputElement>('print-job-header-footer');
export const printJobEmpty: HTMLElement = byId<HTMLElement>('print-job-empty');
export const printJobError: HTMLElement = byId<HTMLElement>('print-job-error');
export const tableDialog: HTMLDialogElement = byId<HTMLDialogElement>('table-dialog');
export const tableForm: HTMLFormElement = byId<HTMLFormElement>('table-form');
export const tableGrid: HTMLDivElement = byId<HTMLDivElement>('table-grid');
export const tableAddRow: HTMLButtonElement = byId<HTMLButtonElement>('table-add-row');
export const tableAddCol: HTMLButtonElement = byId<HTMLButtonElement>('table-add-col');
export const tableCancel: HTMLButtonElement = byId<HTMLButtonElement>('table-cancel');
export const tableClose: HTMLButtonElement = byId<HTMLButtonElement>('table-close');
export const tableSummary: HTMLElement = byId<HTMLElement>('table-summary');
export const linkDialog: HTMLDialogElement = byId<HTMLDialogElement>('link-dialog');
export const linkForm: HTMLFormElement = byId<HTMLFormElement>('link-form');
export const linkText: HTMLInputElement = byId<HTMLInputElement>('link-text');
export const linkUrl: HTMLInputElement = byId<HTMLInputElement>('link-url');
export const linkTitle: HTMLInputElement = byId<HTMLInputElement>('link-title');
export const linkCancel: HTMLButtonElement = byId<HTMLButtonElement>('link-cancel');
export const linkClose: HTMLButtonElement = byId<HTMLButtonElement>('link-close');
export const confirmDialog: HTMLDialogElement = byId<HTMLDialogElement>('confirm-dialog');
export const csvDialog: HTMLDialogElement = byId<HTMLDialogElement>('csv-dialog');
export const csvClose: HTMLButtonElement = byId<HTMLButtonElement>('csv-close');
export const csvInput: HTMLTextAreaElement = byId<HTMLTextAreaElement>('csv-input');
export const csvHeader: HTMLInputElement = byId<HTMLInputElement>('csv-header');
export const csvError: HTMLParagraphElement = byId<HTMLParagraphElement>('csv-error');
export const csvPreview: HTMLDivElement = byId<HTMLDivElement>('csv-preview');
export const csvCancel: HTMLButtonElement = byId<HTMLButtonElement>('csv-cancel');
export const csvInsert: HTMLButtonElement = byId<HTMLButtonElement>('csv-insert');
export const translateDialog: HTMLDialogElement = byId<HTMLDialogElement>('translate-dialog');
export const translateForm: HTMLFormElement = byId<HTMLFormElement>('translate-form');
export const translateClose: HTMLButtonElement = byId<HTMLButtonElement>('translate-close');
export const translateLanguage: HTMLInputElement = byId<HTMLInputElement>('translate-language');
export const translateScopeSelection: HTMLInputElement = byId<HTMLInputElement>(
  'translate-scope-selection',
);
export const translateScopeDocument: HTMLInputElement = byId<HTMLInputElement>(
  'translate-scope-document',
);
export const translateScopeMeta: HTMLParagraphElement =
  byId<HTMLParagraphElement>('translate-scope-meta');
export const translateSource: HTMLDivElement = byId<HTMLDivElement>('translate-source');
export const translateSourceLabel: HTMLSpanElement =
  byId<HTMLSpanElement>('translate-source-label');
export const translateSourceText: HTMLDivElement = byId<HTMLDivElement>('translate-source-text');
export const translateStatus: HTMLParagraphElement = byId<HTMLParagraphElement>('translate-status');
export const translateError: HTMLParagraphElement = byId<HTMLParagraphElement>('translate-error');
export const translateLoading: HTMLDivElement = byId<HTMLDivElement>('translate-loading');
export const translateResult: HTMLDivElement = byId<HTMLDivElement>('translate-result');
export const translateResultTitle: HTMLParagraphElement =
  byId<HTMLParagraphElement>('translate-result-title');
export const translateResultPreview: HTMLDivElement = byId<HTMLDivElement>(
  'translate-result-preview',
);
export const translateRunActions: HTMLDivElement = byId<HTMLDivElement>('translate-run-actions');
export const translateResultActions: HTMLDivElement = byId<HTMLDivElement>(
  'translate-result-actions',
);
export const translateCancel: HTMLButtonElement = byId<HTMLButtonElement>('translate-cancel');
export const translateRun: HTMLButtonElement = byId<HTMLButtonElement>('translate-run');
export const translateRetry: HTMLButtonElement = byId<HTMLButtonElement>('translate-retry');
export const translateCopy: HTMLButtonElement = byId<HTMLButtonElement>('translate-copy');
export const translateNewTab: HTMLButtonElement = byId<HTMLButtonElement>('translate-new-tab');
export const translateApply: HTMLButtonElement = byId<HTMLButtonElement>('translate-apply');
export const batchDialog: HTMLDialogElement = byId<HTMLDialogElement>('batch-dialog');
export const batchClose: HTMLButtonElement = byId<HTMLButtonElement>('batch-close');
export const batchLanguage: HTMLInputElement = byId<HTMLInputElement>('batch-language');
export const batchSelectAll: HTMLInputElement = byId<HTMLInputElement>('batch-select-all');
export const batchList: HTMLDivElement = byId<HTMLDivElement>('batch-list');
export const batchError: HTMLParagraphElement = byId<HTMLParagraphElement>('batch-error');
export const batchCancel: HTMLButtonElement = byId<HTMLButtonElement>('batch-cancel');
export const batchRun: HTMLButtonElement = byId<HTMLButtonElement>('batch-run');
export const translateProviderWebsiteRow: HTMLElement = byId<HTMLElement>(
  'translate-provider-website-row',
);
export const translateProviderWebsiteLink: HTMLAnchorElement = byId<HTMLAnchorElement>(
  'translate-provider-website-link',
);
export const translateBaseUrlInput: HTMLInputElement = byId<HTMLInputElement>('translate-base-url');
export const translateModelInput: HTMLInputElement = byId<HTMLInputElement>('translate-model');
export const translateModelToggle: HTMLButtonElement =
  byId<HTMLButtonElement>('translate-model-toggle');
export const translateApiKeyInput: HTMLInputElement = byId<HTMLInputElement>('translate-api-key');
export const translateApiKeyToggle: HTMLButtonElement = byId<HTMLButtonElement>(
  'translate-api-key-toggle',
);
export const docTemplateDialog: HTMLDialogElement = byId<HTMLDialogElement>('doc-template-dialog');
export const docTemplateClose: HTMLButtonElement = byId<HTMLButtonElement>('doc-template-close');
export const docTemplateSelect: HTMLSelectElement = byId<HTMLSelectElement>('doc-template-select');
export const docTemplateFields: HTMLElement = byId<HTMLElement>('doc-template-fields');
export const docTemplateCancel: HTMLButtonElement = byId<HTMLButtonElement>('doc-template-cancel');
export const docTemplateRun: HTMLButtonElement = byId<HTMLButtonElement>('doc-template-run');
export const exportThemeDialog: HTMLDialogElement = byId<HTMLDialogElement>('export-theme-dialog');
export const exportThemeClose: HTMLButtonElement = byId<HTMLButtonElement>('export-theme-close');
export const exportThemeSelect: HTMLSelectElement = byId<HTMLSelectElement>('export-theme-select');
export const exportThemeToc: HTMLInputElement = byId<HTMLInputElement>('export-theme-toc');
export const exportThemeHeader: HTMLInputElement = byId<HTMLInputElement>('export-theme-header');
export const exportThemeFooter: HTMLInputElement = byId<HTMLInputElement>('export-theme-footer');
export const exportThemePaper: HTMLSelectElement = byId<HTMLSelectElement>('export-theme-paper');
export const exportThemeCancel: HTMLButtonElement = byId<HTMLButtonElement>('export-theme-cancel');
export const exportThemeRun: HTMLButtonElement = byId<HTMLButtonElement>('export-theme-run');
export const batchExportDialog: HTMLDialogElement = byId<HTMLDialogElement>('batch-export-dialog');
export const batchExportClose: HTMLButtonElement = byId<HTMLButtonElement>('batch-export-close');
export const batchExportFormat: HTMLSelectElement = byId<HTMLSelectElement>('batch-export-format');
export const batchExportCancel: HTMLButtonElement = byId<HTMLButtonElement>('batch-export-cancel');
export const batchExportRun: HTMLButtonElement = byId<HTMLButtonElement>('batch-export-run');
export const imageRenameDialog: HTMLDialogElement = byId<HTMLDialogElement>('image-rename-dialog');
export const imageRenameForm: HTMLFormElement = byId<HTMLFormElement>('image-rename-form');
export const imageRenameInput: HTMLInputElement = byId<HTMLInputElement>('image-rename-input');
export const imageRenameError: HTMLParagraphElement =
  byId<HTMLParagraphElement>('image-rename-error');
export const imageRenameClose: HTMLButtonElement = byId<HTMLButtonElement>('image-rename-close');
export const imageRenameCancel: HTMLButtonElement = byId<HTMLButtonElement>('image-rename-cancel');
export const promptDialog: HTMLDialogElement = byId<HTMLDialogElement>('prompt-dialog');
export const promptForm: HTMLFormElement = byId<HTMLFormElement>('prompt-form');
export const promptTitle: HTMLElement = byId<HTMLElement>('prompt-title');
export const promptLabel: HTMLElement = byId<HTMLElement>('prompt-label');
export const promptInput: HTMLInputElement = byId<HTMLInputElement>('prompt-input');
export const promptError: HTMLElement = byId<HTMLElement>('prompt-error');
export const promptClose: HTMLButtonElement = byId<HTMLButtonElement>('prompt-close');
export const promptCancel: HTMLButtonElement = byId<HTMLButtonElement>('prompt-cancel');
export const promptConfirm: HTMLButtonElement = byId<HTMLButtonElement>('prompt-confirm');
export const translateConfigStatus: HTMLParagraphElement =
  byId<HTMLParagraphElement>('translate-config-status');
export const translateTestButton: HTMLButtonElement =
  byId<HTMLButtonElement>('translate-test-button');
export const translateFetchModelsButton: HTMLButtonElement = byId<HTMLButtonElement>(
  'translate-fetch-models-button',
);
export const translateTestStatus: HTMLSpanElement = byId<HTMLSpanElement>('translate-test-status');
export const translatePresetButtons: HTMLButtonElement[] = [
  ...document.querySelectorAll<HTMLButtonElement>('[data-translate-preset]'),
];
export const aiDialog: HTMLDialogElement = byId<HTMLDialogElement>('ai-dialog');
export const aiClose: HTMLButtonElement = byId<HTMLButtonElement>('ai-close');
export const aiMeta: HTMLParagraphElement = byId<HTMLParagraphElement>('ai-meta');
export const aiSource: HTMLDivElement = byId<HTMLDivElement>('ai-source');
export const aiSourceLabel: HTMLSpanElement = byId<HTMLSpanElement>('ai-source-label');
export const aiSourceText: HTMLDivElement = byId<HTMLDivElement>('ai-source-text');
export const aiLoading: HTMLDivElement = byId<HTMLDivElement>('ai-loading');
export const aiError: HTMLParagraphElement = byId<HTMLParagraphElement>('ai-error');
export const aiResult: HTMLDivElement = byId<HTMLDivElement>('ai-result');
export const aiResultTitle: HTMLParagraphElement = byId<HTMLParagraphElement>('ai-result-title');
export const aiViewTabs: HTMLDivElement = byId<HTMLDivElement>('ai-view-tabs');
export const aiViewResult: HTMLButtonElement = byId<HTMLButtonElement>('ai-view-result');
export const aiViewDiff: HTMLButtonElement = byId<HTMLButtonElement>('ai-view-diff');
export const aiResultPreview: HTMLDivElement = byId<HTMLDivElement>('ai-result-preview');
export const aiDiff: HTMLDivElement = byId<HTMLDivElement>('ai-diff');
export const aiRunActions: HTMLDivElement = byId<HTMLDivElement>('ai-run-actions');
export const aiResultActions: HTMLDivElement = byId<HTMLDivElement>('ai-result-actions');
export const aiCancel: HTMLButtonElement = byId<HTMLButtonElement>('ai-cancel');
export const aiRun: HTMLButtonElement = byId<HTMLButtonElement>('ai-run');
export const aiRetry: HTMLButtonElement = byId<HTMLButtonElement>('ai-retry');
export const aiCopy: HTMLButtonElement = byId<HTMLButtonElement>('ai-copy');
export const aiNewTab: HTMLButtonElement = byId<HTMLButtonElement>('ai-new-tab');
export const aiApply: HTMLButtonElement = byId<HTMLButtonElement>('ai-apply');
export const aiChatToggle: HTMLButtonElement = byId<HTMLButtonElement>('ai-chat-toggle');
export const aiChatPanel: HTMLElement = byId<HTMLElement>('ai-chat-panel');
export const aiChatResizer: HTMLDivElement = byId<HTMLDivElement>('ai-chat-resizer');
export const aiChatDocName: HTMLSpanElement = byId<HTMLSpanElement>('ai-chat-doc-name');
export const aiChatClear: HTMLButtonElement = byId<HTMLButtonElement>('ai-chat-clear');
export const aiChatClose: HTMLButtonElement = byId<HTMLButtonElement>('ai-chat-close');
export const aiChatMessages: HTMLDivElement = byId<HTMLDivElement>('ai-chat-messages');
export const aiChatEmpty: HTMLDivElement = byId<HTMLDivElement>('ai-chat-empty');
export const aiChatSuggestions: HTMLDivElement = byId<HTMLDivElement>('ai-chat-suggestions');
export const aiChatJump: HTMLButtonElement = byId<HTMLButtonElement>('ai-chat-jump');
export const aiChatStatus: HTMLParagraphElement = byId<HTMLParagraphElement>('ai-chat-status');
export const aiChatInput: HTMLTextAreaElement = byId<HTMLTextAreaElement>('ai-chat-input');
export const aiChatStop: HTMLButtonElement = byId<HTMLButtonElement>('ai-chat-stop');
export const aiChatSend: HTMLButtonElement = byId<HTMLButtonElement>('ai-chat-send');
export const promptTemplateDialog: HTMLDialogElement =
  byId<HTMLDialogElement>('prompt-template-dialog');
export const promptTemplateClose: HTMLButtonElement =
  byId<HTMLButtonElement>('prompt-template-close');
export const promptTemplateSelect: HTMLSelectElement =
  byId<HTMLSelectElement>('prompt-template-select');
export const promptTemplatePreview: HTMLParagraphElement =
  byId<HTMLParagraphElement>('prompt-template-preview');
export const promptTemplateCancel: HTMLButtonElement =
  byId<HTMLButtonElement>('prompt-template-cancel');
export const promptTemplateRun: HTMLButtonElement = byId<HTMLButtonElement>('prompt-template-run');
export const staticSiteDialog: HTMLDialogElement = byId<HTMLDialogElement>('static-site-dialog');
export const staticSiteClose: HTMLButtonElement = byId<HTMLButtonElement>('static-site-close');
export const staticSiteTitle: HTMLInputElement = byId<HTMLInputElement>('static-site-title');
export const staticSiteTemplate: HTMLSelectElement =
  byId<HTMLSelectElement>('static-site-template');
export const staticSiteToc: HTMLInputElement = byId<HTMLInputElement>('static-site-toc');
export const staticSiteHome: HTMLInputElement = byId<HTMLInputElement>('static-site-home');
export const staticSiteCancel: HTMLButtonElement = byId<HTMLButtonElement>('static-site-cancel');
export const staticSiteRun: HTMLButtonElement = byId<HTMLButtonElement>('static-site-run');
export const lanShareDialog: HTMLDialogElement = byId<HTMLDialogElement>('lan-share-dialog');
export const lanShareClose: HTMLButtonElement = byId<HTMLButtonElement>('lan-share-close');
export const lanShareStatus: HTMLParagraphElement = byId<HTMLParagraphElement>('lan-share-status');
export const lanShareUrls: HTMLDivElement = byId<HTMLDivElement>('lan-share-urls');
export const lanShareUrl: HTMLInputElement = byId<HTMLInputElement>('lan-share-url');
export const lanShareLocalUrl: HTMLInputElement = byId<HTMLInputElement>('lan-share-local-url');
export const lanShareCopy: HTMLButtonElement = byId<HTMLButtonElement>('lan-share-copy');
export const lanShareOpen: HTMLButtonElement = byId<HTMLButtonElement>('lan-share-open');
export const lanShareStop: HTMLButtonElement = byId<HTMLButtonElement>('lan-share-stop');
export const confirmTitle: HTMLHeadingElement = byId<HTMLHeadingElement>('confirm-title');
export const confirmMessage: HTMLParagraphElement = byId<HTMLParagraphElement>('confirm-message');
export const confirmOk: HTMLButtonElement = byId<HTMLButtonElement>('confirm-ok');
export const confirmCancel: HTMLButtonElement = byId<HTMLButtonElement>('confirm-cancel');
export const resetSettings: HTMLButtonElement = byId<HTMLButtonElement>('reset-settings');
export const headingTool: HTMLButtonElement = byId<HTMLButtonElement>('heading-tool');
export const headingMenu: HTMLDivElement = byId<HTMLDivElement>('heading-menu');
export const historyDialog: HTMLDialogElement = byId<HTMLDialogElement>('history-dialog');
export const historyClose: HTMLButtonElement = byId<HTMLButtonElement>('history-close');
export const historyMeta: HTMLParagraphElement = byId<HTMLParagraphElement>('history-meta');
export const historyEmpty: HTMLParagraphElement = byId<HTMLParagraphElement>('history-empty');
export const historyBody: HTMLDivElement = byId<HTMLDivElement>('history-body');
export const historyList: HTMLDivElement = byId<HTMLDivElement>('history-list');
export const historyPreview: HTMLDivElement = byId<HTMLDivElement>('history-preview');
export const historyClear: HTMLButtonElement = byId<HTMLButtonElement>('history-clear');
export const historyCancel: HTMLButtonElement = byId<HTMLButtonElement>('history-cancel');
export const historyCopy: HTMLButtonElement = byId<HTMLButtonElement>('history-copy');
export const historyRestore: HTMLButtonElement = byId<HTMLButtonElement>('history-restore');
export const lintDialog: HTMLDialogElement = byId<HTMLDialogElement>('lint-dialog');
export const lintClose: HTMLButtonElement = byId<HTMLButtonElement>('lint-close');
export const lintMeta: HTMLParagraphElement = byId<HTMLParagraphElement>('lint-meta');
export const lintEmpty: HTMLParagraphElement = byId<HTMLParagraphElement>('lint-empty');
export const lintList: HTMLDivElement = byId<HTMLDivElement>('lint-list');
export const lintCancel: HTMLButtonElement = byId<HTMLButtonElement>('lint-cancel');
export const imageInput: HTMLInputElement = byId<HTMLInputElement>('image-input');
export const tabbar: HTMLDivElement = byId<HTMLDivElement>('tabbar');
export const presentationOverlay: HTMLDivElement = byId<HTMLDivElement>('presentation');
export const presentationSlide: HTMLDivElement = byId<HTMLDivElement>('presentation-slide');
export const presentationCounter: HTMLSpanElement = byId<HTMLSpanElement>('presentation-counter');
export const presentationProgressBar: HTMLSpanElement = byId<HTMLSpanElement>(
  'presentation-progress-bar',
);
export const presentationPrev: HTMLButtonElement = byId<HTMLButtonElement>('presentation-prev');
export const presentationNext: HTMLButtonElement = byId<HTMLButtonElement>('presentation-next');
export const presentationClose: HTMLButtonElement = byId<HTMLButtonElement>('presentation-close');
export const focusExit: HTMLButtonElement = byId<HTMLButtonElement>('focus-exit');
export const lightbox: HTMLDivElement = byId<HTMLDivElement>('lightbox');
export const lightboxImage: HTMLImageElement | null =
  lightbox.querySelector<HTMLImageElement>('img');
export const lightboxClose: HTMLButtonElement = byId<HTMLButtonElement>('lightbox-close');
export const outlineBackdrop: HTMLDivElement = byId<HTMLDivElement>('outline-backdrop');
export const workspacePanel: HTMLElement = byId<HTMLElement>('workspace-panel');
export const workspaceTitle: HTMLElement = byId<HTMLElement>('workspace-title');
export const workspaceStatus: HTMLElement = byId<HTMLElement>('workspace-status');
export const workspaceTree: HTMLElement = byId<HTMLElement>('workspace-tree');
export const workspaceRefresh: HTMLButtonElement = byId<HTMLButtonElement>('workspace-refresh');
export const workspaceClose: HTMLButtonElement = byId<HTMLButtonElement>('workspace-close');
export const workspaceSearchInput: HTMLInputElement =
  byId<HTMLInputElement>('workspace-search-input');
export const workspaceFileFilterInput: HTMLInputElement = byId<HTMLInputElement>(
  'workspace-file-filter-input',
);
export const workspaceCaseToggle: HTMLInputElement =
  byId<HTMLInputElement>('workspace-case-toggle');
export const workspaceRegexToggle: HTMLInputElement =
  byId<HTMLInputElement>('workspace-regex-toggle');
export const workspaceWholeWordToggle: HTMLInputElement = byId<HTMLInputElement>(
  'workspace-whole-word-toggle',
);
export const workspaceReplaceBar: HTMLElement = byId<HTMLElement>('workspace-replace-bar');
export const workspaceReplaceInput: HTMLInputElement =
  byId<HTMLInputElement>('workspace-replace-input');
export const workspaceReplaceAll: HTMLButtonElement =
  byId<HTMLButtonElement>('workspace-replace-all');
export const workspaceSearchStatus: HTMLElement = byId<HTMLElement>('workspace-search-status');
export const workspaceSearchResults: HTMLElement = byId<HTMLElement>('workspace-search-results');
export const settingInputs: (HTMLInputElement | HTMLTextAreaElement)[] = [
  ...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
    'input[data-setting], textarea[data-setting]',
  ),
];
export const customCssInput: HTMLTextAreaElement = byId<HTMLTextAreaElement>('custom-css-input');
export const customCssImport: HTMLButtonElement = byId<HTMLButtonElement>('custom-css-import');
export const customCssClear: HTMLButtonElement = byId<HTMLButtonElement>('custom-css-clear');
export const customCssFile: HTMLInputElement = byId<HTMLInputElement>('custom-css-file');
export const customCssStatus: HTMLParagraphElement =
  byId<HTMLParagraphElement>('custom-css-status');
export const ttsBar: HTMLDivElement = byId<HTMLDivElement>('tts-bar');
export const ttsStatus: HTMLSpanElement = byId<HTMLSpanElement>('tts-status');
export const ttsPause: HTMLButtonElement = byId<HTMLButtonElement>('tts-pause');
export const ttsStop: HTMLButtonElement = byId<HTMLButtonElement>('tts-stop');
export const translateSettingInputs: (HTMLInputElement | HTMLTextAreaElement)[] = [
  ...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
    'input[data-translate-setting], textarea[data-translate-setting]',
  ),
];
export const themeChoices: HTMLButtonElement[] = [
  ...document.querySelectorAll<HTMLButtonElement>('[data-theme-choice]'),
];
export const updateBanner: HTMLDivElement = byId<HTMLDivElement>('update-banner');
export const updateBannerText: HTMLSpanElement = byId<HTMLSpanElement>('update-banner-text');
export const updateBannerDownload: HTMLButtonElement =
  byId<HTMLButtonElement>('update-banner-download');
export const updateBannerIgnore: HTMLButtonElement =
  byId<HTMLButtonElement>('update-banner-ignore');
export const updateStatusCard: HTMLDivElement = byId<HTMLDivElement>('update-status-card');
export const updateCurrentVersion: HTMLParagraphElement =
  byId<HTMLParagraphElement>('update-current-version');
export const updateStatusNote: HTMLParagraphElement =
  byId<HTMLParagraphElement>('update-status-note');
export const updateLastChecked: HTMLParagraphElement =
  byId<HTMLParagraphElement>('update-last-checked');
export const updateCheckButton: HTMLButtonElement = byId<HTMLButtonElement>('update-check');
export const updateInstallButton: HTMLButtonElement = byId<HTMLButtonElement>('update-install');
export const updateDownloadButton: HTMLButtonElement = byId<HTMLButtonElement>('update-download');
export const updatePortableButton: HTMLButtonElement = byId<HTMLButtonElement>('update-portable');
export const updateDismissButton: HTMLButtonElement = byId<HTMLButtonElement>('update-dismiss');
export const updateMessage: HTMLParagraphElement = byId<HTMLParagraphElement>('update-message');
export const updateProgress: HTMLDivElement = byId<HTMLDivElement>('update-progress');
export const updateProgressFill: HTMLSpanElement = byId<HTMLSpanElement>('update-progress-fill');
export const updateProgressText: HTMLParagraphElement =
  byId<HTMLParagraphElement>('update-progress-text');
export const updateNotesWrap: HTMLDivElement = byId<HTMLDivElement>('update-notes-wrap');
export const updateNotes: HTMLDivElement = byId<HTMLDivElement>('update-notes');
