// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { installDomFixture } from '../dom-fixture.js';

installDomFixture();

const { createWorkspaceFileFlow, templateDocumentBaseName } = await import(
  '../../src/workspace/file-flow.js'
);

function makeFlow(overrides: Record<string, unknown> = {}) {
  const recent: unknown[] = [];
  const deps = {
    requireLicense: () => true,
    closePopovers: vi.fn(),
    showDocument: vi.fn(async () => undefined),
    getCurrentPath: () => null,
    getExternalWatch: () => null,
    getWorkspaceController: () => null,
    getRecentFiles: () => recent,
    setRecentFiles: vi.fn((files: unknown[]) => {
      recent.length = 0;
      recent.push(...files);
    }),
    ...overrides,
  };
  return {
    deps,
    flow: createWorkspaceFileFlow(deps as unknown as Parameters<typeof createWorkspaceFileFlow>[0]),
  };
}

describe('file-flow', () => {
  it('templateDocumentBaseName 清理标题并回退到模板名/默认名', () => {
    expect(templateDocumentBaseName(' 周报 / 2026 ', '周报')).toBe('周报-2026');
    expect(templateDocumentBaseName('   ', 'Tech')).toBe('Tech');
    expect(templateDocumentBaseName('', '')).toBe('未命名');
    expect(templateDocumentBaseName('a'.repeat(80), 'x')).toHaveLength(60);
  });

  it('newFile 受许可保护并关闭弹层后打开新标签页', async () => {
    const blocked = makeFlow({ requireLicense: () => false });
    await blocked.flow.newFile();
    expect(blocked.deps.closePopovers).not.toHaveBeenCalled();
    expect(blocked.deps.showDocument).not.toHaveBeenCalled();

    const allowed = makeFlow();
    await allowed.flow.newFile();
    expect(allowed.deps.closePopovers).toHaveBeenCalledTimes(1);
    expect(allowed.deps.showDocument).toHaveBeenCalledWith('未命名.md', '', null, null);
  });

  it('createDocumentFromTemplate 生成清理后的文件名并提示成功', () => {
    const { deps, flow } = makeFlow();
    flow.createDocumentFromTemplate(
      { id: 'weekly', name: '周报', content: '# 周报', builtin: true },
      '# 内容',
      ' 我的周报 ',
    );
    expect(deps.showDocument).toHaveBeenCalledWith('我的周报.md', '# 内容', null, null, false);
  });

  it('loadSample 载入示例文档；浏览器端 rememberRecent 不写记录', async () => {
    const { deps, flow } = makeFlow();
    await flow.loadSample();
    expect(deps.showDocument).toHaveBeenCalledTimes(1);
    flow.rememberRecent('/tmp/a.md', 'a.md');
    expect(deps.setRecentFiles).not.toHaveBeenCalled();
  });

  it('writeHandle 完整写入并关闭可写流', async () => {
    const write = vi.fn(async () => undefined);
    const close = vi.fn(async () => undefined);
    const handle = { createWritable: vi.fn(async () => ({ write, close })) };
    const { flow } = makeFlow();
    await flow.writeHandle(handle as unknown as FileSystemFileHandle, '内容');
    expect(write).toHaveBeenCalledWith('内容');
    expect(close).toHaveBeenCalledTimes(1);
  });
});
