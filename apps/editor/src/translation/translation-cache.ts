import { isRecord } from '../shared/guards.js';
import { readLocal, removeLocal, writeLocal } from '../shared/storage.js';

export const TRANSLATION_CACHE_MAX_ENTRIES: number = 20;
export const TRANSLATION_CACHE_MAX_BYTES: number = 512 * 1024;
export const STORAGE_KEY: string = 'mdleaf.translationCache.v1';

interface CacheEntry {
  key: string;
  target: string;
  signature: string;
  markdown: string;
  updatedAt: number;
}

interface CacheStore {
  version: 1;
  entries: CacheEntry[];
}

export interface TranslationCacheUsage {
  entries: number;
  bytes: number;
}

/** 地址 / 模型 / 术语表变化时缓存自然失效；刻意不包含 API Key。 */
export function translationCacheSignature(config: {
  baseUrl: string;
  model: string;
  glossary?: string;
}): string {
  return `${config.baseUrl.trim()}\n${config.model.trim()}\n${(config.glossary ?? '').trim()}`;
}

function fnv1a(text: string, seed: number): number {
  let hash = seed >>> 0;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/** 两路 32 位 FNV-1a 拼成 16 位十六进制，对相同输入稳定、不同输入基本不同。 */
export function translationCacheKey(source: string, target: string, signature: string): string {
  const payload = `${source}\u0000${target}\u0000${signature}`;
  const first = fnv1a(payload, 0x811c9dc5);
  const second = fnv1a(payload, 0x9e3779b1);
  return `${first.toString(16).padStart(8, '0')}${second.toString(16).padStart(8, '0')}`;
}

function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

function validateEntry(value: unknown): CacheEntry | null {
  if (!isRecord(value)) return null;
  const { key, target, signature, markdown, updatedAt } = value;
  if (typeof key !== 'string' || key === '') return null;
  if (typeof target !== 'string' || typeof signature !== 'string') return null;
  if (typeof markdown !== 'string' || markdown.trim() === '') return null;
  if (typeof updatedAt !== 'number' || !Number.isFinite(updatedAt)) return null;
  return { key, target, signature, markdown, updatedAt };
}

function readEntries(): CacheEntry[] {
  const raw = readLocal(STORAGE_KEY);
  if (raw === null) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.entries)) return [];
  const entries: CacheEntry[] = [];
  for (const item of parsed.entries) {
    const entry = validateEntry(item);
    if (entry !== null) entries.push(entry);
  }
  return entries;
}

export function getCachedTranslation(
  source: string,
  target: string,
  signature: string,
): string | null {
  const key = translationCacheKey(source, target, signature);
  for (const entry of readEntries()) {
    if (entry.key !== key) continue;
    if (entry.target !== target || entry.signature !== signature) continue;
    return entry.markdown;
  }
  return null;
}

export function setCachedTranslation(
  source: string,
  target: string,
  signature: string,
  markdown: string,
): void {
  if (markdown.trim() === '') return;
  const entryBytes = utf8Bytes(markdown);
  if (entryBytes > TRANSLATION_CACHE_MAX_BYTES) return;

  const key = translationCacheKey(source, target, signature);
  const existing = readEntries().filter((entry) => entry.key !== key);
  const newestUpdatedAt = existing.reduce((latest, entry) => Math.max(latest, entry.updatedAt), 0);
  const entry: CacheEntry = {
    key,
    target,
    signature,
    markdown,
    updatedAt: Math.max(Date.now(), newestUpdatedAt + 1),
  };
  const entries = [...existing, entry].sort((left, right) => left.updatedAt - right.updatedAt);
  let totalBytes = entries.reduce((sum, item) => sum + utf8Bytes(item.markdown), 0);
  while (
    entries.length > TRANSLATION_CACHE_MAX_ENTRIES ||
    totalBytes > TRANSLATION_CACHE_MAX_BYTES
  ) {
    const oldest = entries.shift();
    if (oldest === undefined) break;
    totalBytes -= utf8Bytes(oldest.markdown);
  }
  const store: CacheStore = { version: 1, entries };
  writeLocal(STORAGE_KEY, JSON.stringify(store));
}

export function clearTranslationCache(): void {
  removeLocal(STORAGE_KEY);
}

export function getTranslationCacheUsage(): TranslationCacheUsage {
  const entries = readEntries();
  return {
    entries: entries.length,
    bytes: entries.reduce((sum, entry) => sum + utf8Bytes(entry.markdown), 0),
  };
}
