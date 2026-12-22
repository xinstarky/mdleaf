// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { createNotice } from '../../src/ui/notice.js';

function setup() {
  const container = document.createElement('div');
  const text = document.createElement('span');
  const action = document.createElement('button');
  container.hidden = true;
  action.hidden = true;
  container.append(text, action);
  document.body.append(container);
  const notice = createNotice({ container, text, action });
  return { container, text, action, notice };
}

describe('notice controller', () => {
  it('显示消息、语气与操作按钮', () => {
    const { container, text, action, notice } = setup();
    const run = vi.fn();
    notice.show('已保存失败', { label: '重试', run }, 'info');
    expect(container.hidden).toBe(false);
    expect(container.dataset.tone).toBe('info');
    expect(text.textContent).toBe('已保存失败');
    expect(action.hidden).toBe(false);
    expect(action.textContent).toBe('重试');
    expect(notice.getActionHandler()).toBe(run);
  });

  it('没有操作时隐藏按钮并清空处理函数', () => {
    const { container, action, notice } = setup();
    notice.show('普通提示');
    expect(container.dataset.tone).toBe('danger');
    expect(action.hidden).toBe(true);
    expect(action.textContent).toBe('');
    expect(notice.getActionHandler()).toBeNull();
  });

  it('可通过 setActionHandler 替换处理函数', () => {
    const { notice } = setup();
    const first = vi.fn();
    const second = vi.fn();
    notice.show('x', { label: 'ok', run: first });
    notice.setActionHandler(second);
    expect(notice.getActionHandler()).toBe(second);
  });
});
