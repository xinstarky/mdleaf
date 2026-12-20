// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  COMPRESS_MAX_EDGE,
  createImageTools,
  imageMime,
  MAX_IMAGE_SOURCE_BYTES,
  MAX_SAVED_IMAGE_BYTES,
  normalizeRenameFileName,
  prepareImageForSave,
  sanitizeAssetBaseName,
  trimImageCache,
} from '../../src/editor/image-tools.js';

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

function stubCanvas(blob: Blob | null) {
  let canvas: HTMLCanvasElement | null = null;
  const drawImage = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
    this: HTMLCanvasElement,
  ) {
    canvas = this;
    return { drawImage } as unknown as CanvasRenderingContext2D;
  } as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(((callback: BlobCallback) => {
    callback(blob);
  }) as never);
  return { drawImage, canvas: () => canvas };
}

afterEach(() => {
  delete (window as unknown as { __TAURI__?: unknown }).__TAURI__;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('sanitizeAssetBaseName', () => {
  it('去掉扩展名并归一化空白与非法字符', () => {
    expect(sanitizeAssetBaseName('photo.png')).toBe('photo');
    expect(sanitizeAssetBaseName('my photo (1).PNG')).toBe('my-photo-(1)');
    expect(sanitizeAssetBaseName('a   b\tc.jpg')).toBe('a-b-c');
    expect(sanitizeAssetBaseName('a/b\\c:d*e?f"g<h>i|j.png')).toBe('a-b-c-d-e-f-g-h-i-j');
    expect(sanitizeAssetBaseName('v1.2.png')).toBe('v1.2');
    expect(sanitizeAssetBaseName('\u0001\u001fname.png')).toBe('name');
  });

  it('折叠连字符并去掉首尾的 . 与 -', () => {
    expect(sanitizeAssetBaseName('--a---b--.png')).toBe('a-b');
    expect(sanitizeAssetBaseName('...foo...')).toBe('foo');
  });

  it('空结果与 Windows 保留名回退为 image', () => {
    expect(sanitizeAssetBaseName('')).toBe('image');
    expect(sanitizeAssetBaseName('.png')).toBe('image');
    expect(sanitizeAssetBaseName('???')).toBe('image');
    expect(sanitizeAssetBaseName('CON')).toBe('image');
    expect(sanitizeAssetBaseName('con.txt')).toBe('image');
    expect(sanitizeAssetBaseName('NUL.png')).toBe('image');
    expect(sanitizeAssetBaseName('COM1.png')).toBe('image');
    expect(sanitizeAssetBaseName('lpt9.png')).toBe('image');
    expect(sanitizeAssetBaseName('console.png')).toBe('console');
  });

  it('截断到 60 字符', () => {
    expect(sanitizeAssetBaseName(`${'a'.repeat(80)}.png`)).toHaveLength(60);
  });
});

describe('normalizeRenameFileName', () => {
  it('无扩展名时沿用原扩展名，缺失时用 png', () => {
    expect(normalizeRenameFileName('note', 'old.png')).toBe('note.png');
    expect(normalizeRenameFileName('note', 'old.PNG')).toBe('note.png');
    expect(normalizeRenameFileName('note', 'old')).toBe('note.png');
    expect(normalizeRenameFileName('note', '')).toBe('note.png');
  });

  it('输入带扩展名时校验并转小写', () => {
    expect(normalizeRenameFileName('Note.PNG', 'old.png')).toBe('Note.png');
    expect(normalizeRenameFileName('note.jpg', 'old.png')).toBe('note.jpg');
    expect(normalizeRenameFileName('note.txt', 'old.png')).toBeNull();
    expect(normalizeRenameFileName('note.', 'old.png')).toBeNull();
  });

  it('归一化主文件名并拒绝空输入', () => {
    expect(normalizeRenameFileName('  spaced name.png ', 'old.png')).toBe('spaced-name.png');
    expect(normalizeRenameFileName('a/b.png', 'old.png')).toBe('a-b.png');
    expect(normalizeRenameFileName('my.photo.png', 'old.png')).toBe('my.photo.png');
    expect(normalizeRenameFileName('', 'old.png')).toBeNull();
    expect(normalizeRenameFileName('   ', 'old.png')).toBeNull();
    expect(normalizeRenameFileName('.png', 'old.png')).toBeNull();
    expect(normalizeRenameFileName('???', 'old.png')).toBe('image.png');
    expect(normalizeRenameFileName('CON', 'old.png')).toBe('image.png');
  });
});

describe('prepareImageForSave', () => {
  it('小图不压缩并关闭 bitmap', async () => {
    const close = vi.fn();
    const createImageBitmap = vi.fn(async () => ({ width: 800, height: 600, close }));
    vi.stubGlobal('createImageBitmap', createImageBitmap);
    const file = new File([new Uint8Array([1, 2, 3])], 'small.png', { type: 'image/png' });
    const prepared = await prepareImageForSave(file);
    expect(prepared.extension).toBe('png');
    expect(prepared.compressed).toBe(false);
    expect([...prepared.bytes]).toEqual([1, 2, 3]);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('超长边图片缩放并转码为 WebP', async () => {
    const close = vi.fn();
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => ({ width: 4000, height: 2000, close })),
    );
    const canvas = stubCanvas(new Blob([new Uint8Array([9, 9, 9])], { type: 'image/webp' }));
    const original = new Uint8Array(10).fill(1);
    const file = new File([original], 'photo.png', { type: 'image/png' });
    const prepared = await prepareImageForSave(file);
    expect(prepared.extension).toBe('webp');
    expect(prepared.compressed).toBe(true);
    expect([...prepared.bytes]).toEqual([9, 9, 9]);
    expect(close).toHaveBeenCalledTimes(1);
    expect(canvas.canvas()?.width).toBe(COMPRESS_MAX_EDGE);
    expect(canvas.canvas()?.height).toBe(1280);
    expect(canvas.drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 2560, 1280);
  });

  it('压缩结果不比原图小时保留原图', async () => {
    const close = vi.fn();
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => ({ width: 4000, height: 2000, close })),
    );
    stubCanvas(new Blob([new Uint8Array(10).fill(9)], { type: 'image/webp' }));
    const original = new Uint8Array(10).fill(1);
    const file = new File([original], 'photo.png', { type: 'image/png' });
    const prepared = await prepareImageForSave(file);
    expect(prepared.extension).toBe('png');
    expect(prepared.compressed).toBe(false);
    expect([...prepared.bytes]).toEqual([...original]);
  });

  it('GIF 与 SVG 不压缩', async () => {
    const createImageBitmap = vi.fn();
    vi.stubGlobal('createImageBitmap', createImageBitmap);
    const gif = await prepareImageForSave(
      new File([new Uint8Array([1])], 'anim.gif', { type: 'image/gif' }),
    );
    const svg = await prepareImageForSave(
      new File(['<svg/>'], 'icon.svg', { type: 'image/svg+xml' }),
    );
    expect(gif).toMatchObject({ extension: 'gif', compressed: false });
    expect(svg).toMatchObject({ extension: 'svg', compressed: false });
    expect(createImageBitmap).not.toHaveBeenCalled();
  });

  it('缺少 createImageBitmap 或抛错时回退原图', async () => {
    vi.stubGlobal('createImageBitmap', undefined);
    const file = new File([new Uint8Array([1, 2])], 'photo.png', { type: 'image/png' });
    const missing = await prepareImageForSave(file);
    expect(missing).toMatchObject({ extension: 'png', compressed: false });
    expect([...missing.bytes]).toEqual([1, 2]);

    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => {
        throw new Error('boom');
      }),
    );
    const failed = await prepareImageForSave(file);
    expect(failed).toMatchObject({ extension: 'png', compressed: false });
    expect([...failed.bytes]).toEqual([1, 2]);
  });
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

  it('拒绝 UNC、设备路径与反斜杠根相对路径，避免触发 SMB 请求', () => {
    const { tools } = setup('C:\\docs\\note.md');
    setDesktop(() => undefined);
    expect(tools.resolveImage('\\\\attacker.example\\share\\probe.png')).toBeNull();
    // 经过 Markdown 链接编码后的写法
    expect(tools.resolveImage('%5C%5Cattacker.example%5Cshare%5Cprobe.png')).toBeNull();
    expect(tools.resolveImage('//attacker.example/share/probe.png')).toBeNull();
    expect(tools.resolveImage('\\pics\\probe.png')).toBeNull();
    expect(tools.resolveImage('\\\\.\\pipe\\probe.png')).toBeNull();
    expect(tools.resolveImage('C:relative.png')).toBeNull();
    expect(tools.canRenameImage('%5C%5Cattacker.example%5Cshare%5Cprobe.png')).toBe(false);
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

  it('桌面端插入图片时按原文件名写入 assets 并插入相对路径', async () => {
    const calls: { command: string; args: Record<string, unknown> | undefined }[] = [];
    setDesktop((command, args) => {
      calls.push({ command, args });
      return undefined;
    });
    vi.stubGlobal('createImageBitmap', undefined);
    const { tools, inserted } = setup('C:\\docs\\note.md');
    const file = new File([new Uint8Array([1, 2, 3])], 'pic.png', { type: 'image/png' });

    await tools.insertImageFile(file);
    expect(inserted).toHaveLength(1);
    expect(inserted[0]?.alt).toBe('pic');
    expect(inserted[0]?.src).toBe('assets/pic.png');

    const write = calls.find((call) => call.command === 'write_binary');
    expect(write?.args?.path).toBe('C:\\docs\\assets\\pic.png');
    expect(calls.some((call) => call.command === 'binary_exists')).toBe(true);
  });

  it('重名时自动追加 -1、-2 后缀', async () => {
    const checked: string[] = [];
    let existsCount = 0;
    setDesktop((command, args) => {
      if (command === 'binary_exists') {
        checked.push(String(args?.path));
        existsCount += 1;
        return existsCount === 1;
      }
      return undefined;
    });
    vi.stubGlobal('createImageBitmap', undefined);
    const { tools, inserted } = setup('C:\\docs\\note.md');
    const file = new File([new Uint8Array([1, 2, 3])], 'pic.png', { type: 'image/png' });

    await tools.insertImageFile(file);
    expect(checked).toEqual(['C:\\docs\\assets\\pic.png', 'C:\\docs\\assets\\pic-1.png']);
    expect(inserted[0]?.src).toBe('assets/pic-1.png');
  });

  it('压缩后写入 WebP 字节并可插入相对路径', async () => {
    const calls: { command: string; args: Record<string, unknown> | undefined }[] = [];
    setDesktop((command, args) => {
      calls.push({ command, args });
      return command === 'binary_exists' ? false : undefined;
    });
    const close = vi.fn();
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => ({ width: 4000, height: 2000, close })),
    );
    stubCanvas(new Blob([new Uint8Array([9, 9, 9])], { type: 'image/webp' }));
    const { tools, inserted } = setup('C:\\docs\\note.md');
    const file = new File([new Uint8Array(10).fill(1)], 'photo.png', { type: 'image/png' });

    await tools.insertImageFile(file);
    expect(inserted[0]?.src).toBe('assets/photo.webp');
    const write = calls.find((call) => call.command === 'write_binary');
    expect(write?.args?.path).toBe('C:\\docs\\assets\\photo.webp');
    expect(write?.args?.bytes).toEqual([9, 9, 9]);
  });

  it('超过 20MB 的文件被拒绝且不写入', async () => {
    const calls: string[] = [];
    setDesktop((command) => {
      calls.push(command);
      return undefined;
    });
    const { tools, inserted } = setup('C:\\docs\\note.md');
    const file = {
      name: 'huge.png',
      type: 'image/png',
      size: MAX_IMAGE_SOURCE_BYTES + 1,
    } as unknown as File;
    await tools.insertImageFile(file);
    expect(inserted).toEqual([]);
    expect(calls).not.toContain('write_binary');
  });

  it('压缩后仍超过 5MB 的文件被拒绝且不写入', async () => {
    const calls: string[] = [];
    setDesktop((command) => {
      calls.push(command);
      return command === 'binary_exists' ? false : undefined;
    });
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => ({ width: 4000, height: 2000, close: vi.fn() })),
    );
    stubCanvas(new Blob([new Uint8Array(MAX_SAVED_IMAGE_BYTES + 1)], { type: 'image/webp' }));
    const { tools, inserted } = setup('C:\\docs\\note.md');
    const original = new Uint8Array(MAX_SAVED_IMAGE_BYTES + 2);
    const file = {
      name: 'big.png',
      type: 'image/png',
      size: original.byteLength,
      arrayBuffer: async () => original.buffer,
    } as unknown as File;
    await tools.insertImageFile(file);
    expect(inserted).toEqual([]);
    expect(calls).not.toContain('write_binary');
  });

  it('浏览器端回退为 data URL 插入', async () => {
    vi.stubGlobal('createImageBitmap', undefined);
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

describe('canRenameImage 与 renameImage', () => {
  it('仅允许桌面端有路径时的相对图片引用', () => {
    const { tools } = setup('C:\\docs\\note.md');
    expect(tools.canRenameImage('assets/pic.png')).toBe(false);

    setDesktop(() => undefined);
    expect(tools.canRenameImage('assets/pic.png')).toBe(true);
    expect(tools.canRenameImage('img\\pic.PNG')).toBe(true);
    expect(tools.canRenameImage('https://example.com/a.png')).toBe(false);
    expect(tools.canRenameImage('data:image/png;base64,xx')).toBe(false);
    expect(tools.canRenameImage('file:///C:/a.png')).toBe(false);
    expect(tools.canRenameImage('//host/a.png')).toBe(false);
    expect(tools.canRenameImage('#anchor.png')).toBe(false);
    expect(tools.canRenameImage('../secret.png')).toBe(false);
    expect(tools.canRenameImage('assets/%2e%2e/secret.png')).toBe(false);
    expect(tools.canRenameImage('/abs/pic.png')).toBe(false);
    expect(tools.canRenameImage('C:\\abs\\pic.png')).toBe(false);
    expect(tools.canRenameImage('assets/pic.txt')).toBe(false);
    expect(tools.canRenameImage('assets/pic')).toBe(false);

    const { tools: noPath } = setup(null);
    expect(noPath.canRenameImage('assets/pic.png')).toBe(false);
  });

  it('正常重命名调用 binary_exists 与 rename_binary 并返回新相对路径', async () => {
    const calls: { command: string; args: Record<string, unknown> | undefined }[] = [];
    setDesktop((command, args) => {
      calls.push({ command, args });
      return command === 'binary_exists' ? false : undefined;
    });
    const { tools } = setup('C:\\docs\\note.md');
    await expect(tools.renameImage('assets/pic.png', 'new name.png')).resolves.toBe(
      'assets/new-name.png',
    );
    expect(calls).toEqual([
      { command: 'binary_exists', args: { path: 'C:\\docs\\assets\\new-name.png' } },
      {
        command: 'rename_binary',
        args: { from: 'C:\\docs\\assets\\pic.png', to: 'C:\\docs\\assets\\new-name.png' },
      },
    ]);
  });

  it('保留目录前缀与已有扩展名', async () => {
    setDesktop((command) => (command === 'binary_exists' ? false : undefined));
    const { tools } = setup('C:\\docs\\note.md');
    await expect(tools.renameImage('img/old.jpg', 'fresh')).resolves.toBe('img/fresh.jpg');
    await expect(tools.renameImage('img/old.jpg', 'fresh.PNG')).resolves.toBe('img/fresh.png');
  });

  it('百分号编码的 src 按解码后的真实路径重命名', async () => {
    const calls: { command: string; args: Record<string, unknown> | undefined }[] = [];
    setDesktop((command, args) => {
      calls.push({ command, args });
      return command === 'binary_exists' ? false : undefined;
    });
    const { tools } = setup('C:\\docs\\note.md');
    await expect(tools.renameImage('assets/%E5%9B%BE%E7%89%87.png', 'new.png')).resolves.toBe(
      'assets/new.png',
    );
    expect(calls).toEqual([
      { command: 'binary_exists', args: { path: 'C:\\docs\\assets\\new.png' } },
      {
        command: 'rename_binary',
        args: {
          from: 'C:\\docs\\assets\\图片.png',
          to: 'C:\\docs\\assets\\new.png',
        },
      },
    ]);
  });

  it('同名时直接返回原 src 且不调用桌面命令', async () => {
    const invoke = vi.fn();
    setDesktop(invoke);
    const { tools } = setup('C:\\docs\\note.md');
    await expect(tools.renameImage('assets/pic.png', 'pic.png')).resolves.toBe('assets/pic.png');
    expect(invoke).not.toHaveBeenCalled();
  });

  it('目标已存在、文件名非法或 src 不可重命名时报错', async () => {
    setDesktop((command) => (command === 'binary_exists' ? true : undefined));
    const { tools } = setup('C:\\docs\\note.md');
    await expect(tools.renameImage('assets/pic.png', 'other.png')).rejects.toThrow(
      '同名图片已存在',
    );
    await expect(tools.renameImage('assets/pic.png', '   ')).rejects.toThrow(
      '请输入有效的图片文件名（如 note.png）',
    );
    await expect(tools.renameImage('assets/pic.png', 'note.txt')).rejects.toThrow(
      '请输入有效的图片文件名（如 note.png）',
    );
    await expect(tools.renameImage('https://example.com/a.png', 'a.png')).rejects.toThrow(
      '当前图片无法重命名',
    );
  });
});
