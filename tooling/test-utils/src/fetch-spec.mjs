/**
 * 规范语料的来源校验器。三份固件（cmark-gfm 的 spec.txt / extensions.txt 与
 * CommonMark 0.31.2 的 JSON 固件）此前既没有下载脚本也没有指纹校验，
 * 改语料等于改考卷，这里把闭环补上。
 *
 *   node tooling/test-utils/src/fetch-spec.mjs --check    # 离线：盘上固件 vs SPECSOURCES
 *   node tooling/test-utils/src/fetch-spec.mjs            # 联网：下载上游并与盘上比对
 *   node tooling/test-utils/src/fetch-spec.mjs --accept   # 联网：下载并覆盖 fixtures + 回填指纹
 *
 * `--check` 不做任何网络请求，可以直接进 CI；后两种需要联网。
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const fixtures = resolve(join(here, '../fixtures'));
const sourcesPath = join(fixtures, 'SPECSOURCES.json');

const SOURCES = {
  'gfm-spec.txt': 'https://raw.githubusercontent.com/github/cmark-gfm/master/test/spec.txt',
  'gfm-extensions.txt':
    'https://raw.githubusercontent.com/github/cmark-gfm/master/test/extensions.txt',
  'commonmark-spec.json': 'https://spec.commonmark.org/0.31.2/spec.json',
};

const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex');
const readFixture = (name) => readFileSync(join(fixtures, name));

const recorded = JSON.parse(readFileSync(sourcesPath, 'utf8')).specs;
const flags = process.argv.slice(2);
const mode = flags.includes('--accept') ? 'accept' : flags.includes('--check') ? 'check' : 'fetch';

let problems = 0;
const report = (line) => console.log(line);

/* ---------- 1. 盘上固件 vs SPECSOURCES（离线，永远先做） ---------- */
for (const [name, entry] of Object.entries(recorded)) {
  const buffer = readFixture(name);
  const actual = sha256(buffer);
  const hashOk = actual === entry.sha256;
  const sizeOk = entry.bytes === undefined || buffer.length === entry.bytes;
  if (!hashOk || !sizeOk) {
    problems += 1;
    report(
      `✗ ${name}: sha256 ${hashOk ? 'OK' : `不符（盘上 ${actual}）`} / 字节 ${sizeOk ? 'OK' : `不符（盘上 ${buffer.length}，记录 ${entry.bytes}）`}`,
    );
  } else {
    report(`✓ ${name}: sha256 与 SPECSOURCES 一致（${buffer.length} B）`);
  }
}

/* ---------- 2. 上游比对 / 更新 ---------- */
if (mode !== 'check') {
  /** 逐条比较 CommonMark JSON 的用例内容：官方 JSON 的键序与本仓库固件不同，不能按字节比 */
  const compareJson = (localText, remoteText) => {
    const parse = (text) =>
      Array.isArray(JSON.parse(text)) ? JSON.parse(text) : JSON.parse(text).example;
    const local = parse(localText);
    const remote = parse(remoteText);
    if (local.length !== remote.length)
      return `用例数不同：本地 ${local.length} / 上游 ${remote.length}`;
    for (let i = 0; i < local.length; i++) {
      const a = local[i];
      const b = remote[i];
      if (a.markdown !== b.markdown || a.html !== b.html || a.example !== b.example) {
        return `第 ${i + 1} 条不同（example ${a.example}）`;
      }
    }
    return null;
  };

  for (const [name, url] of Object.entries(SOURCES)) {
    let remote;
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      remote = Buffer.from(await response.arrayBuffer());
    } catch (error) {
      problems += 1;
      report(`✗ ${name}: 下载失败 ${error.message}（离线环境请改用 --check）`);
      continue;
    }
    const local = readFixture(name);
    if (sha256(remote) === sha256(local)) {
      report(`✓ ${name}: 与上游逐字节一致`);
      continue;
    }
    if (
      name.endsWith('.json') &&
      compareJson(local.toString('utf8'), remote.toString('utf8')) === null
    ) {
      report(`✓ ${name}: 与上游用例逐条一致（仅 JSON 键序/空白不同，故字节哈希不等）`);
      continue;
    }
    if (mode === 'accept') {
      writeFileSync(join(fixtures, name), remote);
      const entry = recorded[name];
      entry.sha256 = sha256(remote);
      if (entry.bytes !== undefined) entry.bytes = remote.length;
      report(`↻ ${name}: 已按上游覆盖，新 sha256 ${entry.sha256}`);
    } else {
      problems += 1;
      report(
        `✗ ${name}: 与上游不一致（本地 ${sha256(local).slice(0, 12)}… / 上游 ${sha256(remote).slice(0, 12)}…）`,
      );
    }
  }

  if (mode === 'accept') {
    writeFileSync(
      sourcesPath,
      `${JSON.stringify(JSON.parse(readFileSync(sourcesPath, 'utf8')), null, 2)}\n`,
    );
    report(`已回填 ${sourcesPath}`);
  }
}

if (problems > 0) {
  console.error(`固件校验未通过：${problems} 项`);
  process.exit(1);
}
console.log(mode === 'check' ? '固件指纹校验通过' : '固件与上游一致');
