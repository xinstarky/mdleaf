import {
  desktopBinaryExists,
  desktopReadBinary,
  desktopRenameBinary,
  desktopWriteBinary,
  directoryOf,
  inDesktop,
  joinPath,
  nameOf,
} from '../app/bridge.js';
import { errorMessage } from '../shared/errors.js';
import { t } from '../shared/i18n.js';
import { toast } from '../ui/toast.js';
import type { EditorHandle } from './editor.js';

interface CachedImage {
  url: string;
  bytes: number;
}

/**
 * 图片 Blob 缓存的总量上限：按条数算的话 64 × 20 MB 会常驻 1.28 GB。
 * 控制在 32 MB 内，避免多图文档长期占用大量渲染进程内存，超出后按最久未用淘汰并释放 Blob URL。
 */
const LOCAL_IMAGE_CACHE_BYTES = 32 * 1024 * 1024;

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

const ALLOWED_IMAGE_EXTENSIONS = new Set(Object.keys(IMAGE_MIME));
const WINDOWS_RESERVED_NAME = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/iu;
const ILLEGAL_FILENAME_CHARS = /[\\/:*?"<>|]/gu;

export const MAX_IMAGE_SOURCE_BYTES: number = 20 * 1024 * 1024;
export const MAX_SAVED_IMAGE_BYTES: number = 5 * 1024 * 1024;
const COMPRESS_THRESHOLD_BYTES: number = 1024 * 1024;
export const COMPRESS_MAX_EDGE: number = 2560;
const COMPRESS_QUALITY: number = 0.85;

export function imageMime(path: string): string {
  const extension = path.split('.').pop()?.toLowerCase() ?? '';
  return IMAGE_MIME[extension] ?? 'application/octet-stream';
}

function extensionOf(name: string): string | null {
  const match = /\.[^.]+$/u.exec(name);
  return match === null ? null : match[0].slice(1).toLowerCase();
}

function replaceControlCharacters(value: string): string {
  let result = '';
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    result += code < 0x20 ? '-' : character;
  }
  return result;
}

function sanitizeBaseName(raw: string, stripExtension: boolean): string {
  const withoutExtension = stripExtension ? raw.replace(/\.[^.]*$/u, '') : raw;
  let base = replaceControlCharacters(withoutExtension.trim());
  base = base.replace(ILLEGAL_FILENAME_CHARS, '-');
  base = base.replace(/\s+/gu, '-');
  base = base.replace(/-+/gu, '-');
  base = base.replace(/^[.-]+|[.-]+$/gu, '');
  base = base.slice(0, 60);
  // Windows 把 `con.tar.png` 这类名字按第一个点之前的部分判定为保留设备名
  const stem = base.split('.')[0] ?? base;
  if (base === '' || WINDOWS_RESERVED_NAME.test(stem)) return 'image';
  return base;
}

/** 把原文件名归一化成安全的资产主文件名（不含扩展名）。 */
export function sanitizeAssetBaseName(raw: string): string {
  return sanitizeBaseName(raw, true);
}

/** 校验并归一化重命名输入；无效返回 null。 */
export function normalizeRenameFileName(input: string, originalName: string): string | null {
  const trimmed = input.trim();
  if (trimmed === '') return null;
  const lastDot = trimmed.lastIndexOf('.');
  let basePart = trimmed;
  let extension: string;
  if (lastDot >= 0) {
    extension = trimmed.slice(lastDot + 1).toLowerCase();
    if (!ALLOWED_IMAGE_EXTENSIONS.has(extension)) return null;
    basePart = trimmed.slice(0, lastDot);
  } else {
    extension = extensionOf(originalName.trim()) ?? 'png';
  }
  const baseInput = basePart.trim();
  if (baseInput === '') return null;
  return `${sanitizeBaseName(baseInput, false)}.${extension}`;
}

export interface PreparedImage {
  bytes: Uint8Array;
  extension: string;
  compressed: boolean;
}

function extensionForFile(file: File): string {
  const fromName = extensionOf(file.name.trim());
  if (fromName !== null) return fromName;
  const subtype = (file.type.split('/')[1] ?? '').split('+')[0]?.toLowerCase() ?? '';
  if (subtype === '') return 'png';
  return subtype.replace('jpeg', 'jpg');
}

