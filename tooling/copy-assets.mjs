/**
 * 把浏览器运行时需要的第三方静态资源收进 apps/editor/vendor：
 * - KaTeX 样式与字体（公式排版）
 * - Mermaid 自包含 UMD（图表渲染，运行时按需加载）
 * 资源来自 node_modules，不手工维护副本。
 */
import { copyFileSync, cpSync, existsSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const app = resolve(here, '../apps/editor');
const vendor = join(app, 'vendor');
const require = createRequire(join(app, 'package.json'));

mkdirSync(join(vendor, 'katex'), { recursive: true });

const katexDist = dirname(require.resolve('katex'));
const katexCss = join(katexDist, 'katex.min.css');
const katexFonts = join(katexDist, 'fonts');
if (!existsSync(katexCss) || !existsSync(katexFonts)) {
  throw new Error(`KaTeX 资源缺失：${katexDist}`);
}
copyFileSync(katexCss, join(vendor, 'katex', 'katex.min.css'));
cpSync(katexFonts, join(vendor, 'katex', 'fonts'), { recursive: true });

const mermaid = require.resolve('mermaid/dist/mermaid.min.js');
copyFileSync(mermaid, join(vendor, 'mermaid.min.js'));

console.log('vendor assets →', vendor);
