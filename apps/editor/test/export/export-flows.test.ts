// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { installDomFixture } from '../dom-fixture.js';

installDomFixture();

const {
  bytesToBase64,
  createExportFlows,
  normalizePathForCompare,
  siteImageMime,
  staticSiteEntries,
  workspaceFolderName,
} = await import('../../src/export/export-flows.js');
const { DEFAULT_SETTINGS } = await import('../../src/settings/settings.js');

describe('export-flows helpers', () => {
  it('normalizePathForCompare 统一斜杠、去掉尾部斜杠并忽略大小写', () => {
    expect(normalizePathForCompare('C:\\Docs\\Notes\\')).toBe('c:/docs/notes');
    expect(normalizePathForCompare('/a/b///')).toBe('/a/b');
    expect(normalizePathForCompare('C:\\Docs')).toBe(normalizePathForCompare('c:/docs'));
  });

  it('siteImageMime 按扩展名返回 MIME 并回退到二进制流', () => {
    expect(siteImageMime('/a/B.PNG')).toBe('image/png');
    expect(siteImageMime('/a/pic.jpeg')).toBe('image/jpeg');
    expect(siteImageMime('/a/pic.svg')).toBe('image/svg+xml');
    expect(siteImageMime('/a/file.bin')).toBe('application/octet-stream');
    expect(siteImageMime('/a/noext')).toBe('application/octet-stream');
  });

  it('bytesToBase64 处理空数组与跨分块的长字节', () => {
    expect(bytesToBase64(new Uint8Array())).toBe('');
    expect(bytesToBase64(new Uint8Array([104, 105]))).toBe(btoa('hi'));
    const long = new Uint8Array(0x8000 + 5).fill(65);
    expect(bytesToBase64(long)).toBe(btoa('A'.repeat(0x8000 + 5)));
  });

  it('workspaceFolderName 去掉尾部路径分隔符', () => {
    expect(workspaceFolderName('/home/user/notes/')).toBe('notes');
    expect(workspaceFolderName('C:\\Docs\\Notes\\')).toBe('Notes');
    expect(workspaceFolderName('/')).toBe('/');
  });

  it('staticSiteEntries 过滤工作区外条目并为无标题页面回退到文件名', () => {
    const knowledge = {
      entries: [
        { path: '/workspace/a.md', title: 'A', tags: [], links: [] },
        { path: '/workspace/notes/.md', title: '', tags: [], links: [] },
        { path: '/other/b.md', title: 'B', tags: [], links: [] },
      ],
      resolveLink: () => null,
      backlinks: () => [],
      tagGroups: () => [],
    };
    const entries = staticSiteEntries('/workspace', knowledge as never);
    expect(entries).toEqual([
      {
        path: '/workspace/a.md',
        relative: 'a.md',
        htmlRelative: 'a.html',
        title: 'A',
      },
      {
        path: '/workspace/notes/.md',
        relative: 'notes/.md',
        htmlRelative: 'notes/未命名.html',
        title: '未命名',
      },
    ]);
  });

  it('无许可时导出流程直接返回', async () => {
    const requireLicense = vi.fn(() => false);
    const flows = createExportFlows({
      getSettings: () => ({ ...DEFAULT_SETTINGS }),
      getTheme: () => 'light',
      getFileName: () => 'doc.md',
      getWorkspaceController: () => null,
      getKnowledgeIndex: () => null,
      getKnowledgeRoot: () => null,
      refreshKnowledgeIndex: vi.fn(async () => undefined),
      requireLicense,
      ensureTranslationConfigured: vi.fn(() => true),
      getPreviewOptions: () => ({ theme: 'light', math: false, mermaid: false }),
      renderMarkdownFragment: () => '',
      renderMarkdownSafeFragment: () => '',
      getCurrentTranslation: () => null,
      imageTools: { resolveExportImage: vi.fn(async () => null) },
      openBatchExportDialog: vi.fn(),
      openStaticSiteDialog: vi.fn(),
      lanShareOpen: vi.fn(),
      lanShareSetGenerating: vi.fn(),
      lanShareSetInfo: vi.fn(),
      lanShareSetError: vi.fn(),
    } as unknown as Parameters<typeof createExportFlows>[0]);
    await flows.exportDocument();
    await flows.exportWord();
    await flows.exportEpub();
    expect(requireLicense).toHaveBeenCalledTimes(3);
  });

  it('双语导出无译文时先检查翻译配置，未配置返回，已配置保留原提示', async () => {
    const makeFlows = (ensureTranslationConfigured: () => boolean) =>
      createExportFlows({
        getSettings: () => ({ ...DEFAULT_SETTINGS }),
        getTheme: () => 'light',
        getFileName: () => 'doc.md',
        getWorkspaceController: () => null,
        getKnowledgeIndex: () => null,
        getKnowledgeRoot: () => null,
        refreshKnowledgeIndex: vi.fn(async () => undefined),
        requireLicense: () => true,
        ensureTranslationConfigured,
        getPreviewOptions: () => ({ theme: 'light', math: false, mermaid: false }),
        renderMarkdownFragment: () => '',
        renderMarkdownSafeFragment: () => '',
        getCurrentTranslation: () => null,
        imageTools: { resolveExportImage: vi.fn(async () => null) },
        openBatchExportDialog: vi.fn(),
        openStaticSiteDialog: vi.fn(),
        lanShareOpen: vi.fn(),
        lanShareSetGenerating: vi.fn(),
        lanShareSetInfo: vi.fn(),
        lanShareSetError: vi.fn(),
      } as unknown as Parameters<typeof createExportFlows>[0]);

    const toasts = document.getElementById('toasts');
    if (toasts !== null) toasts.replaceChildren();
    const ensureUnconfigured = vi.fn(() => false);
    await makeFlows(ensureUnconfigured).exportBilingual();
    expect(ensureUnconfigured).toHaveBeenCalledTimes(1);
    expect(document.getElementById('toasts')?.textContent ?? '').not.toContain(
      '请先在预览区切换到「译文」生成翻译后再导出',
    );

    const ensureConfigured = vi.fn(() => true);
    await makeFlows(ensureConfigured).exportBilingual();
    expect(ensureConfigured).toHaveBeenCalledTimes(1);
    expect(document.getElementById('toasts')?.textContent ?? '').toContain(
      '请先在预览区切换到「译文」生成翻译后再导出',
    );
  });
});
