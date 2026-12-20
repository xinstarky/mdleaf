/**
 * 客户端更新检查：
 * - 构建时由 tsdown 注入当前版本号与更新源地址（默认取授权服务域名下的 /updates/latest.json）；
 * - 只读取远端 JSON 清单并做严格校验，不下载、不执行任何内容；
 * - 自动检查每 24 小时最多一次，失败静默；手动检查返回结果供设置面板显示。
 */
import { isRecord } from './guards.js';
import { LICENSE_API_URL } from './license-config.js';
import { isLoopbackHost } from './net.js';
import { readLocal, writeLocal } from './storage.js';
import {
  base64ToBytes,
  UPDATE_SIGNATURE_BYTES,
  verifyUpdateManifestSignature as verifyManifestSignature,
} from './update-signing.js';

declare const __MDLEAF_APP_VERSION__: string | undefined;
declare const __MDLEAF_UPDATE_API_URL__: string | undefined;
declare const __MDLEAF_UPDATE_PUBLIC_KEY__: string | undefined;

export const APP_VERSION: string =
  typeof __MDLEAF_APP_VERSION__ === 'string' && __MDLEAF_APP_VERSION__.trim() !== ''
    ? __MDLEAF_APP_VERSION__.trim()
    : '0.0.0';

const BUILD_UPDATE_FEED_URL: string =
  typeof __MDLEAF_UPDATE_API_URL__ === 'string' ? __MDLEAF_UPDATE_API_URL__.trim() : '';

/** 更新清单验签公钥（ECDSA P-256 SPKI PEM）；构建时读取 apps/desktop/src-tauri/update-public-key.pem 注入。 */
const UPDATE_PUBLIC_KEY: string =
  typeof __MDLEAF_UPDATE_PUBLIC_KEY__ === 'string' ? __MDLEAF_UPDATE_PUBLIC_KEY__.trim() : '';

/** 更新清单地址；未单独配置时跟随授权服务域名。为空表示当前构建未配置更新服务。 */
export const UPDATE_FEED_URL: string =
  BUILD_UPDATE_FEED_URL !== ''
    ? BUILD_UPDATE_FEED_URL
    : LICENSE_API_URL !== ''
      ? `${LICENSE_API_URL.replace(/\/+$/u, '')}/updates/latest.json`
      : '';

export const UPDATE_CHECK_INTERVAL_MS: number = 24 * 60 * 60 * 1000;
const STORAGE_KEY = 'mdleaf.update.v1';
const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_MANIFEST_BYTES = 256 * 1024;
const MAX_NOTES_LENGTH = 20_000;
const MAX_RELEASED_AT_LENGTH = 64;
const MAX_UPDATE_BYTES = 256 * 1024 * 1024;
const VERSION_PATTERN = /^v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)$/u;
const SHA256_PATTERN = /^[0-9a-fA-F]{64}$/u;

export interface UpdateAsset {
  readonly name: string;
  readonly url: string;
  readonly size: number;
  readonly sha256: string;
}

export interface UpdateManifest {
  readonly version: string;
  readonly releasedAt: string;
  readonly notes: string;
  readonly installer: UpdateAsset;
  readonly portable?: UpdateAsset;
  /** 离线私钥签发的 ECDSA P-256 签名（Base64，64 字节 P1363 原始格式）。 */
  readonly signature: string;
}

type UpdateErrorCode = 'timeout' | 'network' | 'invalid_response' | `http_${number}`;

export type UpdateCheckResult =
  | { readonly status: 'unconfigured'; readonly currentVersion: string }
  | {
      readonly status: 'up-to-date';
      readonly currentVersion: string;
      readonly manifest: UpdateManifest;
      readonly checkedAt: number;
    }
  | {
      readonly status: 'available';
      readonly currentVersion: string;
      readonly manifest: UpdateManifest;
      readonly checkedAt: number;
    }
  | { readonly status: 'error'; readonly currentVersion: string; readonly error: UpdateErrorCode };

export interface UpdateStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export type UpdateFetch = (input: string, init?: RequestInit) => Promise<Response>;

export interface UpdateManagerOptions {
  currentVersion: string;
  feedUrl: string;
  fetchImpl?: UpdateFetch;
  timeoutMs?: number;
  now?: () => number;
  storage?: UpdateStorage;
  /** 测试或特殊构建可覆盖验签公钥；默认使用构建注入的 UPDATE_PUBLIC_KEY。 */
  publicKey?: string;
  subtle?: SubtleCrypto;
}

