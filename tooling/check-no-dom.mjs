/**
 * 架构护栏：内核不得依赖 DOM 或 Node 全局对象。
 * tsconfig 已经通过 `lib: ["es2022"]` + `types: []` 在编译期拦住大部分情况，
 * 这里再做一次运行期兜底，防止有人绕过 tsconfig。
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOTS = ['packages/core/src', 'packages/plugins/src'];
const FORBIDDEN = /\b(document|window|navigator|Buffer|process|globalThis\.process)\b/;

function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

function walk(dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walk(path));
    else if (entry.name.endsWith('.ts')) files.push(path);
  }
  return files;
}

const hits = [];
for (const root of ROOTS) {
  for (const file of walk(root)) {
    const lines = stripComments(readFileSync(file, 'utf8')).split('\n');
    lines.forEach((line, index) => {
      if (FORBIDDEN.test(line)) hits.push(`${file}:${index + 1}: ${line.trim()}`);
    });
  }
}

if (hits.length > 0) {
  console.error('源码中出现了被禁止的全局对象：');
  for (const hit of hits) console.error(`  ${hit}`);
  process.exit(1);
}

console.log(`OK: ${ROOTS.join(', ')} 中没有 DOM / Node 全局引用`);
