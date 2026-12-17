import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../../', import.meta.url));

function packageJson(path: string): { dependencies?: Record<string, string> } {
  return JSON.parse(readFileSync(`${root}${path}`, 'utf8')) as {
    dependencies?: Record<string, string>;
  };
}

describe('包依赖约束', () => {
  it('内核没有运行时依赖', () => {
    expect(packageJson('packages/core/package.json').dependencies ?? {}).toEqual({});
  });
});
