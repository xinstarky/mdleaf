/**
 * 把 apps/editor 打成单个 HTML 文件：CSS、JS、KaTeX 字体与 Mermaid 全部内联，
 * 双击就能在浏览器里用，不需要服务器、不需要安装，拷到 U 盘也能跑。
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const app = resolve(here, '../apps/editor');
const dist = join(app, 'dist');

const html = readFileSync(join(dist, 'index.html'), 'utf8');
const css = readFileSync(join(app, 'styles.css'), 'utf8');
const js = readFileSync(join(dist, 'main.js'), 'utf8');
const katexDir = join(app, 'vendor', 'katex');
const katexCssPath = join(katexDir, 'katex.min.css');
const mermaidPath = join(app, 'vendor', 'mermaid.min.js');
if (!existsSync(katexCssPath) || !existsSync(mermaidPath)) {
  console.error('pack-portable: vendor 资源缺失，请先运行 tooling/copy-assets.mjs');
  process.exit(1);
}
const katexCss = readFileSync(katexCssPath, 'utf8');
const mermaid = readFileSync(mermaidPath, 'utf8');

const MIME = {
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
};

/** 把 katex.min.css 里的字体 URL 换成 data URI，单文件离线也能正确排版公式。 */
const inlineFonts = (source) =>
  source.replace(/url\(fonts\/([^)]+)\)/gu, (whole, name) => {
    const file = join(katexDir, 'fonts', name);
    if (!existsSync(file)) return whole;
    const mime = MIME[extname(name)] ?? 'application/octet-stream';
    return `url(data:${mime};base64,${readFileSync(file).toString('base64')})`;
  });

const safeJs = (source) => source.replace(/<\/script/giu, '<\\/script');
const safeCss = (source) => source.replace(/<\/style/giu, '<\\/style');

/**
 * 便携版把 mermaid 与应用代码整段内联，因此可以按**逐脚本哈希**给白名单：
 * 我们自己的两段脚本照常执行，文档里带进来的 `<img onerror=…>` 一类内联事件
 * 处理器属性因为拿不到哈希而被拦下——关键是这里**不能出现 'unsafe-inline'**。
 * 哈希必须按最终写进标签之间的那段字节算，所以先把 body 拼出来再取摘要。
 */
const mermaidBody = `\n${safeJs(mermaid)}\n`;
const appBody = `\n${safeJs(js)}\n`;
const scriptHash = (body) => `sha256-${createHash('sha256').update(body, 'utf8').digest('base64')}`;

/**
 * default-src 'none' 让 object / frame / worker 等未列出的指令全部落到最严一档。
 * style 必须放 'unsafe-inline'：内联 <style> 与文档渲染出的 style 属性都依赖它。
 * connect-src 放行用户配置的翻译 / AI API（https 与本地 HTTP 服务，如 Ollama），
 * 以及授权服务 http://189.105.68.114:8787；
 * 草稿与会话走 IndexedDB，不受 CSP 约束。
 * 翻译请求只在用户明确触发时发出。
 */
const csp = [
  "default-src 'none'",
  `script-src '${scriptHash(mermaidBody)}' '${scriptHash(appBody)}'`,
  "style-src 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "connect-src 'self' data: blob: https: http://localhost:* http://127.0.0.1:* http://189.105.68.114:8787",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

// 大段 JS/CSS 必须用函数式 replacement：字符串替换会把 `$&`、`$'` 之类的
// 序列当成替换模式，导致整篇 HTML 被反复插入。
const portable = html
  .replace(
    '<meta name="color-scheme" content="light dark" />',
    () =>
      '<meta name="color-scheme" content="light dark" />\n' +
      `<meta http-equiv="Content-Security-Policy" content="${csp}" />`,
  )
  .replace(
    '<link rel="stylesheet" href="./vendor/katex/katex.min.css" />',
    () => `<style>\n${safeCss(inlineFonts(katexCss))}\n</style>`,
  )
  .replace(
    '<link rel="stylesheet" href="./styles.css" />',
    () => `<style>\n${safeCss(css)}\n</style>`,
  )
  .replace(
    '<script type="module" src="./main.js"></script>',
    // 这里必须复用上面算过哈希的两个 body，改动任何一处都会让 CSP 失配
    () => `<script>${mermaidBody}</script>\n<script type="module">${appBody}</script>`,
  )
  .replace(
    '<title>Mdleaf — Markdown 编辑器</title>',
    () => '<title>Mdleaf 编辑器（便携版）</title>',
  );

if (portable === html) {
  console.error('pack-portable: index.html 结构变了，内联替换没有命中');
  process.exit(1);
}

/**
 * 自校验：把成品里真实的内联脚本原文重新取出来算哈希，和 CSP 声明比对。
 * 只要有一处对不上，浏览器就会整段拒绝执行，便携版直接白屏——
 * 这种错误必须在这里退出，不能留给用户发现。
 */
const declared = /<meta http-equiv="Content-Security-Policy" content="([^"]*)"/u.exec(portable);
if (declared === null) {
  console.error('pack-portable: CSP 元标签没有注入成功');
  process.exit(1);
}
const inlined = [...portable.matchAll(/<script(?: type="module")?>([\s\S]*?)<\/script>/gu)].map(
  (match, order) => ({
    order,
    at: match.index ?? -1,
    body: match[1] ?? '',
    hash: `sha256-${createHash('sha256')
      .update(match[1] ?? '', 'utf8')
      .digest('base64')}`,
  }),
);
const missing = inlined.filter((segment) => !declared[1].includes(segment.hash));
if (inlined.length === 0 || missing.length > 0) {
  if (inlined.length === 0) {
    console.error('pack-portable: 成品里找不到任何内联脚本，说明内联替换整段没命中');
  }
  // 报错必须指得出是哪一段：只报「N 段失配」时，改的人要在 8 MB 的成品里自己找
  for (const segment of missing) {
    const head = segment.body.slice(0, 90).replace(/\s+/gu, ' ');
    console.error(
      [
        `pack-portable: 第 ${String(segment.order + 1)}/${String(inlined.length)} 段内联脚本不在 CSP 白名单里`,
        `  位置：成品第 ${String(segment.at)} 个字符起，正文 ${String(segment.body.length)} 字节，摘要 ${segment.hash}`,
        `  开头：${head}`,
        '  修法二选一：① 把这段改成外链脚本（<script src="…">，走 script-src 的 self）；' +
          '② 在本文件算完 body 后补上它的哈希。',
        '  不要靠删掉 script-src 来"修好"——那等于把便携版的执行防线撤掉。',
      ].join('\n'),
    );
  }
  process.exit(1);
}

mkdirSync(dist, { recursive: true });
const target = join(dist, 'mdleaf-portable.html');
writeFileSync(target, portable);
console.log(`便携版 → ${target}  (${(portable.length / 1024 / 1024).toFixed(1)} MB)`);
