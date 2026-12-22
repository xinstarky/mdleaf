import { createCsvDialog } from '../editor/csv-dialog.js';
import { csvToMarkdownTable } from '../editor/csv-table.js';
import { createDocTemplateDialog } from '../editor/doc-template-dialog.js';
import type { DocTemplate } from '../editor/doc-templates.js';
import type { EditorHandle } from '../editor/editor.js';
import { createImageRenameDialog } from '../editor/image-rename-dialog.js';
import { createLintDialog } from '../editor/lint-dialog.js';
import { lintMarkdown } from '../editor/markdown-lint.js';
import { createKnowledgeGraphDialog } from '../knowledge/knowledge-graph-dialog.js';
import {
  csvCancel,
  csvClose,
  csvDialog,
  csvError,
  csvHeader,
  csvInput,
  csvInsert,
  csvPreview,
  docTemplateCancel,
  docTemplateClose,
  docTemplateDialog,
  docTemplateFields,
  docTemplateRun,
  docTemplateSelect,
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
  imageRenameCancel,
  imageRenameClose,
  imageRenameDialog,
  imageRenameError,
  imageRenameForm,
  imageRenameInput,
  knowledgeGraphCanvas,
  knowledgeGraphClose,
  knowledgeGraphCloseAction,
  knowledgeGraphDialog,
  knowledgeGraphExport,
  lintCancel,
  lintClose,
  lintDialog,
  lintEmpty,
  lintList,
  lintMeta,
  promptCancel,
  promptClose,
  promptConfirm,
  promptDialog,
  promptError,
  promptForm,
  promptInput,
  promptLabel,
  promptTitle,
} from '../shared/dom.js';
import { errorMessage } from '../shared/errors.js';
import { t } from '../shared/i18n.js';
import type { TranslateFlow } from '../translation/translate-flow.js';
import { createPromptDialog } from '../ui/prompt-dialog.js';
import { toast } from '../ui/toast.js';
import {
  addHistorySnapshot,
  clearHistorySnapshots,
  getHistorySnapshot,
  type HistoryKind,
  listHistorySnapshots,
} from '../workspace/history.js';
import { createHistoryDialog } from '../workspace/history-dialog.js';
import { writeClipboard } from './clipboard.js';

export interface EditorDialogsDeps {
  editor: EditorHandle;
  getTranslateFlow(): TranslateFlow;
  createDocumentFromTemplate(template: DocTemplate, content: string, title: string): void;
  captureHistoryForActive(kind: HistoryKind): void;
  getActiveHistoryKey(): string;
  getFileName(): string;
  confirmAsk(message: string, okText?: string, title?: string): Promise<boolean>;
  openPath(path: string): Promise<void>;
}

export interface EditorDialogs {
  imageRenameDialogBox: ReturnType<typeof createImageRenameDialog>;
  promptDialogBox: ReturnType<typeof createPromptDialog>;
  docTemplateDialogBox: ReturnType<typeof createDocTemplateDialog>;
  csvDialogBox: ReturnType<typeof createCsvDialog>;
  lintDialogBox: ReturnType<typeof createLintDialog>;
  historyDialogBox: ReturnType<typeof createHistoryDialog>;
  knowledgeGraphDialogBox: ReturnType<typeof createKnowledgeGraphDialog>;
  openHistoryDialog(): Promise<void>;
}

/** 编辑器内置对话框：图片重命名、输入、CSV、Markdown 检查、历史版本、知识图谱等。 */
export function createEditorDialogs(deps: EditorDialogsDeps): EditorDialogs {
  const { editor } = deps;

  const imageRenameDialogBox = createImageRenameDialog({
    dialog: imageRenameDialog,
    form: imageRenameForm,
    input: imageRenameInput,
    error: imageRenameError,
    closeButton: imageRenameClose,
    cancelButton: imageRenameCancel,
  });

  const promptDialogBox = createPromptDialogBox();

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
      deps.createDocumentFromTemplate(template, content, title);
    },
  });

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
    renderMarkdown: (markdown) => deps.getTranslateFlow().renderMarkdownSafeUiFragment(markdown),
    onInsert: (table) => {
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
    renderMarkdown: (markdown) => deps.getTranslateFlow().renderMarkdownUiFragment(markdown),
    copyText: (text) => writeClipboard(text),
    onRestore: (content) => {
      deps.captureHistoryForActive('before-restore');
      editor.replaceDocument(content);
      toast(t('已恢复历史版本，可用 Ctrl+Z 撤销'), 'success');
    },
    onClear: async (docKey) => {
      const ok = await deps.confirmAsk(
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
      void deps.openPath(path);
    },
  });

  async function openHistoryDialog(): Promise<void> {
    const docKey = deps.getActiveHistoryKey();
    try {
      await addHistorySnapshot(docKey, editor.getValue(), 'auto');
    } catch {
      /* 快照写入失败时仍打开历史面板 */
    }
    historyDialogBox.open({ docKey, title: deps.getFileName() });
  }

  return {
    imageRenameDialogBox,
    promptDialogBox,
    docTemplateDialogBox,
    csvDialogBox,
    lintDialogBox,
    historyDialogBox,
    knowledgeGraphDialogBox,
    openHistoryDialog,
  };
}

function createPromptDialogBox() {
  return createPromptDialog({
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
}
