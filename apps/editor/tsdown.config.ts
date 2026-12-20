import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { defineConfig } from 'tsdown';
import { isLoopbackHost } from './src/shared/net.ts';

/**
 * 构建期校验授权服务地址：
 * - 未设置：允许（本地/CI 测试构建），但产物不包含授权地址，激活会提示未配置；
 * - 已设置：必须是 HTTPS，且不允许裸 IP（本机回环开发地址除外）。
 * 正式发布由 tooling/ship.mjs 强制要求已设置。
 */
function resolveLicenseApiUrl(): string {
  const raw = (process.env.MDLEAF_LICENSE_API_URL ?? '').trim().replace(/\/+$/u, '');
  if (raw === '') {
    console.warn(
      '[editor] MDLEAF_LICENSE_API_URL 未设置：本次构建不包含授权服务地址，激活与联网校验将不可用（仅供本地/CI 测试；正式发布请设置域名 + HTTPS）。',
    );
    return '';
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`MDLEAF_LICENSE_API_URL 不是合法 URL：${raw}`);
  }
  const host = parsed.hostname.replace(/^\[|\]$/gu, '');
  if (parsed.protocol === 'https:') {
    if (isIP(host) !== 0 && !isLoopbackHost(host)) {
      throw new Error(
        'MDLEAF_LICENSE_API_URL 不能使用裸 IP：受信任证书通常签发给域名，请填写如 https://license.example.com 的正式地址',
      );
    }
    return raw;
  }
  if (parsed.protocol === 'http:' && isLoopbackHost(host)) return raw;
  throw new Error('MDLEAF_LICENSE_API_URL 必须使用 HTTPS（仅本机回环地址允许 http://）');
}

/**
 * 更新清单地址：MDLEAF_UPDATE_API_URL 未设置时跟随授权服务域名
 * （<MDLEAF_LICENSE_API_URL>/updates/latest.json）；校验规则与授权地址一致。
 */
function resolveUpdateApiUrl(licenseApiUrl: string): string {
  const raw = (process.env.MDLEAF_UPDATE_API_URL ?? '').trim().replace(/\/+$/u, '');
  if (raw === '') {
    return licenseApiUrl === '' ? '' : `${licenseApiUrl}/updates/latest.json`;
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`MDLEAF_UPDATE_API_URL 不是合法 URL：${raw}`);
  }
  const host = parsed.hostname.replace(/^\[|\]$/gu, '');
  if (parsed.protocol === 'https:') {
    if (isIP(host) !== 0 && !isLoopbackHost(host)) {
      throw new Error(
        'MDLEAF_UPDATE_API_URL 不能使用裸 IP：受信任证书通常签发给域名，请填写如 https://license.example.com/updates/latest.json 的正式地址',
      );
    }
    return raw;
  }
  if (parsed.protocol === 'http:' && isLoopbackHost(host)) return raw;
  throw new Error('MDLEAF_UPDATE_API_URL 必须使用 HTTPS（仅本机回环地址允许 http://）');
}

function resolveAppVersion(): string {
  const raw: unknown = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
  const version =
    typeof raw === 'object' && raw !== null ? (raw as { version?: unknown }).version : undefined;
  if (typeof version !== 'string' || version.trim() === '') {
    throw new Error('无法从 apps/editor/package.json 读取版本号');
  }
  return version.trim();
}

/**
 * 更新清单验签公钥：默认读取仓库内的生产公钥文件；
 * 仅 MDLEAF_E2E=1 的测试构建允许通过 MDLEAF_UPDATE_PUBLIC_KEY 注入测试公钥。
 */
function resolveUpdatePublicKey(): string {
  const override = (process.env.MDLEAF_UPDATE_PUBLIC_KEY ?? '').trim();
  if (override !== '') {
    if (process.env.MDLEAF_E2E !== '1') {
      throw new Error('MDLEAF_UPDATE_PUBLIC_KEY 仅允许在 MDLEAF_E2E=1 的测试构建中使用');
    }
    if (!override.includes('-----BEGIN PUBLIC KEY-----')) {
      throw new Error('MDLEAF_UPDATE_PUBLIC_KEY 不是合法的 SPKI 公钥 PEM');
    }
    return override;
  }
  const keyPath = new URL('../desktop/src-tauri/update-public-key.pem', import.meta.url);
  const pem = readFileSync(keyPath, 'utf8').trim();
  if (!pem.includes('-----BEGIN PUBLIC KEY-----')) {
    throw new Error('apps/desktop/src-tauri/update-public-key.pem 不是合法的 SPKI 公钥 PEM');
  }
  return pem;
}

/**
 * 授权验签公钥覆盖：默认不覆盖（沿用 apps/editor/src/license/license-config.ts 内置的生产公钥）；
 * 仅 MDLEAF_E2E=1 的测试构建允许通过 MDLEAF_LICENSE_PUBLIC_KEY 注入测试公钥。
 */
function resolveLicensePublicKeyOverride(): string {
  const override = (process.env.MDLEAF_LICENSE_PUBLIC_KEY ?? '').trim();
  if (override === '') return '';
  if (process.env.MDLEAF_E2E !== '1') {
    throw new Error('MDLEAF_LICENSE_PUBLIC_KEY 仅允许在 MDLEAF_E2E=1 的测试构建中使用');
  }
  if (!override.includes('-----BEGIN PUBLIC KEY-----')) {
    throw new Error('MDLEAF_LICENSE_PUBLIC_KEY 不是合法的 SPKI 公钥 PEM');
  }
  return override;
}

const licenseApiUrl = resolveLicenseApiUrl();

export default defineConfig({
  entry: ['src/main.ts'],
  format: ['esm'],
  dts: false,
  clean: true,
  sourcemap: true,
  treeshake: true,
  // 桌面端每次启动都要解析整个 bundle；压缩比体积本身更重要
  minify: true,
  platform: 'browser',
  target: 'es2022',
  define: {
    __MDLEAF_LICENSE_API_URL__: JSON.stringify(licenseApiUrl),
    __MDLEAF_LICENSE_PUBLIC_KEY__: JSON.stringify(resolveLicensePublicKeyOverride()),
    __MDLEAF_UPDATE_API_URL__: JSON.stringify(resolveUpdateApiUrl(licenseApiUrl)),
    __MDLEAF_UPDATE_PUBLIC_KEY__: JSON.stringify(resolveUpdatePublicKey()),
    __MDLEAF_APP_VERSION__: JSON.stringify(resolveAppVersion()),
  },
  // 浏览器产物：workspace 依赖与 CodeMirror / KaTeX / highlight.js 全部打进单文件
  deps: {
    alwaysBundle: () => true,
  },
});
