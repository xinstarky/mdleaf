import {
  desktopReadBinary,
  desktopWriteBinary,
  directoryOf,
  inDesktop,
  joinPath,
  nameOf,
} from './bridge.js';
import type { EditorHandle } from './editor.js';
import { errorMessage } from './errors.js';
import { t } from './i18n.js';
import { toast } from './toast.js';

interface CachedImage {
  url: string;
  bytes: number;
}

/** 图片 Blob 缓存的总量上限：按条数算的话 64 × 20 MB 会常驻 1.28 GB */
const LOCAL_IMAGE_CACHE_BYTES = 128 * 1024 * 1024;

/** 含 `..` 的段会让图片引用跳出文档所在目录，编码前后都要挡 */
const TRAVERSAL = /(?:^|[/\\])\.\.(?:[/\\]|$)/u;

const IMAGE_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
  avif: 'image/avif',
};

export function imageMime(path: string): string {
  const extension = path.split('.').pop()?.toLowerCase() ?? '';
  return IMAGE_MIME[extension] ?? 'application/octet-stream';
}

function base64FromBytes(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener('load', () => resolve(String(reader.result ?? '')));
    reader.addEventListener('error', () => reject(reader.error ?? new Error(t('读取图片失败'))));
    reader.readAsDataURL(file);
  });
}

/**
 * 淘汰超出总字节预算的最旧条目，返回需要回收的 Blob URL。
 * 每次都从表里重算总量，避免维护一个会和淘汰走偏的计数器。
 */
export function trimImageCache(cache: Map<string, CachedImage>, limit: number): string[] {
  let total = 0;
  for (const entry of cache.values()) total += entry.bytes;
  const revoked: string[] = [];
  while (total > limit) {
    const oldest = cache.keys().next();
    if (oldest.done === true) break;
    const expired = cache.get(oldest.value);
    if (expired !== undefined) {
      revoked.push(expired.url);
      total -= expired.bytes;
    }
    cache.delete(oldest.value);
  }
  return revoked;
}

export interface ImageToolsOptions {
  editor: Pick<EditorHandle, 'insertImage'>;
  getCurrentPath: () => string | null;
  lightbox: HTMLElement;
  lightboxImage: HTMLImageElement | null;
  lightboxClose: HTMLElement;
  imageInput: HTMLInputElement;
}

export interface ImageTools {
  resolveImage(src: string): string | null;
  loadLocalImage(path: string): Promise<string>;
  resolveExportImage(src: string): Promise<string | null>;
  insertImageFromPath(path: string): Promise<void>;
  insertImageFile(file: File): Promise<void>;
  openLightbox(src: string, alt: string): void;
  closeLightbox(): void;
}

