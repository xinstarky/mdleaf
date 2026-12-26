/**
 * 发布前/发布后统一检查。
 *
 *   node tooling/check-release.mjs             # 本地工作区、版本字段
 *   node tooling/check-release.mjs --tagged    # 还要求 v<version> 标签指向 HEAD
 *   node tooling/check-release.mjs --remote    # 核对 GitHub/Gitea 的 main、标签、Release 与资产哈希
 *
 * 远端资产会下载到系统临时目录，逐项计算 SHA-256，再与 SHA256SUMS.txt、
 * 另一平台的同名资产及仓库根目录 mdleaf.exe 比较；临时文件在检查结束后删除。
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));

export function parseGitHubRemote(remote) {
  const match = /github\.com[:/]([^/]+)\/([^/]+?)(?:\.git)?$/u.exec(remote.trim());
  return match === null ? null : `${match[1]}/${match[2]}`;
}

export function parseGiteaRemote(remote) {
  let url;
  try {
    url = new URL(remote);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  const parts = url.pathname.replace(/^\/+|\/+$/gu, '').split('/');
  if (parts.length < 2) return null;
  const owner = parts[0];
  const repo = parts
    .slice(1)
    .join('/')
    .replace(/\.git$/u, '');
  return owner && repo ? { baseUrl: url.origin, owner, repo } : null;
}

export function parseChecksums(text) {
  const checksums = new Map();
  for (const line of text.split(/\r?\n/u)) {
    const match = /^([0-9a-f]{64})\s+\*?(.+)$/iu.exec(line.trim());
    if (match !== null) checksums.set(match[2], match[1].toLowerCase());
  }
  return checksums;
}

function command(commandName, args, options = {}) {
  const result = spawnSync(commandName, args, {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    ...options,
  });
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || '').trim();
    throw new Error(`${commandName} ${args.join(' ')} 失败${detail ? `：${detail}` : ''}`);
  }
  return result.stdout.trim();
}

function git(...args) {
  return command('git', args);
}

function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function requiredAssets(version) {
  return [
    'mdleaf.exe',
    `Mdleaf_${version}_x64-setup.exe`,
    'LICENSE',
    'THIRD-PARTY-NOTICES.md',
    'SHA256SUMS.txt',
  ];
}

function remoteCommit(remote, ref) {
  const output = git('ls-remote', remote, ref, `${ref}^{}`);
  if (output === '') return null;
  const rows = output
    .split(/\r?\n/u)
    .map((line) => line.split(/\s+/u))
    .filter((parts) => parts.length === 2);
  const peeled = rows.find(([, name]) => name === `${ref}^{}`);
  return (peeled ?? rows.find(([, name]) => name === ref))?.[0] ?? null;
}

async function downloadGiteaAsset(url, authorization, destination) {
  const response = await fetch(url, {
    headers: authorization ? { Authorization: authorization } : {},
    redirect: 'follow',
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  writeFileSync(destination, Buffer.from(await response.arrayBuffer()));
}

function downloadGitHubAssets(repo, tag, destination) {
  command('gh', ['release', 'download', tag, '--repo', repo, '--dir', destination, '--clobber'], {
    timeout: 600_000,
  });
}

function githubAssetDigest(asset) {
  const match = /^sha256:([0-9a-f]{64})$/iu.exec(asset?.digest ?? '');
  return match?.[1]?.toLowerCase() ?? null;
}

async function readGitHubRelease(repo, tag) {
  const raw = command('gh', [
    'release',
    'view',
    tag,
    '--repo',
    repo,
    '--json',
    'tagName,isDraft,isPrerelease,assets',
  ]);
  return JSON.parse(raw);
}

function giteaAuthorization(config) {
  const token = process.env.GITEA_TOKEN ?? process.env.GITEA_API_TOKEN ?? '';
  if (token) {
    const username = process.env.GITEA_USERNAME?.trim();
    return username
      ? `Basic ${Buffer.from(`${username}:${token}`).toString('base64')}`
      : `token ${token}`;
  }
  const url = new URL(config.baseUrl);
  const credential = spawnSync('git', ['credential', 'fill'], {
    cwd: root,
    encoding: 'utf8',
    input: `protocol=${url.protocol.slice(0, -1)}\nhost=${url.host}\n\n`,
  });
  if (credential.status !== 0) return null;
  const username = credential.stdout
    .split(/\r?\n/u)
    .find((line) => line.startsWith('username='))
    ?.slice('username='.length);
  const password = credential.stdout
    .split(/\r?\n/u)
    .find((line) => line.startsWith('password='))
    ?.slice('password='.length);
  if (!username || !password) return null;
  return `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`;
}

async function readGiteaRelease(config, tag, authorization) {
  const apiUrl =
    `${config.baseUrl}/api/v1/repos/${encodeURIComponent(config.owner)}/` +
    `${encodeURIComponent(config.repo)}/releases/tags/${encodeURIComponent(tag)}`;
  const response = await fetch(apiUrl, {
    headers: {
      Accept: 'application/json',
      ...(authorization ? { Authorization: authorization } : {}),
    },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

async function verifyRemote(version) {
  const tag = `v${version}`;
  const head = git('rev-parse', 'HEAD^{commit}');
  const localTag = git('rev-parse', `refs/tags/${tag}^{commit}`);
  const failures = [];
  const assert = (condition, message) => {
    if (!condition) failures.push(message);
  };
  assert(localTag === head, `${tag} 不指向当前 HEAD（${localTag} != ${head}）`);

  for (const remoteName of ['origin', 'gitea']) {
    const remote = git('remote', 'get-url', remoteName);
    assert(remoteCommit(remote, 'refs/heads/main') === head, `${remoteName} main 与 HEAD 不一致`);
    assert(
      remoteCommit(remote, `refs/tags/${tag}`) === head,
      `${remoteName} ${tag} 与 HEAD 不一致`,
    );
  }

  const githubRepo = parseGitHubRemote(git('remote', 'get-url', 'origin'));
  const gitea = parseGiteaRemote(git('remote', 'get-url', 'gitea'));
  if (githubRepo === null) throw new Error('无法从 origin 解析 GitHub owner/repo');
  if (gitea === null) throw new Error('无法从 gitea 解析 HTTP(S) 地址');
  const giteaAuth = giteaAuthorization(gitea);

  const [github, giteaRelease] = await Promise.all([
    readGitHubRelease(githubRepo, tag),
    readGiteaRelease(gitea, tag, giteaAuth),
  ]);
  assert(github.tagName === tag, `GitHub Release 标签为 ${github.tagName}`);
  assert(!github.isDraft && !github.isPrerelease, 'GitHub Release 仍是草稿或预发布');
  assert(
    giteaRelease.draft !== true && giteaRelease.prerelease !== true,
    'Gitea Release 仍是草稿或预发布',
  );

  const required = requiredAssets(version);
  const githubByName = new Map(github.assets.map((asset) => [asset.name, asset]));
  const giteaByName = new Map(
    (giteaRelease.assets ?? []).map((asset) => [
      asset.name,
      {
        ...asset,
        downloadUrl: asset.browser_download_url ?? asset.browserDownloadUrl,
      },
    ]),
  );
  for (const name of required) {
    assert(githubByName.has(name), `GitHub Release 缺少 ${name}`);
    assert(giteaByName.has(name), `Gitea Release 缺少 ${name}`);
  }

  const directory = mkdtempSync(join(tmpdir(), 'mdleaf-release-check-'));
  try {
    const hashes = { origin: new Map(), gitea: new Map() };
    const originDirectory = join(directory, 'origin');
    const giteaDirectory = join(directory, 'gitea');
    mkdirSync(originDirectory);
    mkdirSync(giteaDirectory);
    let originDownloaded = false;
    if (required.some((name) => githubAssetDigest(githubByName.get(name)) === null)) {
      try {
        downloadGitHubAssets(githubRepo, tag, originDirectory);
        originDownloaded = true;
      } catch (error) {
        failures.push(`下载 GitHub Release 资产失败：${error.message}`);
      }
    }
    for (const name of required) {
      const digest = githubAssetDigest(githubByName.get(name));
      if (digest !== null) hashes.origin.set(name, digest);
      const originPath = join(originDirectory, name);
      if (originDownloaded && !hashes.origin.has(name) && existsSync(originPath)) {
        hashes.origin.set(name, sha256File(originPath));
      }
      const giteaAsset = giteaByName.get(name);
      if (giteaAsset !== undefined && typeof giteaAsset.downloadUrl === 'string') {
        const path = join(giteaDirectory, name);
        try {
          await downloadGiteaAsset(
            new URL(giteaAsset.downloadUrl, gitea.baseUrl).href,
            giteaAuth,
            path,
          );
          hashes.gitea.set(name, sha256File(path));
        } catch (error) {
          failures.push(`下载 Gitea ${name} 失败：${error.message}`);
        }
      }
    }

    for (const name of required) {
      const originHash = hashes.origin.get(name);
      const giteaHash = hashes.gitea.get(name);
      if (originHash && giteaHash) {
        assert(originHash === giteaHash, `${name} 的 GitHub/Gitea 哈希不一致`);
      }
    }

    let checksumText = null;
    if (hashes.origin.has('SHA256SUMS.txt')) {
      if (!originDownloaded) {
        command(
          'gh',
          [
            'release',
            'download',
            tag,
            '--repo',
            githubRepo,
            '--pattern',
            'SHA256SUMS.txt',
            '--dir',
            originDirectory,
            '--clobber',
          ],
          { timeout: 60_000 },
        );
      }
      checksumText = readFileSync(join(originDirectory, 'SHA256SUMS.txt'), 'utf8');
    }
    if (checksumText !== null) {
      const expected = parseChecksums(checksumText);
      for (const name of required.filter((item) => item !== 'SHA256SUMS.txt')) {
        const actual = hashes.origin.get(name);
        const listed = expected.get(name);
        assert(listed !== undefined, `SHA256SUMS.txt 缺少 ${name}`);
        if (listed && actual) assert(listed === actual, `${name} 与 SHA256SUMS.txt 不一致`);
      }
    }

    const localPortable = join(root, 'mdleaf.exe');
    assert(existsSync(localPortable), '仓库根目录缺少本地 mdleaf.exe');
    if (existsSync(localPortable)) {
      const localHash = sha256File(localPortable);
      const githubHash = hashes.origin.get('mdleaf.exe');
      if (githubHash) assert(localHash === githubHash, '本地 mdleaf.exe 与 GitHub 资产哈希不一致');
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }

  return failures;
}

async function main() {
  const remote = process.argv.includes('--remote');
  const tagged = remote || process.argv.includes('--tagged');
  const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
  if (!/^1\.0\.\d+$/u.test(version)) throw new Error(`版本 ${version} 不符合 1.0.x`);

  const failures = [];
  const assert = (condition, message) => {
    if (!condition) failures.push(message);
  };

  try {
    command(process.execPath, ['tooling/version.mjs', '--check']);
    console.log(`✓ 版本字段一致：${version}`);
  } catch (error) {
    failures.push(error.message);
  }

  const status = git('status', '--porcelain');
  assert(status === '', `工作区存在未提交改动${status ? `：\n${status}` : ''}`);
  if (status === '') console.log('✓ 工作区干净');

  if (tagged) {
    try {
      const tagCommit = git('rev-parse', `refs/tags/v${version}^{commit}`);
      const head = git('rev-parse', 'HEAD^{commit}');
      assert(tagCommit === head, `v${version} 不指向 HEAD`);
      if (tagCommit === head) console.log(`✓ v${version} 指向当前提交`);
    } catch {
      failures.push(`缺少标签 v${version}`);
    }
  }

  if (remote) {
    try {
      failures.push(...(await verifyRemote(version)));
    } catch (error) {
      failures.push(`远端检查失败：${error.message}`);
    }
  }

  if (failures.length > 0) {
    console.error(`\n发布检查失败（${failures.length} 项）：`);
    for (const failure of failures) console.error(`- ${failure}`);
    process.exit(1);
  }
  console.log(
    remote ? '\n发布检查通过（本地 + GitHub + Gitea + 资产哈希）。' : '\n发布前检查通过。',
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
