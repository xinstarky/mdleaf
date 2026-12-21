import { describe, expect, it, vi } from 'vitest';
import { type BatchExportOptions, exportBatchWorkspace } from '../../src/export/batch-export.js';

function options(overrides: Partial<BatchExportOptions> = {}): BatchExportOptions {
  return {
    sourceRoot: '/workspace',
    destDir: '/out',
    format: 'html',
    listFiles: vi.fn(async () => ['/workspace/note.md', '/workspace/sub/deep.md']),
    renderHtml: vi.fn(async (file: string) => `<html>${file}</html>`),
    writeText: vi.fn(async () => undefined),
    htmlToPdf: vi.fn(async () => undefined),
    ...overrides,
  };
}

describe('exportBatchWorkspace', () => {
  it('html 模式保留相对目录结构写出 .html 文件', async () => {
    const opts = options({ format: 'html' });
    const result = await exportBatchWorkspace(opts);
    expect(result).toEqual({ html: 2, pdf: 0, failed: [] });
    expect(opts.writeText).toHaveBeenNthCalledWith(
      1,
      '/out/note.html',
      '<html>/workspace/note.md</html>',
    );
    expect(opts.writeText).toHaveBeenNthCalledWith(
      2,
      '/out/sub/deep.html',
      '<html>/workspace/sub/deep.md</html>',
    );
    expect(opts.renderHtml).toHaveBeenCalledTimes(2);
    expect(opts.htmlToPdf).not.toHaveBeenCalled();
  });

  it('pdf 模式调用 htmlToPdf 并写出 .pdf 路径', async () => {
    const opts = options({ format: 'pdf' });
    const result = await exportBatchWorkspace(opts);
    expect(result).toEqual({ html: 0, pdf: 2, failed: [] });
    expect(opts.writeText).not.toHaveBeenCalled();
    expect(opts.htmlToPdf).toHaveBeenNthCalledWith(
      1,
      '<html>/workspace/note.md</html>',
      '/out/note.pdf',
    );
    expect(opts.htmlToPdf).toHaveBeenNthCalledWith(
      2,
      '<html>/workspace/sub/deep.md</html>',
      '/out/sub/deep.pdf',
    );
  });

  it('both 模式同时生成 HTML 与 PDF，且每个文件只渲染一次 HTML', async () => {
    const opts = options({ format: 'both' });
    const result = await exportBatchWorkspace(opts);
    expect(result).toEqual({ html: 2, pdf: 2, failed: [] });
    expect(opts.renderHtml).toHaveBeenCalledTimes(2);
    expect(opts.writeText).toHaveBeenCalledTimes(2);
    expect(opts.htmlToPdf).toHaveBeenCalledTimes(2);
    expect(opts.htmlToPdf).toHaveBeenNthCalledWith(
      1,
      '<html>/workspace/note.md</html>',
      '/out/note.pdf',
    );
  });

  it('Windows 路径按反斜杠拼接', async () => {
    const opts = options({
      sourceRoot: 'C:\\work',
      destDir: 'C:\\out',
      format: 'html',
      listFiles: vi.fn(async () => ['C:\\work\\sub\\a.md']),
    });
    const result = await exportBatchWorkspace(opts);
    expect(result.html).toBe(1);
    expect(opts.writeText).toHaveBeenCalledWith(
      'C:\\out\\sub\\a.html',
      '<html>C:\\work\\sub\\a.md</html>',
    );
  });

  it('单个文件失败记录到 failed 且不中断其余文件', async () => {
    const opts = options({
      format: 'html',
      listFiles: vi.fn(async () => [
        '/workspace/ok.md',
        '/workspace/broken.md',
        '/workspace/also.md',
      ]),
      renderHtml: vi.fn(async (file: string) => {
        if (file.endsWith('broken.md')) throw new Error('boom');
        return `<html>${file}</html>`;
      }),
    });
    const result = await exportBatchWorkspace(opts);
    expect(result).toEqual({ html: 2, pdf: 0, failed: ['broken.md'] });
    expect(opts.writeText).toHaveBeenCalledTimes(2);
  });

  it('空列表返回零计数', async () => {
    const opts = options({ listFiles: vi.fn(async () => []) });
    await expect(exportBatchWorkspace(opts)).resolves.toEqual({ html: 0, pdf: 0, failed: [] });
    expect(opts.renderHtml).not.toHaveBeenCalled();
  });
});
