// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { type AiFlowDeps, aiWritingFileNameFor, createAiFlow } from '../../src/ai/ai-flow.js';
import { DEFAULT_SETTINGS } from '../../src/settings/settings.js';

function flowWith(overrides: Partial<AiFlowDeps> = {}) {
  const deps: AiFlowDeps = {
    getSettings: () => ({ ...DEFAULT_SETTINGS, aiPrompts: '' }),
    isServiceConfigured: () => true,
    showNotice: vi.fn(),
    openSettings: vi.fn(),
    requireLicense: () => true,
    getSelectedText: () => '',
    getValue: () => '',
    getSelectionEnd: () => 0,
    getFileName: () => 'note.md',
    openAiDialog: vi.fn(),
    showDocument: vi.fn(async () => undefined),
    replaceSelection: vi.fn(),
    replaceDocument: vi.fn(),
    insertAfterSelection: vi.fn(),
    openPromptTemplateDialog: vi.fn(),
    ...overrides,
  };
  return { deps, flow: createAiFlow(deps) };
}

describe('ai-flow', () => {
  it('aiWritingFileNameFor 清理动作名并保留文档基名', () => {
    expect(aiWritingFileNameFor('note.md', 'polish')).toBe('note.润色.md');
    expect(aiWritingFileNameFor('a/b.markdown', 'custom / name')).toBe('a/b.custom-name.md');
    expect(aiWritingFileNameFor('.md', '***')).toBe('未命名.***.md');
  });

  it('runAiWriting 按选区与动作决定作用范围和结果应用方式', () => {
    const openAiDialog = vi.fn();
    const { flow } = flowWith({
      getSelectedText: () => '选中的文本',
      getValue: () => '全文',
      openAiDialog,
    });
    flow.runAiWriting('polish');
    expect(openAiDialog).toHaveBeenCalledWith({
      action: 'polish',
      text: '选中的文本',
      scopeLabel: 'selection',
      applyMode: 'replace-selection',
    });

    openAiDialog.mockClear();
    flow.runAiWriting('summarize');
    expect(openAiDialog).toHaveBeenCalledWith({
      action: 'summarize',
      text: '选中的文本',
      scopeLabel: 'selection',
      applyMode: 'insert',
    });

    const noSelection = flowWith({ getValue: () => '整篇文档', openAiDialog });
    noSelection.flow.runAiWriting('rewrite');
    expect(openAiDialog).toHaveBeenLastCalledWith({
      action: 'rewrite',
      text: '整篇文档',
      scopeLabel: 'document',
      applyMode: 'replace-document',
    });
  });

  it('continue 只保留光标前最近 4000 个字符', () => {
    const openAiDialog = vi.fn();
    const long = `${'a'.repeat(5000)}END`;
    const { flow } = flowWith({
      getValue: () => long,
      getSelectionEnd: () => long.length,
      openAiDialog,
    });
    flow.runAiWriting('continue');
    const payload = openAiDialog.mock.calls[0]?.[0];
    expect(payload.text).toHaveLength(4000);
    expect(payload.text.endsWith('END')).toBe(true);
    expect(payload.scopeLabel).toBe('cursor');
    expect(payload.applyMode).toBe('insert');
  });

  it('空文档提示且不打开对话框；未配置服务提示设置入口', () => {
    const openAiDialog = vi.fn();
    const { flow } = flowWith({ getValue: () => '   ', openAiDialog });
    flow.runAiWriting('polish');
    expect(openAiDialog).not.toHaveBeenCalled();

    const showNotice = vi.fn();
    const openSettings = vi.fn();
    const unconfigured = flowWith({
      isServiceConfigured: () => false,
      showNotice,
      openSettings,
    });
    expect(unconfigured.flow.ensureAiServiceConfigured()).toBe(false);
    expect(showNotice).toHaveBeenCalledTimes(1);
    showNotice.mock.calls[0]?.[1]?.run();
    expect(openSettings).toHaveBeenCalledTimes(1);
  });

  it('applyAiResult 与 openAiResultInNewTab 遵守许可门禁并使用文件名', async () => {
    const insertAfterSelection = vi.fn();
    const showDocument = vi.fn(async () => undefined);
    let licensed = false;
    const { flow } = flowWith({
      getFileName: () => 'doc.md',
      insertAfterSelection,
      showDocument,
      requireLicense: () => licensed,
    });
    flow.applyAiResult('结果', 'insert');
    expect(insertAfterSelection).not.toHaveBeenCalled();
    await flow.openAiResultInNewTab('结果', 'polish');
    expect(showDocument).not.toHaveBeenCalled();
    licensed = true;
    flow.applyAiResult('结果', 'insert');
    expect(insertAfterSelection).toHaveBeenCalledWith('结果');
    await flow.openAiResultInNewTab('结果', 'polish');
    expect(showDocument).toHaveBeenCalledWith('doc.润色.md', '结果', null, null);
  });
});
