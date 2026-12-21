// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  type BatchTranslateElements,
  type BatchTranslatePreset,
  type BatchTranslateTab,
  createBatchTranslateDialog,
} from '../../src/translation/batch-translate-dialog.js';
import { fakeDialog } from '../helpers.js';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const TABS: readonly BatchTranslateTab[] = [
  { id: 'a', name: 'a.md', contents: '# A' },
  { id: 'b', name: 'b.md', contents: '# B' },
  { id: 'c', name: 'c.md', contents: '# C' },
];

const EMPTY_TAB: BatchTranslateTab = { id: 'empty', name: 'empty.md', contents: '   ' };

function setup() {
  const { dialog, showModal, close } = fakeDialog();
  const closeButton = document.createElement('button');
  const languageInput = document.createElement('input');
  const selectAllInput = document.createElement('input');
  selectAllInput.type = 'checkbox';
  const listEl = document.createElement('div');
  const errorEl = document.createElement('p');
  errorEl.hidden = true;
  const cancelButton = document.createElement('button');
  cancelButton.textContent = '取消';
  const runButton = document.createElement('button');
  runButton.textContent = '开始翻译';
  document.body.append(
    dialog,
    closeButton,
    languageInput,
    selectAllInput,
    listEl,
    errorEl,
    cancelButton,
    runButton,
  );

  const translate = vi.fn(async (text: string, _target: string, _signal: AbortSignal) => text);
  const onTranslated = vi.fn();
  const onTargetUsed = vi.fn();
  const notify = vi.fn();

  const elements: BatchTranslateElements = {
    dialog,
    closeButton,
    languageInput,
    selectAllInput,
    listEl,
    errorEl,
    cancelButton,
    runButton,
  };

  const batchDialog = createBatchTranslateDialog({
    elements,
    translate,
    onTranslated,
    onTargetUsed,
    notify,
  });

  function rowFor(id: string) {
    const checkbox = listEl.querySelector<HTMLInputElement>(`input[data-batch-tab-id="${id}"]`);
    const row = checkbox?.closest<HTMLElement>('.batch-row') ?? null;
    const status = row?.querySelector<HTMLElement>('.batch-status') ?? null;
    const name = row?.querySelector<HTMLElement>('.batch-name') ?? null;
    const size = row?.querySelector<HTMLElement>('.batch-size') ?? null;
    if (checkbox === null || row === null || status === null) {
      throw new Error(`missing row ${id}`);
    }
    return { checkbox, row, status, name, size };
  }

  return {
    batchDialog,
    dialog,
    showModal,
    close,
    closeButton,
    languageInput,
    selectAllInput,
    listEl,
    errorEl,
    cancelButton,
    runButton,
    translate,
    onTranslated,
    onTargetUsed,
    notify,
    rowFor,
  };
}

