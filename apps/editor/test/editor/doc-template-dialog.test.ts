// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createDocTemplateDialog,
  type DocTemplateDialogElements,
} from '../../src/editor/doc-template-dialog.js';
import { type DocTemplate, listDocTemplates } from '../../src/editor/doc-templates.js';
import { fakeDialog } from '../helpers.js';

const TEMPLATES: DocTemplate[] = listDocTemplates(
  ['=== 会议记录 ===', '# {{title}}', '日期：{{date}}', '参会人：{{attendees}}'].join('\n'),
);

const NO_VAR_TEMPLATE: DocTemplate = {
  id: 'custom:固定',
  name: '固定',
  content: '# 固定内容',
  builtin: false,
};

function setup() {
  const { dialog, showModal, close } = fakeDialog();
  const closeButton = document.createElement('button');
  const select = document.createElement('select');
  const fields = document.createElement('div');
  const cancelButton = document.createElement('button');
  const runButton = document.createElement('button');
  document.body.append(dialog, closeButton, select, fields, cancelButton, runButton);

  const onRun = vi.fn();
  const elements: DocTemplateDialogElements = {
    dialog,
    closeButton,
    select,
    fields,
    cancelButton,
    runButton,
  };
  const controller = createDocTemplateDialog({ elements, onRun });
  return {
    controller,
    dialog,
    showModal,
    close,
    closeButton,
    select,
    fields,
    cancelButton,
    runButton,
    onRun,
  };
}

function inputFor(container: HTMLElement, name: string): HTMLInputElement {
  const input = container.querySelector<HTMLInputElement>(`input[data-doc-template-var="${name}"]`);
  if (input === null) throw new Error(`missing input ${name}`);
  return input;
}

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('doc-template-dialog', () => {
  it('打开时填充模板选项与变量字段，并聚焦第一个输入框', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 0, 5, 9, 7));
    const ctx = setup();
    ctx.controller.open(TEMPLATES);
    expect(ctx.showModal).toHaveBeenCalledTimes(1);
    const options = [...ctx.select.options];
    expect(options.map((option) => option.textContent)).toEqual([
      '周报',
      '技术文档',
      '读书笔记',
      '论文',
      '会议记录',
    ]);
    expect(ctx.select.value).toBe('weekly');
    const labels = [...ctx.fields.querySelectorAll('label')].map((label) => label.textContent);
    expect(labels).toEqual(['标题', '日期']);
    expect(inputFor(ctx.fields, 'title').value).toBe('');
    expect(inputFor(ctx.fields, 'title').placeholder).toBe('未命名');
    expect(inputFor(ctx.fields, 'date').value).toBe('2026-01-05');
    expect(document.activeElement).toBe(inputFor(ctx.fields, 'title'));
  });

  it('切换模板保留本次会话已填写/修改的值', () => {
    const ctx = setup();
    ctx.controller.open(TEMPLATES);
    const title = inputFor(ctx.fields, 'title');
    title.value = '第一周周报';
    title.dispatchEvent(new Event('input'));
    const date = inputFor(ctx.fields, 'date');
    date.value = '2026-02-01';
    date.dispatchEvent(new Event('input'));

    ctx.select.value = 'tech';
    ctx.select.dispatchEvent(new Event('change'));
    expect(inputFor(ctx.fields, 'title').value).toBe('第一周周报');
    expect(inputFor(ctx.fields, 'date').value).toBe('2026-02-01');

    ctx.select.value = 'weekly';
    ctx.select.dispatchEvent(new Event('change'));
    expect(inputFor(ctx.fields, 'title').value).toBe('第一周周报');
    expect(inputFor(ctx.fields, 'date').value).toBe('2026-02-01');
  });

  it('创建文档时回调渲染后的内容与标题并关闭对话框', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 0, 5, 9, 7));
    const ctx = setup();
    ctx.controller.open(TEMPLATES);
    const title = inputFor(ctx.fields, 'title');
    title.value = ' 第 1 周周报 ';
    title.dispatchEvent(new Event('input'));
    inputFor(ctx.fields, 'date').value = '2026-01-09';
    ctx.runButton.click();

    expect(ctx.onRun).toHaveBeenCalledTimes(1);
    const [template, content, outTitle] = ctx.onRun.mock.calls[0] as [DocTemplate, string, string];
    expect(template.id).toBe('weekly');
    expect(outTitle).toBe('第 1 周周报');
    expect(content).toContain('title: " 第 1 周周报 "');
    expect(content).toContain('date: "2026-01-09"');
    expect(content).toContain('> 2026-01-09 周报');
    expect(ctx.close).toHaveBeenCalledTimes(1);
  });

  it('自定义变量字段出现并可填写渲染', () => {
    const ctx = setup();
    ctx.controller.open(TEMPLATES);
    ctx.select.value = 'custom:会议记录';
    ctx.select.dispatchEvent(new Event('change'));
    const labels = [...ctx.fields.querySelectorAll('label')].map((label) => label.textContent);
    expect(labels).toEqual(['标题', '日期', 'attendees']);
    const title = inputFor(ctx.fields, 'title');
    title.value = '周会';
    title.dispatchEvent(new Event('input'));
    const attendees = inputFor(ctx.fields, 'attendees');
    attendees.value = '张三、李四';
    attendees.dispatchEvent(new Event('input'));
    ctx.runButton.click();

    const [template, content, outTitle] = ctx.onRun.mock.calls[0] as [DocTemplate, string, string];
    expect(template.id).toBe('custom:会议记录');
    expect(outTitle).toBe('周会');
    expect(content).toContain('# 周会');
    expect(content).toContain('参会人：张三、李四');
  });

  it('无变量模板显示提示', () => {
    const ctx = setup();
    ctx.controller.open([NO_VAR_TEMPLATE]);
    expect(ctx.fields.querySelector('.doc-template-no-vars')?.textContent).toBe(
      '该模板没有变量，点击「创建文档」直接生成',
    );
    expect(ctx.fields.querySelectorAll('input')).toHaveLength(0);
    ctx.runButton.click();
    expect(ctx.onRun).toHaveBeenCalledWith(NO_VAR_TEMPLATE, '# 固定内容', '');
  });

  it('取消、关闭与 Esc 只关闭对话框，不触发回调', () => {
    const ctx = setup();
    ctx.controller.open(TEMPLATES);
    ctx.cancelButton.click();
    expect(ctx.close).toHaveBeenCalledTimes(1);
    ctx.closeButton.click();
    expect(ctx.close).toHaveBeenCalledTimes(2);
    const cancelEvent = new Event('cancel', { cancelable: true });
    ctx.dialog.dispatchEvent(cancelEvent);
    expect(cancelEvent.defaultPrevented).toBe(true);
    expect(ctx.close).toHaveBeenCalledTimes(3);
    expect(ctx.onRun).not.toHaveBeenCalled();
  });

  it('模板列表为空时不打开对话框', () => {
    const ctx = setup();
    ctx.controller.open([]);
    expect(ctx.showModal).not.toHaveBeenCalled();
    ctx.runButton.click();
    expect(ctx.onRun).not.toHaveBeenCalled();
  });
});
