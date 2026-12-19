/**
 * 把当前版本的安装包、便携版与更新清单发布到更新服务（Nginx 静态目录），
 * 供客户端通过 https://<域名>/updates/latest.json 检查更新。
 *
 *   node tooling/publish-updates.mjs [--tag vX.Y.Z] [--skip-upload]
 *   pnpm publish:updates --tag vX.Y.Z
 *
 * 配置（均可通过环境变量覆盖）：
 *   MDLEAF_UPDATE_HOST        默认 root@mdleaf.xinstarky.cn
 *   MDLEAF_UPDATE_DIR         服务器目录，默认 /var/www/mdleaf-updates
 *   MDLEAF_UPDATE_PUBLIC_URL  对外基础地址，默认 https://mdleaf.xinstarky.cn/updates
 *   MDLEAF_UPDATE_SSH_KEY     SSH 身份文件，默认 ~/.ssh/id_ed25519
 *   MDLEAF_UPDATE_SIGNING_KEY 更新清单签名私钥，默认 ~/.config/mdleaf/update-signing-key.pem
 *
 * 清单会用离线私钥签名（ECDSA P-256 / SHA-256），并用仓库内 update-public-key.pem 自检。
 * 需要在服务器上预先配置好免密 SSH 登录（authorized_keys），脚本不保存任何密码。
 */
import { spawnSync } from 'node:child_process';
import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { updateManifestSigningPayload } from '../apps/editor/src/update-signing.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TAG_PATTERN = /^v\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/u;
const SAFE_NAME = /^[A-Za-z0-9._-]+$/u;
const REMOTE_DIR_PATTERN = /^\/[A-Za-z0-9._/-]+$/u;
const DEFAULT_HOST = 'root@mdleaf.xinstarky.cn';
const DEFAULT_REMOTE_DIR = '/var/www/mdleaf-updates';
const DEFAULT_PUBLIC_URL = 'https://mdleaf.xinstarky.cn/updates';
const DEFAULT_SIGNING_KEY = join(homedir(), '.config', 'mdleaf', 'update-signing-key.pem');
const PUBLIC_KEY_PATH = join(root, 'apps', 'desktop', 'src-tauri', 'update-public-key.pem');
const MAX_NOTES_LENGTH = 20_000;

/** 按 UTF-16 长度截断更新说明且不拆开代理对，与客户端校验上限保持一致。 */
function truncateNotes(text) {
  let out = '';
  for (const char of text) {
    if (out.length + char.length > MAX_NOTES_LENGTH) break;
    out += char;
  }
  return out;
}

