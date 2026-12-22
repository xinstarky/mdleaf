import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { defineConfig } from 'tsdown';

/**
 * 更新清单地址：由 MDLEAF_UPDATE_API_URL 指定（可留空表示不启用更新检查）；
 * 必须是域名 + HTTPS，不接受裸 IP 或明文 HTTP。
 */
function resolveUpdateApiUrl(): string {
  const raw = (process.env.MDLEAF_UPDATE_API_URL ?? '').trim().replace(/\/+$/u, '');
  if (raw === '') return '';
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`MDLEAF_UPDATE_API_URL 不是合法 URL：${raw}`);
  }
  const host = parsed.hostname.replace(/^\[|\]$/gu, '');
  if (parsed.protocol !== 'https:') {
    throw new Error('MDLEAF_UPDATE_API_URL 必须使用 HTTPS');
  }
  if (isIP(host) !== 0 || !host.includes('.')) {
    throw new Error(
      'MDLEAF_UPDATE_API_URL 必须使用域名，不能是裸 IP：请填写如 https://updates.example.com/updates/latest.json 的正式地址',
    );
  }
  return raw;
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

export default defineConfig({
  entry: ['src/main.ts'],
  format: ['esm'],
  dts: false,
  clean: true,
  // 默认不产出 source map：Tauri 会把 frontendDist 一并打包，调试时可设 MDLEAF_SOURCEMAP=1
  sourcemap: process.env.MDLEAF_SOURCEMAP === '1',
  treeshake: true,
  // 桌面端每次启动都要解析整个 bundle；压缩比体积本身更重要
  minify: true,
  platform: 'browser',
  target: 'es2022',
  define: {
    __MDLEAF_UPDATE_API_URL__: JSON.stringify(resolveUpdateApiUrl()),
    __MDLEAF_UPDATE_PUBLIC_KEY__: JSON.stringify(resolveUpdatePublicKey()),
    __MDLEAF_APP_VERSION__: JSON.stringify(resolveAppVersion()),
  },
  // 浏览器产物：workspace 依赖与 CodeMirror / KaTeX / highlight.js 全部打进单文件
  deps: {
    alwaysBundle: () => true,
  },
});
