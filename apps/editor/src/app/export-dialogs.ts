import { createBatchExportDialog } from '../export/batch-export-dialog.js';
import type { ExportFlows } from '../export/export-flows.js';
import { createExportThemeDialog } from '../export/export-theme-dialog.js';
import { createLanShareDialog } from '../export/lan-share-dialog.js';
import { createStaticSiteDialog } from '../export/static-site-dialog.js';
import {
  batchExportCancel,
  batchExportClose,
  batchExportDialog,
  batchExportFormat,
  batchExportRun,
  exportThemeCancel,
  exportThemeClose,
  exportThemeDialog,
  exportThemeFooter,
  exportThemeHeader,
  exportThemePaper,
  exportThemeRun,
  exportThemeSelect,
  exportThemeToc,
  lanShareClose,
  lanShareCopy,
  lanShareDialog,
  lanShareLocalUrl,
  lanShareOpen,
  lanShareStatus,
  lanShareStop,
  lanShareUrl,
  lanShareUrls,
  staticSiteCancel,
  staticSiteClose,
  staticSiteDialog,
  staticSiteHome,
  staticSiteRun,
  staticSiteTemplate,
  staticSiteTitle,
  staticSiteToc,
} from '../shared/dom.js';
import { errorMessage } from '../shared/errors.js';
import { t } from '../shared/i18n.js';
import { toast } from '../ui/toast.js';
import { desktopStopLanShare, openExternal } from './bridge.js';
import { writeClipboard } from './clipboard.js';

export interface ExportDialogsDeps {
  getExportFlows(): ExportFlows;
}

export interface ExportDialogs {
  exportThemeDialogBox: ReturnType<typeof createExportThemeDialog>;
  batchExportDialogBox: ReturnType<typeof createBatchExportDialog>;
  staticSiteDialogBox: ReturnType<typeof createStaticSiteDialog>;
  lanShareDialogBox: ReturnType<typeof createLanShareDialog>;
  exportThemedDocument(): void;
}

/** 导出主题、批量导出、静态站点与局域网分享对话框的装配。 */
export function createExportDialogs(deps: ExportDialogsDeps): ExportDialogs {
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
    onExport: (config) => void deps.getExportFlows().exportDocument(config),
  });

  const batchExportDialogBox = createBatchExportDialog({
    elements: {
      dialog: batchExportDialog,
      formatSelect: batchExportFormat,
      closeButton: batchExportClose,
      cancelButton: batchExportCancel,
      runButton: batchExportRun,
    },
    onExport: (format) => void deps.getExportFlows().runBatchExport(format),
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
      void deps.getExportFlows().runStaticSiteExport(config);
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
      deps.getExportFlows().invalidateLanShare();
      void desktopStopLanShare()
        .then(() => lanShareDialogBox.close())
        .catch(() => lanShareDialogBox.close());
    },
    notify: (message, kind) => toast(message, kind ?? 'info'),
  });

  function exportThemedDocument(): void {
    exportThemeDialogBox.open();
  }

  return {
    exportThemeDialogBox,
    batchExportDialogBox,
    staticSiteDialogBox,
    lanShareDialogBox,
    exportThemedDocument,
  };
}