export interface UpdateManager {
  readonly currentVersion: string;
  readonly feedUrl: string;
  check(): Promise<UpdateCheckResult>;
  shouldAutoCheck(now?: number): boolean;
  lastCheckedAt(): number;
  getManifest(): UpdateManifest | null;
  getAvailableUpdate(): UpdateManifest | null;
  isDismissed(version: string): boolean;
  dismiss(version: string): void;
}

interface PersistedUpdateState {
  lastCheckedAt: number;
  dismissedVersion: string;
  manifest: UpdateManifest | null;
}

interface ParsedVersion {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  readonly prerelease: readonly string[];
}

const defaultStorage: UpdateStorage = {
  getItem: readLocal,
  setItem: writeLocal,
};

function isAllowedUrl(url: URL): boolean {
  return url.protocol === 'https:' || (url.protocol === 'http:' && isLoopbackHost(url.hostname));
}

function parseAsset(raw: unknown, feed: URL): UpdateAsset | null {
  if (!isRecord(raw)) return null;
  const { name, url, size, sha256 } = raw;
  if (typeof name !== 'string') return null;
  const assetName = name.trim();
  if (assetName === '' || assetName.length > 200) return null;
  if (typeof url !== 'string' || url.trim() === '') return null;
  let parsed: URL;
  try {
    parsed = new URL(url.trim(), feed);
  } catch {
    return null;
  }
  // 只允许同源 HTTPS 下载地址，避免清单被篡改后把用户引向任意站点
  if (!isAllowedUrl(parsed) || parsed.origin !== feed.origin) return null;
  if (typeof size !== 'number' || !Number.isSafeInteger(size) || size <= 0) return null;
  if (size > MAX_UPDATE_BYTES) return null;
  if (typeof sha256 !== 'string' || !SHA256_PATTERN.test(sha256)) return null;
  return {
    name: assetName,
    url: parsed.toString(),
    size,
    sha256: sha256.toLowerCase(),
  };
}

/** 严格校验更新清单；版本号、下载地址、大小与校验和任一不合法都视为无效响应。 */
export function parseUpdateManifest(raw: unknown, feedUrl: string): UpdateManifest | null {
  if (!isRecord(raw)) return null;
  let feed: URL;
  try {
    feed = new URL(feedUrl);
  } catch {
    return null;
  }
  if (!isAllowedUrl(feed)) return null;
  if (typeof raw.version !== 'string') return null;
  const versionText = raw.version.trim();
  if (versionText.length > 64) return null;
  const versionMatch = VERSION_PATTERN.exec(versionText);
  if (versionMatch === null) return null;
  const version = versionMatch[1] ?? '';
  const installer = parseAsset(raw.installer, feed);
  if (installer === null) return null;
  let portable: UpdateAsset | undefined;
  if (raw.portable !== undefined && raw.portable !== null) {
    const parsedPortable = parseAsset(raw.portable, feed);
    if (parsedPortable !== null) portable = parsedPortable;
  }
  const releasedAtRaw = typeof raw.releasedAt === 'string' ? raw.releasedAt.trim() : '';
  if (releasedAtRaw.length > MAX_RELEASED_AT_LENGTH || !/^[\x20-\x7E]*$/u.test(releasedAtRaw)) {
    return null;
  }
  const notesRaw = typeof raw.notes === 'string' ? raw.notes : '';
  if (notesRaw.length > MAX_NOTES_LENGTH) return null;
  if (typeof raw.signature !== 'string') return null;
  const signature = raw.signature.trim();
  const signatureBytes = base64ToBytes(signature);
  if (signatureBytes === null || signatureBytes.byteLength !== UPDATE_SIGNATURE_BYTES) {
    return null;
  }
  return {
    version,
    releasedAt: releasedAtRaw,
    notes: notesRaw,
    installer,
    ...(portable !== undefined ? { portable } : {}),
    signature,
  };
}

function parseVersion(input: string): ParsedVersion | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/u.exec(
    input.trim(),
  );
  if (match === null) return null;
  const major = Number(match[1] ?? 0);
  const minor = Number(match[2] ?? 0);
  const patch = Number(match[3] ?? 0);
  if (![major, minor, patch].every((value) => Number.isSafeInteger(value))) return null;
  const pre = match[4];
  const prerelease =
    pre === undefined || pre === '' ? [] : pre.split('.').filter((part) => part !== '');
  return { major, minor, patch, prerelease };
}

