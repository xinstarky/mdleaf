// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import {
  clearTranslationCache,
  getCachedTranslation,
  STORAGE_KEY,
  setCachedTranslation,
  TRANSLATION_CACHE_MAX_BYTES,
  TRANSLATION_CACHE_MAX_ENTRIES,
  translationCacheKey,
  translationCacheSignature,
} from '../../src/translation/translation-cache.js';

const signature = translationCacheSignature({
  baseUrl: 'https://api.example.com/v1',
  model: 'gpt-4o-mini',
  glossary: '提示块=callout',
});

afterEach(() => {
  localStorage.clear();
});

describe('translation-cache', () => {
  it('缓存键对相同输入稳定，对不同输入敏感', () => {
    const key = translationCacheKey('# 你好', 'English', signature);
    expect(key).toMatch(/^[0-9a-f]{16}$/u);
    expect(translationCacheKey('# 你好', 'English', signature)).toBe(key);
    expect(translationCacheKey('# 你好！', 'English', signature)).not.toBe(key);
    expect(translationCacheKey('# 你好', '日本語', signature)).not.toBe(key);
    expect(translationCacheKey('# 你好', 'English', `${signature}\n其他`)).not.toBe(key);
  });

  it('签名随地址、模型与术语表变化，忽略首尾空白且不依赖 API Key', () => {
    const base = { baseUrl: ' https://api.example.com/v1 ', model: ' gpt-4o-mini ' };
    expect(translationCacheSignature({ ...base, glossary: ' A=B ' })).toBe(
      translationCacheSignature({
        baseUrl: 'https://api.example.com/v1',
        model: 'gpt-4o-mini',
        glossary: 'A=B',
      }),
    );
    expect(translationCacheSignature(base)).not.toBe(
      translationCacheSignature({ ...base, baseUrl: 'https://api.other.com/v1' }),
    );
    expect(translationCacheSignature(base)).not.toBe(
      translationCacheSignature({ ...base, model: 'other-model' }),
    );
    expect(translationCacheSignature(base)).not.toBe(
      translationCacheSignature({ ...base, glossary: 'A=B' }),
    );
  });

  it('写入后可读取，空译文忽略', () => {
    expect(getCachedTranslation('# 你好', 'English', signature)).toBeNull();
    setCachedTranslation('# 你好', 'English', signature, '# Hello');
    expect(getCachedTranslation('# 你好', 'English', signature)).toBe('# Hello');

    setCachedTranslation('# 空', 'English', signature, '   \n\t ');
    expect(getCachedTranslation('# 空', 'English', signature)).toBeNull();
  });

  it('同一缓存键再次写入会覆盖为新值', () => {
    setCachedTranslation('# 你好', 'English', signature, '# Hello');
    setCachedTranslation('# 你好', 'English', signature, '# Hi');
    expect(getCachedTranslation('# 你好', 'English', signature)).toBe('# Hi');
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '') as {
      entries: unknown[];
    };
    expect(stored.entries).toHaveLength(1);
  });

  it('可清除全部翻译缓存而不影响其他本地设置', () => {
    localStorage.setItem('settings', '{"theme":"dark"}');
    setCachedTranslation('# 你好', 'English', signature, '# Hello');

    clearTranslationCache();

    expect(getCachedTranslation('# 你好', 'English', signature)).toBeNull();
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(localStorage.getItem('settings')).toBe('{"theme":"dark"}');
  });

  it('地址、模型或术语表签名变化时缓存隔离', () => {
    const otherModel = translationCacheSignature({
      baseUrl: 'https://api.example.com/v1',
      model: 'other-model',
      glossary: '提示块=callout',
    });
    const otherGlossary = translationCacheSignature({
      baseUrl: 'https://api.example.com/v1',
      model: 'gpt-4o-mini',
      glossary: '提示块=admonition',
    });
    setCachedTranslation('# 你好', 'English', signature, '# Hello');
    expect(getCachedTranslation('# 你好', 'English', otherModel)).toBeNull();
    expect(getCachedTranslation('# 你好', 'English', otherGlossary)).toBeNull();
    expect(getCachedTranslation('# 你好', '日本語', signature)).toBeNull();
  });

  it('超过条数上限时淘汰最旧条目', () => {
    for (let index = 0; index < TRANSLATION_CACHE_MAX_ENTRIES + 2; index += 1) {
      setCachedTranslation(`# 文档 ${index}`, 'English', signature, `# Doc ${index}`);
    }
    expect(getCachedTranslation('# 文档 0', 'English', signature)).toBeNull();
    expect(getCachedTranslation('# 文档 1', 'English', signature)).toBeNull();
    expect(getCachedTranslation('# 文档 2', 'English', signature)).toBe('# Doc 2');
    expect(
      getCachedTranslation(`# 文档 ${TRANSLATION_CACHE_MAX_ENTRIES + 1}`, 'English', signature),
    ).toBe(`# Doc ${TRANSLATION_CACHE_MAX_ENTRIES + 1}`);
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '') as {
      entries: unknown[];
    };
    expect(stored.entries).toHaveLength(TRANSLATION_CACHE_MAX_ENTRIES);
  });

  it('超过字节上限时淘汰最旧条目，单条过大不写入', () => {
    const chunk = 'a'.repeat(200 * 1024);
    setCachedTranslation('# 一', 'English', signature, chunk);
    setCachedTranslation('# 二', 'English', signature, chunk);
    setCachedTranslation('# 三', 'English', signature, chunk);
    expect(getCachedTranslation('# 一', 'English', signature)).toBeNull();
    expect(getCachedTranslation('# 二', 'English', signature)).toBe(chunk);
    expect(getCachedTranslation('# 三', 'English', signature)).toBe(chunk);

    const tooLarge = 'b'.repeat(TRANSLATION_CACHE_MAX_BYTES + 1);
    setCachedTranslation('# 超大', 'English', signature, tooLarge);
    expect(getCachedTranslation('# 超大', 'English', signature)).toBeNull();
  });

  it('损坏 JSON 与非法条目不导致崩溃', () => {
    localStorage.setItem(STORAGE_KEY, '{oops');
    expect(getCachedTranslation('# 你好', 'English', signature)).toBeNull();

    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        version: 1,
        entries: [
          null,
          'bad',
          { key: 1, target: 'English', signature, markdown: '# X', updatedAt: 1 },
          { key: 'k', target: 'English', signature, markdown: '   ', updatedAt: 1 },
        ],
      }),
    );
    expect(getCachedTranslation('# 你好', 'English', signature)).toBeNull();
    setCachedTranslation('# 你好', 'English', signature, '# Hello');
    expect(getCachedTranslation('# 你好', 'English', signature)).toBe('# Hello');
  });
});