function loadUpdateSigningKey() {
  const keyPath = process.env.MDLEAF_UPDATE_SIGNING_KEY?.trim() || DEFAULT_SIGNING_KEY;
  if (!existsSync(keyPath)) {
    fail(
      `未找到更新清单签名私钥：${keyPath}\n请先运行 node tooling/generate-update-keys.mjs 生成密钥（或设置 MDLEAF_UPDATE_SIGNING_KEY）。`,
    );
  }
  let key;
  try {
    key = createPrivateKey(readFileSync(keyPath, 'utf8'));
  } catch (error) {
    fail(
      `无法解析更新清单签名私钥（${keyPath}）：${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
    fail(`更新清单签名私钥必须是 EC P-256（prime256v1）密钥：${keyPath}`);
  }
  return key;
}

/**
 * 用本地离线私钥对更新清单签名，并用仓库内的客户端公钥复验，
 * 防止发布脚本误用与已构建客户端不匹配的密钥。
 */
function signUpdateManifest(manifest) {
  const privateKey = loadUpdateSigningKey();
  if (!existsSync(PUBLIC_KEY_PATH)) {
    fail(`缺少客户端更新公钥：${PUBLIC_KEY_PATH}（请运行 node tooling/generate-update-keys.mjs）`);
  }
  const publicKeyPem = readFileSync(PUBLIC_KEY_PATH, 'utf8');
  const payload = Buffer.from(updateManifestSigningPayload(manifest));
  const signatureBytes = sign('sha256', payload, {
    key: privateKey,
    dsaEncoding: 'ieee-p1363',
  });
  const publicKey = createPublicKey(publicKeyPem);
  if (
    signatureBytes.byteLength !== 64 ||
    !verify('sha256', payload, { key: publicKey, dsaEncoding: 'ieee-p1363' }, signatureBytes)
  ) {
    fail('更新清单签名自检失败：私钥与仓库内的 update-public-key.pem 不匹配');
  }
  return { ...manifest, signature: signatureBytes.toString('base64') };
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

function parseArgs(argv) {
  let tag;
  let skipUpload = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--skip-upload') {
      skipUpload = true;
    } else if (arg === '--tag') {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith('--')) {
        fail('用法: node tooling/publish-updates.mjs [--tag vX.Y.Z] [--skip-upload]');
      }
      tag = value;
      index += 1;
    } else if (arg.startsWith('--tag=')) {
      tag = arg.slice('--tag='.length);
    } else {
      fail(
        `未知参数: ${arg}\n用法: node tooling/publish-updates.mjs [--tag vX.Y.Z] [--skip-upload]`,
      );
    }
  }
  return { tag, skipUpload };
}

function extractReleaseNotes(version) {
  const changelogPath = join(root, 'CHANGELOG.md');
  if (!existsSync(changelogPath)) return '';
  const escaped = version.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  const heading = new RegExp(`^## ${escaped}(?![0-9A-Za-z.-])`, 'u');
  const lines = readFileSync(changelogPath, 'utf8').split(/\r?\n/u);
  const start = lines.findIndex((line) => heading.test(line));
  if (start === -1) return '';
  const collected = [];
  for (let index = start + 1; index < lines.length; index += 1) {
    if (lines[index].startsWith('## ')) break;
    collected.push(lines[index]);
  }
  return collected.join('\n').trim();
}

function resolvePublicUrl() {
  const raw = (process.env.MDLEAF_UPDATE_PUBLIC_URL?.trim() || DEFAULT_PUBLIC_URL).replace(
    /\/+$/u,
    '',
  );
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    fail(`MDLEAF_UPDATE_PUBLIC_URL 不是合法 URL：${raw}`);
  }
  const host = parsed.hostname.replace(/^\[|\]$/gu, '');
  const loopback = host === 'localhost' || host === '127.0.0.1' || host === '::1';
  if (
    (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && loopback)) ||
    (host.includes('.') === false && !loopback)
  ) {
    fail(`MDLEAF_UPDATE_PUBLIC_URL 必须使用域名 + HTTPS：${raw}`);
  }
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/u.test(host) && !loopback) {
    fail(`MDLEAF_UPDATE_PUBLIC_URL 不能使用裸 IP：${raw}`);
  }
  // 与客户端 new URL().toString() 规范化结果保持一致（小写主机名、去掉默认端口与多余斜杠）。
  return parsed.toString().replace(/\/+$/u, '');
}

function resolveRemoteDir() {
  const dir = process.env.MDLEAF_UPDATE_DIR?.trim() || DEFAULT_REMOTE_DIR;
  if (!REMOTE_DIR_PATTERN.test(dir) || dir.includes('..') || dir === '/') {
    fail(`MDLEAF_UPDATE_DIR 无效：${dir}`);
  }
  return dir.replace(/\/+$/u, '');
}

function resolveSshArgs() {
  const args = [
    '-o',
    'BatchMode=yes',
    '-o',
    'StrictHostKeyChecking=accept-new',
    '-o',
    'ConnectTimeout=15',
  ];
  const key = process.env.MDLEAF_UPDATE_SSH_KEY?.trim() || join(homedir(), '.ssh', 'id_ed25519');
  if (existsSync(key)) args.push('-i', key);
  return args;
}

function runSsh(command, { input, stdio = 'inherit' } = {}) {
  const host = process.env.MDLEAF_UPDATE_HOST?.trim() || DEFAULT_HOST;
  const args = [...resolveSshArgs(), host, command];
  const result =
    input === undefined
      ? spawnSync('ssh', args, { cwd: root, stdio })
      : spawnSync('ssh', args, {
          cwd: root,
          input,
          encoding: 'utf8',
          stdio: ['pipe', 'inherit', 'inherit'],
        });
  if (result.error !== undefined) {
    fail(`无法执行 ssh：${result.error.message}（需要本机安装 OpenSSH 并配置免密登录）`);
  }
  if (result.status !== 0) fail(`SSH 命令失败（退出码 ${result.status ?? 'null'}）`);
}