/** 语义化版本比较：返回负数 / 0 / 正数表示 a 早于 / 等于 / 晚于 b；无法解析按相等处理。 */
export function compareVersions(a: string, b: string): number {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (left === null || right === null) return 0;
  if (left.major !== right.major) return left.major - right.major;
  if (left.minor !== right.minor) return left.minor - right.minor;
  if (left.patch !== right.patch) return left.patch - right.patch;
  if (left.prerelease.length === 0 && right.prerelease.length === 0) return 0;
  if (left.prerelease.length === 0) return 1;
  if (right.prerelease.length === 0) return -1;
  const length = Math.max(left.prerelease.length, right.prerelease.length);
  for (let index = 0; index < length; index += 1) {
    const l = left.prerelease[index];
    const r = right.prerelease[index];
    if (l === undefined) return -1;
    if (r === undefined) return 1;
    if (l === r) continue;
    const lNumeric = /^\d+$/u.test(l);
    const rNumeric = /^\d+$/u.test(r);
    if (lNumeric && rNumeric) {
      const diff = Number(l) - Number(r);
      if (diff !== 0) return diff;
    } else if (lNumeric) {
      return -1;
    } else if (rNumeric) {
      return 1;
    } else if (l < r) {
      return -1;
    } else if (l > r) {
      return 1;
    }
  }
  return 0;
}

export function isNewerVersion(candidate: string, current: string): boolean {
  return compareVersions(candidate, current) > 0;
}

