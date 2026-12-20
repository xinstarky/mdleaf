import type { Settings } from '../settings/settings.js';
import type { SettingsPrompt } from '../settings/settings-prompt.js';
import { t } from '../shared/i18n.js';
import { translationSetupPrompt } from '../translation/setup-prompt.js';
import { type TranslationConfig, translationConfigured } from '../translation/translation.js';
import { toast } from '../ui/toast.js';
import type { AiApplyMode, AiScopeLabel } from './ai-dialog.js';
import {
  AI_WRITING_ACTIONS,
  type AiWritingAction,
  aiWritingActionLabel,
  listPromptTemplates,
  type PromptTemplate,
} from './ai-writing.js';

const AI_WRITING_CONTEXT_LIMIT = 4000;

export function aiWritingFileNameFor(fileName: string, actionKey: string): string {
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

export interface AiFlowDeps {
  getSettings(): Settings;
  getTranslationConfig(): TranslationConfig;
  promptSettings: SettingsPrompt;
  requireLicense(): boolean;
  getSelectedText(): string;
  getValue(): string;
  getSelectionEnd(): number;
  getFileName(): string;
  openAiDialog(payload: {
    action: AiWritingAction;
    text: string;
    scopeLabel: AiScopeLabel;
    applyMode: AiApplyMode;
  }): void;
  showDocument(
    name: string,
    contents: string,
    path: string | null,
    handle: FileSystemFileHandle | null,
    persisted?: boolean,
  ): Promise<void>;
  replaceSelection(text: string): void;
  replaceDocument(text: string): void;
  insertAfterSelection(text: string): void;
  openPromptTemplateDialog(templates: PromptTemplate[]): void;
}

export interface AiFlow {
  ensureAiServiceConfigured(): boolean;
  aiWritingFileName(actionKey: string): string;
  openAiResultInNewTab(text: string, actionKey: string): Promise<void>;
  applyAiResult(text: string, applyMode: AiApplyMode): void;
  runAiWriting(action: AiWritingAction): void;
  runPromptTemplateFlow(): void;
}

export function createAiFlow(deps: AiFlowDeps): AiFlow {
  function ensureAiServiceConfigured(): boolean {
    const config = deps.getTranslationConfig();
    if (translationConfigured(config)) return true;
    deps.promptSettings(translationSetupPrompt(config, 'ai'));
    return false;
  }

  function aiWritingFileName(actionKey: string): string {
    return aiWritingFileNameFor(deps.getFileName(), actionKey);
  }

  async function openAiResultInNewTab(text: string, actionKey: string): Promise<void> {
    if (!deps.requireLicense()) return;
    await deps.showDocument(aiWritingFileName(actionKey), text, null, null);
    toast(t('已在新标签页打开 AI 结果'), 'success');
  }

  function applyAiResult(text: string, applyMode: AiApplyMode): void {
    if (!deps.requireLicense()) return;
    if (applyMode === 'replace-selection') deps.replaceSelection(text);
    else if (applyMode === 'replace-document') deps.replaceDocument(text);
    else deps.insertAfterSelection(text);
    toast(t('已应用 AI 结果'), 'success');
  }

  function runAiWriting(action: AiWritingAction): void {
    if (!deps.requireLicense()) return;
    if (!ensureAiServiceConfigured()) return;
    const selected = deps.getSelectedText();
    const hasSelection = selected.trim() !== '';
    let text: string;
    let scopeLabel: AiScopeLabel;
    let applyMode: AiApplyMode;
    if (action === 'continue') {
      const anchor = deps.getSelectionEnd();
      const context = deps.getValue().slice(0, anchor);
      text =
        context.length > AI_WRITING_CONTEXT_LIMIT
          ? context.slice(-AI_WRITING_CONTEXT_LIMIT)
          : context;
      scopeLabel = 'cursor';
      applyMode = 'insert';
    } else if (action === 'summarize') {
      text = hasSelection ? selected : deps.getValue();
      scopeLabel = hasSelection ? 'selection' : 'document';
      applyMode = 'insert';
    } else if (hasSelection) {
      text = selected;
      scopeLabel = 'selection';
      applyMode = 'replace-selection';
    } else {
      text = deps.getValue();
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
    deps.openAiDialog({ action, text, scopeLabel, applyMode });
  }

  function runPromptTemplateFlow(): void {
    if (!deps.requireLicense()) return;
    if (!ensureAiServiceConfigured()) return;
    const templates = listPromptTemplates(deps.getSettings().aiPrompts);
    deps.openPromptTemplateDialog(templates);
  }

  return {
    ensureAiServiceConfigured,
    aiWritingFileName,
    openAiResultInNewTab,
    applyAiResult,
    runAiWriting,
    runPromptTemplateFlow,
  };
}