function closeBitmap(bitmap: ImageBitmap): void {
  try {
    if (typeof bitmap.close === 'function') bitmap.close();
  } catch {
    /* 关闭失败不影响结果 */
  }
}

/** 读取图片字节；大图或超长边时尝试缩放/转码为 WebP，失败或未变小时保留原图。 */
export async function prepareImageForSave(file: File): Promise<PreparedImage> {
  let originalBytes: Uint8Array;
  try {
    originalBytes = new Uint8Array(await file.arrayBuffer());
  } catch {
    originalBytes = new Uint8Array(0);
  }
  const extension = extensionForFile(file);
  const original: PreparedImage = { bytes: originalBytes, extension, compressed: false };
  if (extension === 'gif' || extension === 'svg') return original;
  if (typeof createImageBitmap !== 'function') return original;
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(file);
    const width = bitmap.width;
    const height = bitmap.height;
    if (file.size <= COMPRESS_THRESHOLD_BYTES && Math.max(width, height) <= COMPRESS_MAX_EDGE) {
      return original;
    }
    const longestEdge = Math.max(width, height);
    const scale = longestEdge > 0 ? Math.min(1, COMPRESS_MAX_EDGE / longestEdge) : 1;
    const targetWidth = Math.max(1, Math.round(width * scale));
    const targetHeight = Math.max(1, Math.round(height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const context = canvas.getContext('2d');
    if (context === null) return original;
    context.drawImage(bitmap, 0, 0, targetWidth, targetHeight);
    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, 'image/webp', COMPRESS_QUALITY);
    });
    if (blob === null || blob.size >= originalBytes.byteLength) return original;
    return {
      bytes: new Uint8Array(await blob.arrayBuffer()),
      extension: 'webp',
      compressed: true,
    };
  } catch {
    return original;
  } finally {
    if (bitmap !== null) closeBitmap(bitmap);
  }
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
  canRenameImage(src: string): boolean;
  renameImage(src: string, input: string): Promise<string>;
  openLightbox(src: string, alt: string): void;
  closeLightbox(): void;
}

