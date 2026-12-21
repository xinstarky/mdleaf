import { createProcessor, gfm } from '@mdleaf/core';
import { describe, expect, it } from 'vitest';
import { taskSourceLines } from '../../src/editor/task-list.js';

function render(markdown: string): string {
  const processor = createProcessor({ plugins: [...gfm(), taskSourceLines()] });
  return processor.toHtml(markdown);
}

describe('taskSourceLines', () => {
  it('给任务项标上源码行号', () => {
    const html = render('- [ ] todo\n- [x] done\n');
    expect(html).toContain('<li data-task-line="1"><input type="checkbox" disabled /> todo</li>');
    expect(html).toContain(
      '<li data-task-line="2"><input type="checkbox" checked disabled /> done</li>',
    );
  });

  it('普通列表项不受影响', () => {
    expect(render('- one\n- two\n')).not.toContain('data-task-line');
  });

  it('嵌套任务使用各自的行号', () => {
    const html = render('- [ ] parent\n  - [x] child\n');
    expect(html).toContain('data-task-line="1"');
    expect(html).toContain('data-task-line="2"');
  });
});