function runScp(localPath, remotePath) {
  const host = process.env.MDLEAF_UPDATE_HOST?.trim() || DEFAULT_HOST;
  const args = [...resolveSshArgs(), localPath, `${host}:${remotePath}`];
  const result = spawnSync('scp', args, { cwd: root, stdio: 'inherit' });
  if (result.error !== undefined) {
    fail(`无法执行 scp：${result.error.message}（需要本机安装 OpenSSH）`);
  }
  if (result.status !== 0) fail(`上传 ${localPath} 失败（退出码 ${result.status ?? 'null'}）`);
}

function collectInstaller(version) {
  const dir = join(root, 'apps/desktop/src-tauri/target/release/bundle/nsis');
  if (!existsSync(dir) || !statSync(dir).isDirectory()) {
    fail(
      '缺少 NSIS 安装包目录，请先运行 pnpm --filter @mdleaf/desktop exec tauri build --bundles nsis',
    );
  }
  const escaped = version.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  const pattern = new RegExp(`^Mdleaf_${escaped}(?:[_.-]|$).*\\.exe$`, 'iu');
  const names = readdirSync(dir)
    .filter((name) => pattern.test(name) && SAFE_NAME.test(name))
    .sort();
  if (names.length === 0) {
    fail(`缺少当前版本（${version}）的 NSIS 安装包：${dir}`);
  }
  return join(dir, names[0]);
}

function describeFile(localPath, remoteName, publicBaseUrl) {
  const localName = basename(localPath);
  if (!SAFE_NAME.test(localName) || !SAFE_NAME.test(remoteName)) {
    fail(`产物文件名包含不安全字符：${localName} / ${remoteName}`);
  }
  const bytes = readFileSync(localPath);
  return {
    asset: {
      name: remoteName,
      url: `${publicBaseUrl}/files/${remoteName}`,
      size: bytes.byteLength,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    },
    localPath,
    remotePath: `files/${remoteName}`,
  };
}

function main() {
  const { tag: tagArg, skipUpload } = parseArgs(
    process.argv.slice(2).filter((arg) => arg !== '--'),
  );
  const packageJson = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const tag = tagArg ?? `v${packageJson.version}`;
  if (!TAG_PATTERN.test(tag)) {
    fail(`标签格式无效：${tag}（应为 vX.Y.Z，例如 v1.1.20）`);
  }
  const version = tag.replace(/^v/u, '');
  const publicBaseUrl = resolvePublicUrl();
  const remoteDir = resolveRemoteDir();

  const installerPath = collectInstaller(version);
  const portablePath = join(root, 'apps/desktop/src-tauri/target/release/mdleaf-desktop.exe');
  if (!existsSync(portablePath) || !statSync(portablePath).isFile()) {
    fail('缺少便携版可执行文件 apps/desktop/src-tauri/target/release/mdleaf-desktop.exe，请先构建');
  }

  const installerName = basename(installerPath);
  const installer = describeFile(installerPath, installerName, publicBaseUrl);
  const portable = describeFile(portablePath, `mdleaf-${version}.exe`, publicBaseUrl);

  const unsignedManifest = {
    version,
    releasedAt: new Date().toISOString(),
    notes: truncateNotes(extractReleaseNotes(version)),
    installer: installer.asset,
    portable: portable.asset,
  };
  const manifest = signUpdateManifest(unsignedManifest);
  const manifestJson = `${JSON.stringify(manifest, null, 2)}\n`;

  console.log(
    `→ 生成更新清单 ${version}（安装包 ${manifest.installer.size} 字节，便携版 ${manifest.portable.size} 字节，已离线签名）`,
  );
  if (skipUpload) {
    console.log(manifestJson);
    return;
  }

  console.log(`→ 上传产物到 ${remoteDir}`);
  runSsh(`mkdir -p ${remoteDir}/files && chmod 755 ${remoteDir} ${remoteDir}/files`);
  runScp(installer.localPath, `${remoteDir}/${installer.remotePath}`);
  runScp(portable.localPath, `${remoteDir}/${portable.remotePath}`);
  runSsh(
    `cat > ${remoteDir}/.latest.json.tmp && chmod 644 ${remoteDir}/.latest.json.tmp && mv -f ${remoteDir}/.latest.json.tmp ${remoteDir}/latest.json`,
    { input: manifestJson },
  );
  runSsh(`chmod 644 ${remoteDir}/${installer.remotePath} ${remoteDir}/${portable.remotePath}`);

  console.log(`更新清单已发布：${publicBaseUrl}/latest.json`);
  console.log(`  安装包：${manifest.installer.url}`);
  console.log(`  便携版：${manifest.portable.url}`);
}

main();
