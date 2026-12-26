import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const directories: string[] = [];

function report(parseMs: number): string {
  return JSON.stringify({
    version: 1,
    results: [{ name: 'fixture', perDoc: parseMs }],
    incremental: [{ name: 'typing', fullMs: parseMs, incrementalMs: 1 }],
  });
}

function fixture(parseMs: number): string {
  const directory = mkdtempSync(join(tmpdir(), 'mdleaf-bench-compare-'));
  directories.push(directory);
  const path = join(directory, 'report.json');
  writeFileSync(path, report(parseMs), 'utf8');
  return path;
}

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('benchmark comparison', () => {
  it('允许阈值内的 CI 波动', () => {
    const result = spawnSync(
      process.execPath,
      ['tooling/bench-compare.mjs', fixture(140), fixture(100), '--tolerance', '1.6'],
      { cwd: root, encoding: 'utf8' },
    );
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  it('超过相对阈值时返回失败', () => {
    const result = spawnSync(
      process.execPath,
      ['tooling/bench-compare.mjs', fixture(220), fixture(100), '--tolerance', '1.6'],
      { cwd: root, encoding: 'utf8' },
    );
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('相对回退阈值');
  });
});
