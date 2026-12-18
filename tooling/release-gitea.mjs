/**
 * 在本地 Gitea 创建/更新指定标签的 Release，并上传构建产物与 SHA256SUMS.txt。
 *
 *   node tooling/release-gitea.mjs [--tag vX.Y.Z] [--skip-assets]
 *   pnpm release:gitea --tag vX.Y.Z
 *
 * 配置：
 *   GITEA_URL        默认 http://127.0.0.1:3000
 *   GITEA_REPO       默认从 git remote origin 解析，兜底 xinstarky/mdleaf
 *   GITEA_TOKEN      访问令牌（write:repository）；未设置时读取
 *                    GITEA_TOKEN_FILE 或 ~/.config/mdleaf/gitea-token
 *
 * 只上传与当前标签版本对应的 NSIS 安装包（文件名以 Mdleaf_<version> 开头），
 * 旧版本安装包会被忽略；更新 Release 时移除不在本次产物清单中的旧附件。
 *
 * --skip-assets 只创建/更新 Release 说明，不上传附件。
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_GITEA_URL = 'http://127.0.0.1:3000';
const DEFAULT_REPO = 'xinstarky/mdleaf';
const TAG_PATTERN = /^v\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/u;
const REPO_PATTERN = /^[^/]+\/[^/]+$/u;

function fail(message) {
  console.error(message);
  process.exit(1);
}

function parseArgs(argv) {
  let tag;
  let skipAssets = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--skip-assets') {
      skipAssets = true;
    } else if (arg === '--tag') {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith('--')) {
        fail('用法: node tooling/release-gitea.mjs [--tag vX.Y.Z] [--skip-assets]');
      }
      tag = value;
      index += 1;
    } else if (arg.startsWith('--tag=')) {
      tag = arg.slice('--tag='.length);
    } else {
      fail(`未知参数: ${arg}\n用法: node tooling/release-gitea.mjs [--tag vX.Y.Z] [--skip-assets]`);
    }
  }
  return { tag, skipAssets };
}

function parseRepoFromRemote(remoteUrl) {
  let path = remoteUrl.trim();
  const withoutScheme = path.replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^/]*\//u, '');
  if (withoutScheme !== path) {
    path = withoutScheme;
  } else {
    // scp 风格：git@host:owner/name.git
    path = path.replace(/^[^:/]+:/u, '');
  }
  path = path
    .replace(/^\/+/u, '')
    .replace(/\.git$/u, '')
    .replace(/\/+$/u, '');
  return REPO_PATTERN.test(path) ? path : undefined;
}

function resolveRepo() {
  const fromEnv = process.env.GITEA_REPO?.trim();
  if (fromEnv !== undefined && fromEnv !== '') {
    if (REPO_PATTERN.test(fromEnv)) return fromEnv;
    console.warn(`GITEA_REPO 格式无效（应为 owner/name），改用默认仓库 ${DEFAULT_REPO}`);
    return DEFAULT_REPO;
  }
  const remote = spawnSync('git', ['remote', 'get-url', 'origin'], { cwd: root, encoding: 'utf8' });
  if (remote.status === 0) {
    const parsed = parseRepoFromRemote(remote.stdout);
    if (parsed !== undefined) return parsed;
  }
  return DEFAULT_REPO;
}

function resolveToken() {
  const fromEnv = process.env.GITEA_TOKEN?.trim();
  if (fromEnv !== undefined && fromEnv !== '') return fromEnv;

  const tokenFile =
    process.env.GITEA_TOKEN_FILE?.trim() || join(homedir(), '.config', 'mdleaf', 'gitea-token');
  let token = '';
  try {
    if (existsSync(tokenFile)) token = readFileSync(tokenFile, 'utf8').trim();
  } catch {
    token = '';
  }
  if (token !== '') return token;

  fail(
    [
      `未找到 Gitea 访问令牌（${tokenFile} 为空或不存在）。`,
      '请在 Gitea 设置 → 应用 中生成一个具有 write:repository 权限的令牌，',
      '或在本机执行以下命令生成令牌：',
      '  D:\\gitea\\gitea.exe admin user generate-access-token --username xinstarky --token-name mdleaf-release --scopes write:repository --raw',
      '将令牌保存到上述文件（或设置环境变量 GITEA_TOKEN）；不要提交到仓库。',
    ].join('\n'),
  );
}

function extractReleaseNotes(tag) {
  const fallback = `Mdleaf ${tag}`;
  const changelogPath = join(root, 'CHANGELOG.md');
  if (!existsSync(changelogPath)) return fallback;
  const version = tag.replace(/^v/u, '');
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

function collectAssets(version) {
  const required = ['mdleaf.exe'];
  const optional = ['LICENSE', 'THIRD-PARTY-NOTICES.md'];
  const globDirs = [{ dir: 'apps/desktop/src-tauri/target/release/bundle/nsis', ext: '.exe' }];
  const escapedVersion = version.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  const currentVersionPattern = new RegExp(`^Mdleaf_${escapedVersion}(?:[_.-]|$)`, 'iu');

  const paths = [];
  for (const relative of required) {
    const fullPath = join(root, relative);
    if (!existsSync(fullPath) || !statSync(fullPath).isFile()) {
      fail(`缺少必须上传的产物：${relative}`);
    }
    paths.push(fullPath);
  }
  for (const relative of optional) {
    const fullPath = join(root, relative);
    if (existsSync(fullPath) && statSync(fullPath).isFile()) paths.push(fullPath);
  }
  let installerCount = 0;
  for (const { dir, ext } of globDirs) {
    const fullDir = join(root, dir);
    if (!existsSync(fullDir) || !statSync(fullDir).isDirectory()) continue;
    const names = readdirSync(fullDir)
      .filter((name) => name.toLowerCase().endsWith(ext) && currentVersionPattern.test(name))
      .sort();
    for (const name of names) {
      const fullPath = join(fullDir, name);
      if (statSync(fullPath).isFile()) {
        paths.push(fullPath);
        installerCount += 1;
      }
    }
  }
  if (installerCount === 0) {
    fail(
      [
        `缺少当前版本（${version}）的 NSIS 安装包：apps/desktop/src-tauri/target/release/bundle/nsis/Mdleaf_${version}...setup.exe`,
        '请先运行 pnpm --filter @mdleaf/desktop exec tauri build --bundles nsis 构建',
      ].join('\n'),
    );
  }

  const seen = new Set();
  const assets = [];
  for (const fullPath of paths) {
    const name = basename(fullPath);
    if (seen.has(name)) continue;
    seen.add(name);
    assets.push({ name, bytes: readFileSync(fullPath) });
  }

  const sums = assets
    .map((asset) => ({
      name: asset.name,
      hash: createHash('sha256').update(asset.bytes).digest('hex'),
    }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const sumsContent = sums.map((entry) => `${entry.hash} *${entry.name}\n`).join('');
  assets.push({ name: 'SHA256SUMS.txt', bytes: Buffer.from(sumsContent, 'utf8') });
  return assets;
}

async function main() {
  const { tag: tagArg, skipAssets } = parseArgs(
    process.argv.slice(2).filter((arg) => arg !== '--'),
  );

  const packageJson = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const tag = tagArg ?? `v${packageJson.version}`;
  if (!TAG_PATTERN.test(tag)) {
    fail(`标签格式无效：${tag}（应为 vX.Y.Z，例如 v1.0.0）`);
  }

  const giteaUrl = (process.env.GITEA_URL?.trim() || DEFAULT_GITEA_URL).replace(/\/+$/u, '');
  const repo = resolveRepo();
  const token = resolveToken();
  const apiBase = `${giteaUrl}/api/v1/repos/${repo}`;
  const headers = { Authorization: `token ${token}` };

  async function readFailure(response) {
    let text = '';
    try {
      text = await response.text();
    } catch {
      text = '';
    }
    fail(
      `Gitea API 请求失败：HTTP ${response.status} ${response.statusText}\n${text.slice(0, 300)}`,
    );
  }

  async function getReleaseByTag() {
    const response = await fetch(`${apiBase}/releases/tags/${encodeURIComponent(tag)}`, {
      headers,
    });
    if (response.status === 404) return undefined;
    if (!response.ok) await readFailure(response);
    return response.json();
  }

  const name = `Mdleaf ${tag}`;
  const body = extractReleaseNotes(tag);

  console.log(`→ 创建/更新 Gitea Release：${repo} ${tag}`);
  let release = await getReleaseByTag();
  if (release === undefined) {
    // 先直接创建 Release；只有遇到 git 先推送标签留下的 tag-only 记录冲突时，
    // 才删除该标签记录并重试（避免创建失败时远端标签已经被删掉）。
    let targetCommitish = '';
    const tagResponse = await fetch(`${apiBase}/tags/${encodeURIComponent(tag)}`, { headers });
    let tagExists = false;
    if (tagResponse.ok) {
      tagExists = true;
      const tagInfo = await tagResponse.json();
      const sha = tagInfo?.commit?.sha;
      if (typeof sha === 'string') targetCommitish = sha;
    } else if (tagResponse.status !== 404) {
      await readFailure(tagResponse);
    }
    const postRelease = async () => {
      const response = await fetch(`${apiBase}/releases`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tag_name: tag,
          name,
          body,
          draft: false,
          prerelease: false,
          ...(targetCommitish !== '' ? { target_commitish: targetCommitish } : {}),
        }),
      });
      if (response.ok) return response;
      let text = '';
      try {
        text = await response.text();
      } catch {
        text = '';
      }
      const error = new Error(
        `Gitea 创建 Release 失败：HTTP ${response.status} ${response.statusText}\n${text.slice(0, 300)}`,
      );
      throw error;
    };
    try {
      release = await (await postRelease()).json();
    } catch (firstError) {
      if (!tagExists) throw firstError;
      const firstMessage = firstError instanceof Error ? firstError.message : String(firstError);
      console.log(
        `  创建 Release 失败（${firstMessage.split('\n')[0]}），尝试删除 tag-only 记录后重试：${tag}`,
      );
      const deleteTagResponse = await fetch(`${apiBase}/tags/${encodeURIComponent(tag)}`, {
        method: 'DELETE',
        headers,
      });
      // 部分 Gitea 版本未开放 DELETE 标签路由（返回 404 路由不存在 / 405），
      // 但允许直接针对已推送的标签创建 Release；此时忽略删除失败并继续重试创建。
      if (
        deleteTagResponse.status !== 204 &&
        !deleteTagResponse.ok &&
        deleteTagResponse.status !== 404 &&
        deleteTagResponse.status !== 405
      ) {
        await readFailure(deleteTagResponse);
      }
      try {
        release = await (await postRelease()).json();
      } catch (retryError) {
        const detail = retryError instanceof Error ? retryError.message : String(retryError);
        fail(
          `创建 Release 失败，且远端标签 ${tag} 可能已被移除；请执行 git push origin ${tag} 恢复标签后重试。\n${detail}`,
        );
      }
    }
  } else {
    const response = await fetch(`${apiBase}/releases/${release.id}`, {
      method: 'PATCH',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, body, draft: false, prerelease: false }),
    });
    if (!response.ok) await readFailure(response);
    release = await response.json();
  }

  if (skipAssets) {
    console.log(`Gitea Release 就绪：${repo} ${tag}（跳过附件）`);
    return;
  }

  const assets = collectAssets(tag.replace(/^v/u, ''));
  // 分页拉取全部附件，避免 50 条之后的旧附件永远不被清理
  const existingAssets = [];
  for (let page = 1; page <= 100; page += 1) {
    const assetsResponse = await fetch(
      `${apiBase}/releases/${release.id}/assets?limit=50&page=${page}`,
      { headers },
    );
    if (!assetsResponse.ok) await readFailure(assetsResponse);
    const batch = await assetsResponse.json();
    if (!Array.isArray(batch) || batch.length === 0) break;
    existingAssets.push(...batch);
    if (batch.length < 50) break;
  }
  const expectedNames = new Set(assets.map((asset) => asset.name));
  for (const asset of existingAssets) {
    if (expectedNames.has(asset.name)) continue;
    const deleteResponse = await fetch(`${apiBase}/releases/${release.id}/assets/${asset.id}`, {
      method: 'DELETE',
      headers,
    });
    if (deleteResponse.status !== 204 && !deleteResponse.ok) await readFailure(deleteResponse);
    console.log(`  已移除旧附件 ${asset.name}`);
  }
  const existingByName = new Map(existingAssets.map((asset) => [asset.name, asset.id]));

  let uploaded = 0;
  for (const asset of assets) {
    const existingId = existingByName.get(asset.name);
    if (existingId !== undefined) {
      const deleteResponse = await fetch(`${apiBase}/releases/${release.id}/assets/${existingId}`, {
        method: 'DELETE',
        headers,
      });
      if (deleteResponse.status !== 204 && !deleteResponse.ok) await readFailure(deleteResponse);
    }

    const form = new FormData();
    form.append('attachment', new Blob([asset.bytes]), asset.name);
    const uploadResponse = await fetch(
      `${apiBase}/releases/${release.id}/assets?name=${encodeURIComponent(asset.name)}`,
      { method: 'POST', headers, body: form },
    );
    if (uploadResponse.status !== 201 && uploadResponse.status !== 200) {
      await readFailure(uploadResponse);
    }
    uploaded += 1;
    console.log(`  已上传 ${asset.name}`);
  }

  console.log(`Gitea Release 就绪：${repo} ${tag}（上传 ${uploaded} 个附件）`);
}

await main();
