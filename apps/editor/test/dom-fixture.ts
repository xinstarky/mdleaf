import indexHtml from '../index.html?raw';

/** 把 index.html 的 body 注入 happy-dom，让 shared/dom.ts 的 byId 能正常初始化。 */
export function installDomFixture(): void {
  const match = /<body[^>]*>([\s\S]*)<\/body>/iu.exec(indexHtml);
  const body = match?.[1] ?? '';
  document.body.innerHTML = body
    .replace(/<script[\s\S]*?<\/script>/giu, '')
    .replace(/<link\b[^>]*>/giu, '');
  document.body.dataset.view = 'split';
}
