import { isIP } from 'node:net';
import { defineConfig } from 'tsdown';

function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/gu, '');
  return host === 'localhost' || host === '127.0.0.1' || host === '::1';
}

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
    __MDLEAF_LICENSE_API_URL__: JSON.stringify(resolveLicenseApiUrl()),
  },
  // 浏览器产物：workspace 依赖与 CodeMirror / KaTeX / highlight.js 全部打进单文件
  deps: {
    alwaysBundle: () => true,
  },
});