/** 本地图片解析、桌面端落盘插入与预览灯箱。 */
export function createImageTools(options: ImageToolsOptions): ImageTools {
  const { editor, lightbox, lightboxImage, lightboxClose, imageInput } = options;
  const localImageUrls = new Map<string, CachedImage>();
  let lightboxReturnFocus: HTMLElement | null = null;

  function resolveImage(src: string): string | null {
    const currentPath = options.getCurrentPath();
    if (!inDesktop() || currentPath === null) return null;
    if (/^(?:https?:|data:|blob:|file:|asset:|\/\/)/iu.test(src) || src.startsWith('#')) {
      return null;
    }
    // 解码之前先拒一次：`%2e%2e/x.png` 解码后才出现 ..，那时已经晚了
    if (TRAVERSAL.test(src)) return null;
    let decoded = src;
    try {
      decoded = decodeURIComponent(src);
    } catch {
      /* 保留原始 src */
    }
    if (TRAVERSAL.test(decoded)) return null;
    if (/^(?:[A-Za-z]:[\\/]|[\\/])/u.test(decoded)) return decoded;
    return joinPath(directoryOf(currentPath), decoded);
  }

  /**
   * 桌面端不再开启 Tauri 的 asset 协议（scope 只能是全盘通配），
   * 改为按需读取字节并通过 Blob URL 显示；同一图片只读一次。
   *
   * 缓存按**总字节**淘汰（先进先出），不再按条数：一张 20 MB 的图和一张 20 KB 的图
   * 之前算同样的一条，64 条上限最坏能常驻 1.28 GB。
   */
  async function loadLocalImage(path: string): Promise<string> {
    const cached = localImageUrls.get(path);
    if (cached !== undefined) {
      localImageUrls.delete(path);
      localImageUrls.set(path, cached);
      return cached.url;
    }
    const bytes = await desktopReadBinary(path);
    const buffer = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(buffer).set(bytes);
    const url = URL.createObjectURL(new Blob([buffer], { type: imageMime(path) }));
    localImageUrls.set(path, { url, bytes: bytes.byteLength });
    for (const revoked of trimImageCache(localImageUrls, LOCAL_IMAGE_CACHE_BYTES)) {
      URL.revokeObjectURL(revoked);
    }
    return url;
  }

  /** 导出独立 HTML 时把本地图片内嵌成 data URL，避免 HTML 换目录后图片失效 */
  async function resolveExportImage(src: string): Promise<string | null> {
    const path = resolveImage(src);
    if (path === null) return null;
    try {
      const bytes = await desktopReadBinary(path);
      return `data:${imageMime(path)};base64,${base64FromBytes(bytes)}`;
    } catch {
      return null;
    }
  }

  /** 桌面端拖入的图片只有路径，先读字节再复用粘贴/选择图片的落盘逻辑 */
  async function insertImageFromPath(path: string): Promise<void> {
    try {
      const name = nameOf(path);
      const bytes = await desktopReadBinary(path);
      if (bytes.byteLength > 5 * 1024 * 1024) {
        toast(t('图片超过 5MB，请压缩后再插入'), 'warning', 3200);
        return;
      }
      const extension = name.split('.').pop()?.toLowerCase() ?? 'png';
      const data = new ArrayBuffer(bytes.byteLength);
      new Uint8Array(data).set(bytes);
      const file = new File([data], name, { type: IMAGE_MIME[extension] ?? 'image/png' });
      await insertImageFile(file);
    } catch (error) {
      toast(t('插入图片失败：{error}', { error: errorMessage(error) }), 'error', 4200);
    }
  }

  async function insertImageFile(file: File): Promise<void> {
    if (!file.type.startsWith('image/')) return;
    if (file.size > 5 * 1024 * 1024) {
      toast(t('图片超过 5MB，请压缩后再插入'), 'warning', 3200);
      return;
    }
    const base = file.name.replace(/\.[^.]+$/u, '');
    const alt = base === '' ? t('图片') : base;
    const extension =
      file.name.split('.').pop()?.toLowerCase() ??
      (file.type.split('/')[1] ?? 'png').replace('jpeg', 'jpg');

    const currentPath = options.getCurrentPath();
    if (inDesktop() && currentPath !== null) {
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const assetName = `image-${Date.now()}.${extension}`;
        const relative = `assets/${assetName}`;
        await desktopWriteBinary(joinPath(directoryOf(currentPath), relative), bytes);
        editor.insertImage(alt, relative);
        toast(t('图片已保存到文档旁的 assets 目录'), 'success');
        return;
      } catch {
        toast(t('图片写入磁盘失败，已改用内嵌数据'), 'warning', 3200);
      }
    }

    const dataUrl = await readAsDataUrl(file);
    editor.insertImage(alt, dataUrl);
    toast(t('已插入图片'), 'success');
  }

  function openLightbox(src: string, alt: string): void {
    if (lightboxImage === null) return;
    lightboxReturnFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    lightboxImage.src = src;
    lightboxImage.alt = alt;
    lightbox.hidden = false;
    requestAnimationFrame(() => {
      lightbox.classList.add('show');
      lightbox.focus();
    });
  }

  function closeLightbox(): void {
    lightbox.classList.remove('show');
    setTimeout(() => {
      lightbox.hidden = true;
      if (lightboxImage !== null) lightboxImage.src = '';
      if (lightboxReturnFocus !== null) {
        lightboxReturnFocus.focus();
        lightboxReturnFocus = null;
      }
    }, 160);
  }

  imageInput.addEventListener('change', () => {
    const file = imageInput.files?.[0];
    imageInput.value = '';
    if (file !== undefined) void insertImageFile(file);
  });

  lightboxClose.addEventListener('click', (event) => {
    event.stopPropagation();
    closeLightbox();
  });

  lightbox.addEventListener('keydown', (event) => {
    if (event.key !== 'Tab') return;
    event.preventDefault();
    lightboxClose.focus();
  });

  lightbox.addEventListener('click', closeLightbox);

  return {
    resolveImage,
    loadLocalImage,
    resolveExportImage,
    insertImageFromPath,
    insertImageFile,
    openLightbox,
    closeLightbox,
  };
}
