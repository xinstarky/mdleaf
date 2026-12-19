/**
 * 从仓库根目录的 CHANGELOG.md 读取指定版本的更新说明段落，
 * 供 Gitea Release 说明与更新清单共用。
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** 返回版本段落正文（不含 `## 版本` 标题）；找不到或为空时返回 fallback。 */
export function extractReleaseNotes(version, fallback = '') {
  const changelogPath = join(root, 'CHANGELOG.md');
  if (!existsSync(changelogPath)) return fallback;
  const escaped = version.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  const heading = new RegExp(`^## ${escaped}(?![0-9A-Za-z.-])`, 'u');
  const lines = readFileSync(changelogPath, 'utf8').split(/\r?\n/u);
  const start = lines.findIndex((line) => heading.test(line));
  if (start === -1) return fallback;
  const collected = [];
  for (let index = start + 1; index < lines.length; index += 1) {
    if (lines[index].startsWith('## ')) break;
    collected.push(lines[index]);
  }
  const body = collected.join('\n').trim();
  return body === '' ? fallback : body;
}