async function flush(times = 8): Promise<void> {
  for (let i = 0; i < times; i += 1) await Promise.resolve();
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('batch-translate-dialog', () => {
  it('打开时渲染行、默认勾选、空文档禁用并显示默认目标语言', () => {
    const ctx = setup();
    const preset: BatchTranslatePreset = {
      tabs: [...TABS.slice(0, 2), EMPTY_TAB],
      defaultTarget: '日本語',
    };
    ctx.batchDialog.open(preset);

    expect(ctx.showModal).toHaveBeenCalledTimes(1);
    expect(ctx.languageInput.value).toBe('日本語');
    expect(ctx.errorEl.hidden).toBe(true);
    expect(ctx.listEl.children).toHaveLength(3);

    const a = ctx.rowFor('a');
    expect(a.checkbox.checked).toBe(true);
    expect(a.checkbox.disabled).toBe(false);
    expect(a.name?.textContent).toBe('a.md');
    expect(a.size?.textContent).toBe('3 字符');
    expect(a.status.textContent).toBe('等待中');
    expect(a.status.dataset.tone).toBeUndefined();

    const empty = ctx.rowFor('empty');
    expect(empty.checkbox.checked).toBe(false);
    expect(empty.checkbox.disabled).toBe(true);
    expect(empty.status.textContent).toBe('空文档');
    expect(empty.row.dataset.empty).toBe('true');

    expect(ctx.selectAllInput.checked).toBe(true);
    expect(ctx.selectAllInput.indeterminate).toBe(false);
    expect(ctx.selectAllInput.disabled).toBe(false);
    expect(ctx.cancelButton.textContent).toBe('取消');
    expect(ctx.runButton.disabled).toBe(false);
  });

  it('全选切换与 indeterminate 状态同步，无可选行时禁用全选', () => {
    const ctx = setup();
    ctx.batchDialog.open({ tabs: [...TABS.slice(0, 2), EMPTY_TAB], defaultTarget: 'English' });

    const b = ctx.rowFor('b');
    b.checkbox.checked = false;
    b.checkbox.dispatchEvent(new Event('change'));
    expect(ctx.selectAllInput.checked).toBe(false);
    expect(ctx.selectAllInput.indeterminate).toBe(true);

    ctx.selectAllInput.checked = true;
    ctx.selectAllInput.dispatchEvent(new Event('change'));
    expect(ctx.rowFor('a').checkbox.checked).toBe(true);
    expect(b.checkbox.checked).toBe(true);
    expect(ctx.rowFor('empty').checkbox.checked).toBe(false);
    expect(ctx.selectAllInput.checked).toBe(true);
    expect(ctx.selectAllInput.indeterminate).toBe(false);

    ctx.selectAllInput.checked = false;
    ctx.selectAllInput.dispatchEvent(new Event('change'));
    expect(ctx.rowFor('a').checkbox.checked).toBe(false);
    expect(b.checkbox.checked).toBe(false);
    expect(ctx.selectAllInput.checked).toBe(false);
    expect(ctx.selectAllInput.indeterminate).toBe(false);

    ctx.batchDialog.open({ tabs: [EMPTY_TAB], defaultTarget: 'English' });
    expect(ctx.selectAllInput.checked).toBe(false);
    expect(ctx.selectAllInput.indeterminate).toBe(false);
    expect(ctx.selectAllInput.disabled).toBe(true);
  });

  it('空目标语言与未选标签页给出校验错误', async () => {
    const ctx = setup();
    ctx.batchDialog.open({ tabs: [TABS[0]!], defaultTarget: 'English' });
    ctx.languageInput.value = '   ';
    ctx.runButton.click();
    expect(ctx.translate).not.toHaveBeenCalled();
    expect(ctx.errorEl.hidden).toBe(false);
    expect(ctx.errorEl.textContent).toBe('请先指定目标语言');

    ctx.languageInput.value = 'English';
    const a = ctx.rowFor('a');
    a.checkbox.checked = false;
    a.checkbox.dispatchEvent(new Event('change'));
    ctx.runButton.click();
    expect(ctx.translate).not.toHaveBeenCalled();
    expect(ctx.errorEl.textContent).toBe('请至少选择一个标签页');

    a.checkbox.checked = true;
    a.checkbox.dispatchEvent(new Event('change'));
    ctx.runButton.click();
    await flush();
    expect(ctx.errorEl.hidden).toBe(true);
    expect(ctx.translate).toHaveBeenCalledTimes(1);
  });

  it('按列表顺序串行翻译并打开每个译文、恢复控件', async () => {
    const ctx = setup();
    const first = deferred<string>();
    const second = deferred<string>();
    const signals: AbortSignal[] = [];
    ctx.translate
      .mockImplementationOnce((_text, _target, signal) => {
        signals.push(signal);
        return first.promise;
      })
      .mockImplementationOnce((_text, _target, signal) => {
        signals.push(signal);
        return second.promise;
      });
    ctx.batchDialog.open({ tabs: TABS, defaultTarget: 'English' });
    const c = ctx.rowFor('c');
    c.checkbox.checked = false;
    c.checkbox.dispatchEvent(new Event('change'));

    ctx.runButton.click();
    expect(ctx.translate).toHaveBeenCalledTimes(1);
    expect(ctx.translate).toHaveBeenLastCalledWith('# A', 'English', expect.any(AbortSignal));
    expect(ctx.rowFor('a').status.textContent).toBe('翻译中…');
    expect(ctx.rowFor('b').status.textContent).toBe('等待中');
    expect(c.status.textContent).toBe('未选择');
    expect(ctx.rowFor('a').status.dataset.tone).toBeUndefined();

    expect(ctx.runButton.disabled).toBe(true);
    expect(ctx.languageInput.disabled).toBe(true);
    expect(ctx.selectAllInput.disabled).toBe(true);
    expect(ctx.rowFor('a').checkbox.disabled).toBe(true);
    expect(ctx.cancelButton.textContent).toBe('取消翻译');

    first.resolve('# A EN');
    await flush();
    expect(ctx.onTranslated).toHaveBeenCalledWith(TABS[0], '# A EN', 'English');
    expect(ctx.rowFor('a').status.textContent).toBe('已完成');
    expect(ctx.rowFor('a').status.dataset.tone).toBe('success');
    expect(ctx.translate).toHaveBeenCalledTimes(2);
    expect(ctx.translate).toHaveBeenLastCalledWith('# B', 'English', expect.any(AbortSignal));
    expect(signals[0]).not.toBe(signals[1]);
    expect(ctx.rowFor('b').status.textContent).toBe('翻译中…');

    second.resolve('# B EN');
    await flush();
    expect(ctx.onTranslated).toHaveBeenCalledTimes(2);
    expect(ctx.onTranslated).toHaveBeenLastCalledWith(TABS[1], '# B EN', 'English');
    expect(ctx.onTranslated).not.toHaveBeenCalledWith(
      TABS[2],
      expect.anything(),
      expect.anything(),
    );
    expect(ctx.rowFor('b').status.textContent).toBe('已完成');
    expect(c.status.textContent).toBe('未选择');
    expect(ctx.onTargetUsed).toHaveBeenCalledWith('English');
    expect(ctx.notify).toHaveBeenCalledWith('批量翻译完成：成功 2，失败 0', 'success');

    expect(ctx.runButton.disabled).toBe(false);
    expect(ctx.languageInput.disabled).toBe(false);
    expect(ctx.selectAllInput.disabled).toBe(false);
    expect(ctx.rowFor('a').checkbox.disabled).toBe(false);
    expect(ctx.cancelButton.textContent).toBe('取消');
  });

  it('单个失败后继续处理后续标签页并汇总数量', async () => {
    const ctx = setup();
    ctx.translate.mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce('# B EN');
    ctx.batchDialog.open({ tabs: TABS.slice(0, 2), defaultTarget: 'English' });
    ctx.runButton.click();
    await flush();

    const a = ctx.rowFor('a');
    const b = ctx.rowFor('b');
    expect(a.status.textContent).toBe('失败：boom');
    expect(a.status.dataset.tone).toBe('error');
    expect(b.status.textContent).toBe('已完成');
    expect(b.status.dataset.tone).toBe('success');
    expect(ctx.onTranslated).toHaveBeenCalledTimes(1);
    expect(ctx.onTranslated).toHaveBeenCalledWith(TABS[1], '# B EN', 'English');
    expect(ctx.onTargetUsed).toHaveBeenCalledWith('English');
    expect(ctx.notify).toHaveBeenCalledWith('批量翻译完成：成功 1，失败 1', 'success');
    expect(ctx.runButton.disabled).toBe(false);
  });

  it('全部失败时汇总失败数量且不调用 onTargetUsed', async () => {
    const ctx = setup();
    ctx.translate.mockRejectedValue(new Error('nope'));
    ctx.batchDialog.open({ tabs: TABS.slice(0, 2), defaultTarget: 'English' });
    ctx.runButton.click();
    await flush();

    expect(ctx.rowFor('a').status.textContent).toBe('失败：nope');
    expect(ctx.rowFor('b').status.textContent).toBe('失败：nope');
    expect(ctx.onTranslated).not.toHaveBeenCalled();
    expect(ctx.onTargetUsed).not.toHaveBeenCalled();
    expect(ctx.notify).toHaveBeenCalledWith('批量翻译完成：成功 0，失败 2', 'success');
    expect(ctx.rowFor('a').checkbox.disabled).toBe(false);
    expect(ctx.runButton.disabled).toBe(false);
  });

  it('运行中取消会中止当前请求、停止后续队列且不关闭对话框', async () => {
    const ctx = setup();
    const pending = deferred<string>();
    let signal: AbortSignal | undefined;
    ctx.translate.mockImplementationOnce((_text, _target, received: AbortSignal) => {
      signal = received;
      return pending.promise;
    });
    ctx.batchDialog.open({ tabs: TABS, defaultTarget: 'English' });
    ctx.runButton.click();
    expect(ctx.translate).toHaveBeenCalledTimes(1);
    expect(ctx.cancelButton.textContent).toBe('取消翻译');

    ctx.cancelButton.click();
    expect(signal?.aborted).toBe(true);
    expect(ctx.close).not.toHaveBeenCalled();
    expect(ctx.showModal).toHaveBeenCalledTimes(1);
    expect(ctx.rowFor('a').status.textContent).toBe('已取消');
    expect(ctx.rowFor('a').status.dataset.tone).toBe('warning');
    expect(ctx.rowFor('b').status.textContent).toBe('等待中');
    expect(ctx.rowFor('c').status.textContent).toBe('等待中');
    expect(ctx.cancelButton.textContent).toBe('取消');
    expect(ctx.runButton.disabled).toBe(false);
    expect(ctx.languageInput.disabled).toBe(false);
    expect(ctx.selectAllInput.disabled).toBe(false);
    expect(ctx.rowFor('a').checkbox.disabled).toBe(false);
    expect(ctx.notify).toHaveBeenCalledWith('已取消批量翻译', 'info');
    expect(ctx.onTargetUsed).not.toHaveBeenCalled();

    pending.resolve('# late');
    await flush();
    expect(ctx.translate).toHaveBeenCalledTimes(1);
    expect(ctx.onTranslated).not.toHaveBeenCalled();
    expect(ctx.rowFor('a').status.textContent).toBe('已取消');
    expect(ctx.rowFor('b').status.textContent).toBe('等待中');
    expect(ctx.close).not.toHaveBeenCalled();
  });

  it('运行中关闭按钮与 Esc 不关闭对话框', async () => {
    const ctx = setup();
    const pending = deferred<string>();
    let signal: AbortSignal | undefined;
    ctx.translate.mockImplementationOnce((_text, _target, received: AbortSignal) => {
      signal = received;
      return pending.promise;
    });
    ctx.batchDialog.open({ tabs: [TABS[0]!], defaultTarget: 'English' });
    ctx.runButton.click();

    const escEvent = new Event('cancel', { cancelable: true });
    ctx.dialog.dispatchEvent(escEvent);
    expect(escEvent.defaultPrevented).toBe(true);
    expect(ctx.close).not.toHaveBeenCalled();
    expect(signal?.aborted).toBe(false);
    expect(ctx.rowFor('a').status.textContent).toBe('翻译中…');

    ctx.closeButton.click();
    expect(ctx.close).not.toHaveBeenCalled();
    expect(signal?.aborted).toBe(true);
    expect(ctx.rowFor('a').status.textContent).toBe('已取消');
    expect(ctx.cancelButton.textContent).toBe('取消');
    expect(ctx.runButton.disabled).toBe(false);
    expect(ctx.notify).toHaveBeenCalledWith('已取消批量翻译', 'info');

    pending.resolve('# late');
    await flush();
    expect(ctx.onTranslated).not.toHaveBeenCalled();
  });

  it('非运行态取消、关闭与 Esc 允许关闭对话框', () => {
    const ctx = setup();
    ctx.batchDialog.open({ tabs: [TABS[0]!], defaultTarget: 'English' });
    const escEvent = new Event('cancel', { cancelable: true });
    ctx.dialog.dispatchEvent(escEvent);
    expect(escEvent.defaultPrevented).toBe(false);

    ctx.cancelButton.click();
    expect(ctx.close).toHaveBeenCalledTimes(1);

    ctx.batchDialog.open({ tabs: [TABS[0]!], defaultTarget: 'English' });
    ctx.closeButton.click();
    expect(ctx.close).toHaveBeenCalledTimes(2);
  });

  it('关闭后重开时过期异步回调不会更新 DOM 或触发回调', async () => {
    const ctx = setup();
    const pending = deferred<string>();
    let signal: AbortSignal | undefined;
    ctx.translate.mockImplementationOnce((_text, _target, received: AbortSignal) => {
      signal = received;
      return pending.promise;
    });
    ctx.batchDialog.open({ tabs: [TABS[0]!], defaultTarget: 'English' });
    ctx.runButton.click();

    ctx.dialog.close();
    expect(signal?.aborted).toBe(true);
    expect(ctx.close).toHaveBeenCalledTimes(1);

    ctx.batchDialog.open({ tabs: [TABS[1]!], defaultTarget: 'English' });
    expect(ctx.rowFor('b').status.textContent).toBe('等待中');

    pending.resolve('# late');
    await flush();
    expect(ctx.rowFor('b').status.textContent).toBe('等待中');
    expect(ctx.onTranslated).not.toHaveBeenCalled();
    expect(ctx.notify).not.toHaveBeenCalled();
  });

  it('语言输入框 Enter 触发翻译，运行中忽略', async () => {
    const ctx = setup();
    const pending = deferred<string>();
    ctx.translate.mockImplementationOnce(() => pending.promise).mockResolvedValueOnce('# A EN');
    ctx.batchDialog.open({ tabs: [TABS[0]!], defaultTarget: 'English' });

    ctx.languageInput.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }),
    );
    expect(ctx.translate).toHaveBeenCalledTimes(1);
    ctx.languageInput.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }),
    );
    expect(ctx.translate).toHaveBeenCalledTimes(1);
    expect(ctx.cancelButton.textContent).toBe('取消翻译');

    pending.resolve('# A EN');
    await flush();
    expect(ctx.rowFor('a').status.textContent).toBe('已完成');

    ctx.languageInput.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }),
    );
    await flush();
    expect(ctx.translate).toHaveBeenCalledTimes(2);
  });
});
