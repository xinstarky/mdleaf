// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { blockRemoteContent, blockRemoteContentInHtml } from '../../src/editor/remote-content.js';

function parse(html: string): HTMLElement {
  const root = document.createElement('div');
  root.innerHTML = html;
  blockRemoteContent(root, { label: '已阻止' });
  return root;
}

describe('remote-content', () => {
  it('阻止远程图片并保留替代文字，本地与 data 图片不受影响', () => {
    const root = parse(
      '<img src="https://tracker.example/a.png" alt="图" /><img src="data:image/png;base64,AAAA" alt="本地" /><img src="./local.png" alt="相对" />',
    );
    const images = [...root.querySelectorAll('img')];
    expect(images[0]?.hasAttribute('src')).toBe(false);
    expect(images[0]?.getAttribute('alt')).toBe('已阻止: 图');
    expect(images[0]?.getAttribute('data-blocked-remote-src')).toBe(
      'https://tracker.example/a.png',
    );
    expect(images[1]?.getAttribute('src')).toBe('data:image/png;base64,AAAA');
    expect(images[2]?.getAttribute('src')).toBe('./local.png');
  });

  it('阻止协议相对、带空白混淆的远程地址与 srcset', () => {
    const root = parse(
      '<img src="  //evil.example/x.png" alt="" /><img srcset="local.png 1x, https://evil.example/b.png 2x" src="local.png" alt="a" />',
    );
    const images = [...root.querySelectorAll('img')];
    expect(images[0]?.hasAttribute('src')).toBe(false);
    expect(images[1]?.hasAttribute('srcset')).toBe(false);
    expect(images[1]?.hasAttribute('src')).toBe(false);
  });

  it('覆盖媒体、嵌入、SVG 资源元素与 background 属性', () => {
    const root = parse(`
      <video poster="https://evil.example/p.jpg" src="/ok.mp4"></video>
      <source srcset="https://evil.example/p.png 1x" />
      <picture><source srcset="https://evil.example/2.png" /><img src="local.png" alt="" /></picture>
      <iframe src="https://evil.example/frame"></iframe>
      <iframe srcdoc="<img src=https://evil.example/x>"></iframe>
      <object data="https://evil.example/o"></object>
      <link rel="stylesheet" href="https://evil.example/s.css" />
      <svg><image href="https://evil.example/svg.png"></image><use xlink:href="https://evil.example/use.svg#a"></use></svg>
      <table background="https://evil.example/bg.png"><tr><td background="https://evil.example/td.png">x</td></tr></table>
      <input type="image" src="https://evil.example/i.png" />
    `);
    for (const selector of [
      'video[poster]',
      'source[srcset]',
      'source[src]',
      'iframe[src]',
      'iframe[srcdoc]',
      'object[data]',
      'link[href]',
      'image[href]',
      'use[xlink\\:href]',
      'table[background]',
      'td[background]',
      'input[src]',
    ]) {
      expect(root.querySelector(selector), selector).toBeNull();
    }
    expect(root.querySelector('video')?.getAttribute('src')).toBe('/ok.mp4');
    expect(root.querySelector('picture img')?.getAttribute('src')).toBe('local.png');
  });

  it('清理内联 style 与 <style> 中的外部 url() 和 @import', () => {
    const root = parse(`
      <div style="background:url(https://evil.example/bg.png); color: red">x</div>
      <p style="background-image: url(data:image/png;base64,AAAA)">y</p>
      <style>@import "https://evil.example/a.css"; .x { background: url(//evil.example/b.png); }</style>
    `);
    const div = root.querySelector('div');
    expect(div?.getAttribute('style') ?? '').not.toContain('evil.example');
    expect(div?.getAttribute('style') ?? '').toContain('color: red');
    const p = root.querySelector('p');
    expect(p?.getAttribute('style') ?? '').toContain('data:image/png');
    const style = root.querySelector('style');
    expect(style?.textContent ?? '').not.toContain('evil.example');
  });

  it('blockRemoteContentInHtml 返回清理后的 HTML，且不触动普通链接与锚点', () => {
    const html = blockRemoteContentInHtml(
      '<p><a href="https://example.com">链接</a></p><img src="https://evil.example/x.png" onerror="x">',
    );
    expect(html).toContain('href="https://example.com"');
    expect(html).not.toMatch(/\ssrc="https:\/\/evil\.example\/x\.png"/u);
    expect(html).toContain('data-blocked-remote-src="https://evil.example/x.png"');
  });

  it('识别反斜杠协议相对地址与省略双斜杠的 http(s) 写法', () => {
    const root = parse(
      '<img id="bs" src="\\\\evil.example/a.png" alt=""><img id="scheme" src="http:evil.example/b.png" alt=""><img id="ok" src="/local/c.png" alt="">',
    );
    expect(root.querySelector('#bs')?.hasAttribute('src')).toBe(false);
    expect(root.querySelector('#scheme')?.hasAttribute('src')).toBe(false);
    expect(root.querySelector('#ok')?.getAttribute('src')).toBe('/local/c.png');
  });

  it('实体编码的远程地址在 blockRemoteContentInHtml 中也不会被快速路径跳过', () => {
    const html = blockRemoteContentInHtml(
      '<img src="&#47;&#47;evil.example/a.png" alt=""><img src="ht&#116;ps://evil.example/b.png" alt="">',
    );
    expect(html).not.toMatch(/\ssrc="/u);
    expect(html).toContain('data-blocked-remote-src="//evil.example/a.png"');
    expect(html).toContain('data-blocked-remote-src="https://evil.example/b.png"');
  });

  it('移除会改变地址解析基准的 base 与刷新导航的 meta refresh', () => {
    const root = parse(
      '<base href="https://evil.example/"><meta http-equiv="Refresh" content="0;url=https://evil.example/"><img src="relative.png" alt="">',
    );
    expect(root.querySelector('base')).toBeNull();
    expect(root.querySelector('meta')).toBeNull();
    expect(root.querySelector('img')?.getAttribute('src')).toBe('relative.png');
  });

  it('移除含远程地址的 ping，保留仅含本地相对地址的 ping', () => {
    const root = parse(
      '<a id="remote" href="https://example.com" ping="https://tracker.example/p https://tracker.example/q">外链</a><a id="mixed" href="https://example.com" ping="/local/ping https://tracker.example/r">混合</a><a id="local" href="https://example.com" ping="/local/ping ./p2">本地</a><area id="area" ping="//tracker.example/a" />',
    );
    expect(root.querySelector('#remote')?.hasAttribute('ping')).toBe(false);
    expect(root.querySelector('#mixed')?.hasAttribute('ping')).toBe(false);
    expect(root.querySelector('#local')?.getAttribute('ping')).toBe('/local/ping ./p2');
    expect(root.querySelector('#area')?.hasAttribute('ping')).toBe(false);
  });

  it('移除表单远程 action/formaction，保留本地相对 action', () => {
    const root = parse(
      '<form id="remote" action="https://evil.example/post"></form><form id="local" action="/submit"></form><form id="proto" action="//evil.example/post"></form><button id="btn" formaction="https://evil.example/post">提交</button><input id="inp" formaction="//evil.example/post" /><button id="btn-local" formaction="/local/post">本地</button>',
    );
    expect(root.querySelector('#remote')?.hasAttribute('action')).toBe(false);
    expect(root.querySelector('#proto')?.hasAttribute('action')).toBe(false);
    expect(root.querySelector('#local')?.getAttribute('action')).toBe('/submit');
    expect(root.querySelector('#btn')?.hasAttribute('formaction')).toBe(false);
    expect(root.querySelector('#inp')?.hasAttribute('formaction')).toBe(false);
    expect(root.querySelector('#btn-local')?.getAttribute('formaction')).toBe('/local/post');
  });

  it('移除 link 的远程 imagesrcset，保留本地相对 imagesrcset', () => {
    const root = parse(
      '<link rel="preload" as="image" imagesrcset="https://evil.example/a.png 1x" /><link id="local" rel="preload" as="image" imagesrcset="local.png 1x" />',
    );
    expect(root.querySelector('link[rel="preload"]:not(#local)')?.hasAttribute('imagesrcset')).toBe(
      false,
    );
    expect(root.querySelector('#local')?.getAttribute('imagesrcset')).toBe('local.png 1x');
  });

  it('移除 SVG script 的远程 src/href/xlink:href 引用', () => {
    // happy-dom 的 HTML 解析器会丢弃连续多个 SVG <script>，逐个解析更贴近浏览器单标签行为
    const href = parse('<svg><script href="https://evil.example/x.js"></script></svg>');
    const xlink = parse('<svg><script xlink:href="https://evil.example/y.js"></script></svg>');
    const src = parse('<svg><script src="https://evil.example/z.js"></script></svg>');
    const local = parse('<svg><script href="/local.js"></script></svg>');
    expect(href.querySelector('script')?.hasAttribute('href')).toBe(false);
    expect(xlink.querySelector('script')?.hasAttribute('xlink:href')).toBe(false);
    expect(src.querySelector('script')?.hasAttribute('src')).toBe(false);
    expect(local.querySelector('script')?.getAttribute('href')).toBe('/local.js');
  });

  it('blockRemoteContentInHtml 快速路径对 ping/formaction 与实体编码值同样生效', () => {
    const html = blockRemoteContentInHtml(
      '<a ping="&#104;ttps://tracker.example/p">a</a><form action="&#104;ttps://evil.example/post"></form><button formaction="&#104;ttps://evil.example/post">b</button>',
    );
    expect(html).not.toMatch(/\sping="/u);
    expect(html).not.toMatch(/\saction="/u);
    expect(html).not.toMatch(/\sformaction="/u);
  });
});