/** 把 CHANGELOG 风格的 Markdown 更新说明转成纯文本，供设置面板安全展示（textContent）。 */
export function formatReleaseNotes(markdown: string): string {
  return markdown
    .split(/\r?\n/u)
    .map((line) => {
      let text = line.trim();
      if (text === '') return '';
      text = text.replace(/^#{1,6}\s+/u, '');
      text = text.replace(/^[-*+]\s+/u, '• ');
      text = text.replace(/\*\*([^*]+)\*\*/gu, '$1');
      text = text.replace(/`([^`]+)`/gu, '$1');
      text = text.replace(/\[([^\]]+)\]\(([^)]+)\)/gu, '$1 ($2)');
      return text;
    })
    .join('\n')
    .replace(/\n{3,}/gu, '\n\n')
    .trim();
}

export type ReleaseNoteBlock =
  | { readonly kind: 'heading'; readonly text: string }
  | { readonly kind: 'paragraph'; readonly text: string }
  | { readonly kind: 'list'; readonly items: readonly string[] };

/**
 * 把 CHANGELOG 风格的 Markdown 更新说明解析为结构化块（标题 / 段落 / 列表），
 * 供设置面板渲染排版友好的内容；行内样式标记保留，由调用方按纯文本安全渲染。
 */
export function parseReleaseNotes(markdown: string): ReleaseNoteBlock[] {
  const blocks: ReleaseNoteBlock[] = [];
  let paragraphs: string[] = [];
  let listItems: string[] = [];

  const flushParagraphs = (): void => {
    if (paragraphs.length === 0) return;
    blocks.push({ kind: 'paragraph', text: paragraphs.join(' ') });
    paragraphs = [];
  };
  const flushList = (): void => {
    if (listItems.length === 0) return;
    blocks.push({ kind: 'list', items: [...listItems] });
    listItems = [];
  };

  for (const rawLine of markdown.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (line === '') {
      flushParagraphs();
      flushList();
      continue;
    }
    const heading = /^#{1,6}\s+(.+?)\s*#*$/u.exec(line);
    if (heading !== null) {
      flushParagraphs();
      flushList();
      blocks.push({ kind: 'heading', text: heading[1] ?? '' });
      continue;
    }
    const bullet = /^[-*+]\s+(.+)$/u.exec(line);
    if (bullet !== null) {
      flushParagraphs();
      listItems.push(bullet[1] ?? '');
      continue;
    }
    if (listItems.length > 0) {
      const last = listItems.length - 1;
      listItems[last] = `${listItems[last] ?? ''} ${line}`;
      continue;
    }
    flushList();
    paragraphs.push(line);
  }
  flushParagraphs();
  flushList();
  return blocks;
}

function loadPersisted(storage: UpdateStorage, feedUrl: string): PersistedUpdateState {
  const fallback: PersistedUpdateState = {
    lastCheckedAt: 0,
    dismissedVersion: '',
    manifest: null,
  };
  const raw = storage.getItem(STORAGE_KEY);
  if (raw === null) return fallback;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return fallback;
    const lastCheckedAt =
      typeof parsed.lastCheckedAt === 'number' &&
      Number.isFinite(parsed.lastCheckedAt) &&
      parsed.lastCheckedAt > 0
        ? parsed.lastCheckedAt
        : 0;
    const dismissedVersion =
      typeof parsed.dismissedVersion === 'string' && VERSION_PATTERN.test(parsed.dismissedVersion)
        ? parsed.dismissedVersion
        : '';
    const manifest = feedUrl === '' ? null : parseUpdateManifest(parsed.manifest, feedUrl);
    return { lastCheckedAt, dismissedVersion, manifest };
  } catch {
    return fallback;
  }
}

function classifyError(error: unknown, timedOut: boolean): UpdateErrorCode {
  if (timedOut) return 'timeout';
  if (error instanceof Error && error.name === 'AbortError') return 'timeout';
  return 'network';
}

export function createUpdateManager(options: UpdateManagerOptions): UpdateManager {
  const currentVersion = options.currentVersion;
  const feedUrl = options.feedUrl;
  const fetchImpl: UpdateFetch =
    options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const now = options.now ?? (() => Date.now());
  const storage = options.storage ?? defaultStorage;
  const publicKey = options.publicKey ?? UPDATE_PUBLIC_KEY;
  const subtle = options.subtle ?? globalThis.crypto?.subtle;
  const state = loadPersisted(storage, feedUrl);

  function persist(): void {
    storage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        lastCheckedAt: state.lastCheckedAt,
        dismissedVersion: state.dismissedVersion,
        manifest: state.manifest,
      }),
    );
  }

  function getAvailableUpdate(): UpdateManifest | null {
    if (state.manifest === null) return null;
    return isNewerVersion(state.manifest.version, currentVersion) ? state.manifest : null;
  }

  async function check(): Promise<UpdateCheckResult> {
    if (feedUrl === '') return { status: 'unconfigured', currentVersion };

    const controller = new AbortController();
    let timedOut = false;
    const timer =
      timeoutMs > 0
        ? setTimeout(() => {
            timedOut = true;
            controller.abort();
          }, timeoutMs)
        : undefined;
    const checkedAt = now();
    let result: UpdateCheckResult;
    try {
      const response = await fetchImpl(feedUrl, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        cache: 'no-store',
        signal: controller.signal,
      });
      if (!response.ok) {
        result = { status: 'error', currentVersion, error: `http_${response.status}` };
      } else {
        const text = await response.text();
        let raw: unknown = null;
        if (text.length <= MAX_MANIFEST_BYTES) {
          try {
            raw = JSON.parse(text) as unknown;
          } catch {
            raw = null;
          }
        }
        const manifest = parseUpdateManifest(raw, feedUrl);
        const verified =
          manifest !== null &&
          (await verifyManifestSignature(manifest, manifest.signature, publicKey, subtle));
        if (!verified || manifest === null) {
          result = { status: 'error', currentVersion, error: 'invalid_response' };
        } else {
          state.manifest = manifest;
          result = isNewerVersion(manifest.version, currentVersion)
            ? { status: 'available', currentVersion, manifest, checkedAt }
            : { status: 'up-to-date', currentVersion, manifest, checkedAt };
        }
      }
    } catch (error) {
      result = { status: 'error', currentVersion, error: classifyError(error, timedOut) };
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
    state.lastCheckedAt = checkedAt;
    persist();
    return result;
  }

  return {
    currentVersion,
    feedUrl,
    check,
    shouldAutoCheck(nowValue?: number): boolean {
      if (feedUrl === '') return false;
      const currentTime = nowValue ?? now();
      return (
        state.lastCheckedAt === 0 || currentTime - state.lastCheckedAt >= UPDATE_CHECK_INTERVAL_MS
      );
    },
    lastCheckedAt: () => state.lastCheckedAt,
    getManifest: () => state.manifest,
    getAvailableUpdate,
    isDismissed: (version: string) => state.dismissedVersion === version,
    dismiss(version: string): void {
      if (!VERSION_PATTERN.test(version)) return;
      state.dismissedVersion = version;
      persist();
    },
  };
}
