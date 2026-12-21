/**
 * 把 apps/editor 的静态资源收进 dist/，让 Tauri 的 frontendDist 直接指向它。
 * 零依赖：只做必要的复制，不引入打包器之外的构建步骤。
 */
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const app = resolve(here, '../apps/editor');
const dist = join(app, 'dist');

mkdirSync(dist, { recursive: true });
copyFileSync(join(app, 'styles.css'), join(dist, 'styles.css'));

const vendor = join(app, 'vendor');
if (!existsSync(vendor)) throw new Error('缺少 vendor 资源，请先运行 tooling/copy-assets.mjs');
cpSync(vendor, join(dist, 'vendor'), { recursive: true });

// tsdown 已经把 main.js 放在 dist/ 里，index.html 只需去掉多的一层 ./dist
const html = readFileSync(join(app, 'index.html'), 'utf8').replace('./dist/main.js', './main.js');
writeFileSync(join(dist, 'index.html'), html);

console.log('editor assets →', join(dist, 'index.html'));
