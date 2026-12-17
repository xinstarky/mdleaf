// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createImageTools, imageMime, trimImageCache } from '../src/image-tools.js';

function setDesktop(invoke: (command: string, args?: Record<string, unknown>) => unknown): void {
  (window as unknown as { __TAURI__?: unknown }).__TAURI__ = { core: { invoke } };
}

function setup(currentPath: string | null = null) {
  const inserted: { alt: string; src: string }[] = [];
  const lightbox = document.createElement('div');
  lightbox.hidden = true;
  const lightboxImage = document.createElement('img');
  const lightboxClose = document.createElement('button');
  const imageInput = document.createElement('input');
  const tools = createImageTools({
    editor: {
      insertImage: (alt: string, src: string) => {
        inserted.push({ alt, src });
      },
    },
    getCurrentPath: () => currentPath,
    lightbox,
    lightboxImage,
    lightboxClose,
    imageInput,
  });
  return { tools, inserted, lightbox, lightboxImage };
}

afterEach(() => {
  delete (window as unknown as { __TAURI__?: unknown }).__TAURI__;
  vi.restoreAllMocks();
});

describe('image-tools', () => {
  it('根据扩展名推断 MIME', () => {
    expect(imageMime('a.PNG')).toBe('image/png');
    expect(imageMime('a.jpeg')).toBe('image/jpeg');
    expect(imageMime('a.avif')).toBe('image/avif');
    expect(imageMime('a.unknown')).toBe('application/octet-stream');
  });

  it('只在桌面端且有文件路径时解析相对图片', () => {
    const { tools } = setup('C:\\docs\\note.md');
    expect(tools.resolveImage('img/a.png')).toBeNull();

    setDesktop(() => undefined);
    expect(tools.resolveImage('https://example.com/a.png')).toBeNull();
    expect(tools.resolveImage('#anchor')).toBeNull();
    expect(tools.resolveImage('C:\\pics\\a.png')).toBe('C:\\pics\\a.png');
    expect(tools.resolveImage('/pics/a.png')).toBe('/pics/a.png');
    expect(tools.resolveImage('img\\a.png')).toBe('C:\\docs\\img\\a.png');
    expect(tools.resolveImage('a%20b.png')).toBe('C:\\docs\\a b.png');
  });

  it('拒绝含 .. 的图片引用，编码绕过也挡住', () => {
    const { tools } = setup('C:\\docs\\note.md');
    setDesktop(() => undefined);
    expect(tools.resolveImage('../secret.png')).toBeNull();
    expect(tools.resolveImage('..\\secret.png')).toBeNull();
    expect(tools.resolveImage('img/../../secret.png')).toBeNull();
    // %2e%2e 解码后才出现 ..，所以解码前后各查一次
    expect(tools.resolveImage('%2e%2e/secret.png')).toBeNull();
    expect(tools.resolveImage('assets/%2e%2e%2f%2e%2e%2fsecret.png')).toBeNull();
    // 正常相对路径不受影响
    expect(tools.resolveImage('assets/ok.png')).toBe('C:\\docs\\assets\\ok.png');
    // 单个 . 段不是越界，按正常相对路径处理
    expect(tools.resolveImage('a/./b.png')).toBe('C:\\docs\\a\\b.png');
  });

  it('图片缓存按总字节淘汰最旧条目', () => {
    const cache = new Map([
      ['a', { url: 'blob:a', bytes: 60 }],
      ['b', { url: 'blob:b', bytes: 60 }],
      ['c', { url: 'blob:c', bytes: 20 }],
    ]);
    // 140 > 100 → 先淘汰 a，再看是否仍然超限
    const revoked = trimImageCache(cache, 100);
    expect(revoked).toEqual(['blob:a']);
    expect([...cache.keys()]).toEqual(['b', 'c']);

    // 没超预算就不动
    expect(trimImageCache(cache, 1000)).toEqual([]);
    expect(cache.size).toBe(2);

    // 淘汰要一直进行到不再超限，而不是只淘汰一条：70+60+50=180 > 100，
    // 淘汰 70 后仍有 110 > 100，需再淘汰 60
    const big = new Map([
      ['x', { url: 'blob:x', bytes: 70 }],
      ['y', { url: 'blob:y', bytes: 60 }],
      ['z', { url: 'blob:z', bytes: 50 }],
    ]);
    expect(trimImageCache(big, 100)).toEqual(['blob:x', 'blob:y']);
    expect([...big.keys()]).toEqual(['z']);
  });

  it('桌面端插入图片时写入文档旁的 assets 并插入相对路径', async () => {
    const calls: { command: string; args: Record<string, unknown> | undefined }[] = [];
    setDesktop((command, args) => {
      calls.push({ command, args });
      return undefined;
    });
    const { tools, inserted } = setup('C:\\docs\\note.md');
    const file = new File([new Uint8Array([1, 2, 3])], 'pic.png', { type: 'image/png' });

    await tools.insertImageFile(file);
    expect(inserted).toHaveLength(1);
    expect(inserted[0]?.alt).toBe('pic');
    expect(inserted[0]?.src).toMatch(/^assets\/image-\d+\.png$/u);

    const write = calls.find((call) => call.command === 'write_binary');
    expect(write?.args?.path).toMatch(/^C:\\docs\\assets[\\/]image-\d+\.png$/u);
  });

  it('浏览器端回退为 data URL 插入', async () => {
    const { tools, inserted } = setup(null);
    const file = new File(['hello'], 'pic.png', { type: 'image/png' });
    await tools.insertImageFile(file);
    expect(inserted).toHaveLength(1);
    expect(inserted[0]?.src.startsWith('data:image/png;base64,')).toBe(true);
  });

  it('非图片类型直接忽略', async () => {
    const { tools, inserted } = setup(null);
    await tools.insertImageFile(new File(['x'], 'a.txt', { type: 'text/plain' }));
    expect(inserted).toEqual([]);
  });

  it('灯箱显示图片并在关闭后清理', async () => {
    const { tools, lightbox, lightboxImage } = setup();
    tools.openLightbox('blob:x', '示意图');
    expect(lightbox.hidden).toBe(false);
    expect(lightboxImage.src).toBe('blob:x');
    expect(lightboxImage.alt).toBe('示意图');

    tools.closeLightbox();
    expect(lightbox.classList.contains('show')).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 180));
    expect(lightbox.hidden).toBe(true);
    expect(lightboxImage.src).toBe('');
  });
});
