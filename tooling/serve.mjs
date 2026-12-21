/**
 * 零依赖静态服务器，只为本地跑 apps/editor。
 * 生产打包交给 Tauri / 任意静态托管，这里不需要 HMR。
 */

import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, isAbsolute, join, normalize, relative, resolve } from 'node:path';

const root = resolve(process.argv[2] ?? 'apps/editor');
const port = Number(process.argv[3] ?? process.env.PORT ?? 5173);
/**
 * 桌面端开发态的 CSP。Tauri 只对自己 serve 的 HTML 注入 csp，
 * `devUrl` 指向的外部开发服务器由本文件负责，否则开发态就是"无 CSP + `__TAURI__` 可用"。
 *
 * 这里刻意只写 script-src：不设 default-src，img / style / font / connect 一律保持默认，
 * 避免误伤 Tauri 的 IPC 通道与以后可能加的 HMR。脚本侧收紧就足以挡
 * `<img onerror=…>` 这类内联事件处理器，而那是文档载荷唯一的执行方式。
 *
 * **默认开**（S3 审查 B5）：早先是「带 `--csp` 才有」，而这条防线的安全价值恰恰在于
 * 没人记得加参数时也在。要关掉必须显式说：`--no-csp`，或 `MDLEAF_SERVE_CSP=0`（旧变量兼容保留）。
 * 优先级：`--no-csp` > `MDLEAF_SERVE_CSP=0|false` > 默认开；`--csp` 仍可写，只是变成默认行为的显式声明。
 */
const cspDisabled =
  process.argv.includes('--no-csp') ||
  process.env.MDLEAF_SERVE_CSP === '0' ||
  process.env.MDLEAF_SERVE_CSP === 'false';
const wantCsp = !cspDisabled;
const CSP = "script-src 'self'; base-uri 'none'; form-action 'none'";

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.md': 'text/markdown; charset=utf-8',
};

const securityHeaders = wantCsp ? { 'content-security-policy': CSP } : {};

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(url.pathname);
  } catch {
    res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' }).end('bad request');
    return;
  }
  const target = normalize(join(root, decodedPath === '/' ? 'index.html' : decodedPath));
  // 用 relative 判断包含关系：startsWith 会把同前缀的兄弟目录（如 dist 与 dist-secret）误放行
  const rel = relative(root, target);
  if (
    rel === '..' ||
    rel.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) ||
    isAbsolute(rel)
  ) {
    res.writeHead(403).end('forbidden');
    return;
  }
  readFile(target)
    .then((body) => {
      res.writeHead(200, {
        'content-type': TYPES[extname(target)] ?? 'application/octet-stream',
        'cache-control': 'no-store',
        ...securityHeaders,
      });
      res.end(body);
    })
    .catch(() => {
      res
        .writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
        .end(`not found: ${decodedPath}`);
    });
});

// 只绑回环：这个服务器只为本地跑编辑器，绑所有网卡会把源码暴露给同一局域网
server.listen(port, '127.0.0.1', () => {
  console.log(
    `Mdleaf editor → http://localhost:${port}/  (root: ${root}${wantCsp ? ', CSP on' : ', CSP off'})`,
  );
});