/** 本地图片解析、桌面端落盘插入与预览灯箱。 */
export function createImageTools(options: ImageToolsOptions): ImageTools {
  const { editor, lightbox, lightboxImage, lightboxClose, imageInput } = options;
  const localImageUrls = new Map<string, CachedImage>();
  let lightboxReturnFocus: HTMLElement | null = null;

  function decodeRelativeImageSrc(src: string): string | null {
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
    // UNC（`\\host\share`）、设备命名空间（`\\.\`、`\\?\`）与反斜杠根相对路径：
    // Windows 下即使只做一次文件探测也可能向远端主机发起 SMB 请求，必须直接拒绝。
    if (decoded.startsWith('\\') || decoded.startsWith('//')) return null;
    // 盘符相对路径（如 `C:notes.png`）会随当前目录漂移，同样不当作普通相对图片
    if (/^[A-Za-z]:(?![\\/])/u.test(decoded)) return null;
    return decoded;
  }

  function resolveImage(src: string): string | null {
    const currentPath = options.getCurrentPath();
    if (!inDesktop() || currentPath === null) return null;
    const decoded = decodeRelativeImageSrc(src);
    if (decoded === null) return null;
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
      const extension = name.split('.').pop()?.toLowerCase() ?? 'png';
      const data = new ArrayBuffer(bytes.byteLength);
      new Uint8Array(data).set(bytes);
      const file = new File([data], name, { type: IMAGE_MIME[extension] ?? 'image/png' });
      await insertImageFile(file);
    } catch (error) {
      toast(t('插入图片失败：{error}', { error: errorMessage(error) }), 'error', 4200);
    }
  }

  async function chooseAssetRelativePath(
    directory: string,
    base: string,
    extension: string,
  ): Promise<string> {
    for (let index = 0; index < 999; index += 1) {
      const suffix = index === 0 ? '' : `-${index}`;
      const relative = `assets/${base}${suffix}.${extension}`;
      if (!(await desktopBinaryExists(joinPath(directory, relative)))) return relative;
    }
    return `assets/${base}-${Date.now()}.${extension}`;
  }

  async function insertImageFile(file: File): Promise<void> {
    if (!file.type.startsWith('image/')) return;
    if (file.size > MAX_IMAGE_SOURCE_BYTES) {
      toast(t('图片超过 20MB，请压缩或裁剪后再插入'), 'warning', 3200);
      return;
    }
    const prepared = await prepareImageForSave(file);
    if (prepared.bytes.byteLength > MAX_SAVED_IMAGE_BYTES) {
      toast(t('图片压缩后仍超过 5MB，请裁剪后再插入'), 'warning', 3200);
      return;
    }
    const base = file.name.replace(/\.[^.]+$/u, '');
    const alt = base === '' ? t('图片') : base;

    const currentPath = options.getCurrentPath();
    if (inDesktop() && currentPath !== null) {
      try {
        const directory = directoryOf(currentPath);
        const assetBase = sanitizeAssetBaseName(file.name);
        const relative = await chooseAssetRelativePath(directory, assetBase, prepared.extension);
        await desktopWriteBinary(joinPath(directory, relative), prepared.bytes);
        editor.insertImage(alt, relative);
        toast(
          prepared.compressed
            ? t('图片已压缩并保存到文档旁的 assets 目录')
            : t('图片已保存到文档旁的 assets 目录'),
          'success',
        );
        return;
      } catch {
        toast(t('图片写入磁盘失败，已改用内嵌数据'), 'warning', 3200);
      }
    }

    const type = imageMime(`x.${prepared.extension}`);
    const buffer = new ArrayBuffer(prepared.bytes.byteLength);
    new Uint8Array(buffer).set(prepared.bytes);
    const fallbackFile = new File([buffer], file.name, { type });
    const dataUrl = await readAsDataUrl(fallbackFile);
    editor.insertImage(alt, dataUrl);
    toast(prepared.compressed ? t('图片已压缩并插入') : t('已插入图片'), 'success');
  }

  function canRenameImage(src: string): boolean {
    if (!inDesktop() || options.getCurrentPath() === null) return false;
    const decoded = decodeRelativeImageSrc(src);
    if (decoded === null) return false;
    if (/^(?:[A-Za-z]:[\\/]|[\\/])/u.test(decoded)) return false;
    const fileName = decoded.split(/[\\/]/u).pop() ?? '';
    const extension = extensionOf(fileName);
    return extension !== null && ALLOWED_IMAGE_EXTENSIONS.has(extension);
  }

  async function renameImage(src: string, input: string): Promise<string> {
    if (!canRenameImage(src)) throw new Error(t('当前图片无法重命名'));
    const currentPath = options.getCurrentPath();
    if (currentPath === null) throw new Error(t('当前图片无法重命名'));
    // 预览里的 src 是渲染器百分号编码后的 href；文件系统操作与其后的替换都应基于解码后的路径
    const decoded = decodeRelativeImageSrc(src);
    if (decoded === null) throw new Error(t('当前图片无法重命名'));
    const separatorIndex = Math.max(decoded.lastIndexOf('/'), decoded.lastIndexOf('\\'));
    const dirPrefix = separatorIndex >= 0 ? decoded.slice(0, separatorIndex + 1) : '';
    const oldFileName = decoded.slice(separatorIndex + 1);
    const newFileName = normalizeRenameFileName(input, oldFileName);
    if (newFileName === null) {
      throw new Error(t('请输入有效的图片文件名（如 note.png）'));
    }
    if (newFileName === oldFileName) return src;
    const newSrc = `${dirPrefix}${newFileName}`;
    const directory = directoryOf(currentPath);
    const oldAbs = joinPath(directory, decoded);
    const newAbs = joinPath(directory, newSrc);
    if (await desktopBinaryExists(newAbs)) {
      throw new Error(t('同名图片已存在'));
    }
    await desktopRenameBinary(oldAbs, newAbs);
    return newSrc;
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
    canRenameImage,
    renameImage,
    openLightbox,
    closeLightbox,
  };
}
