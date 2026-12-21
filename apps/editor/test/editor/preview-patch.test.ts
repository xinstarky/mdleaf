// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { patchPreview, replacePreview } from '../../src/editor/preview-patch.js';

function container(): HTMLElement {
  return document.createElement('div');
}

describe('preview patch', () => {
  it('全量替换后按顶层块 id 建立缓存', () => {
    const root = container();
    const nodes = replacePreview(root, '<div id="a">A</div>\n<div id="b">B</div>');
    expect(nodes.map((node) => node.id)).toEqual(['a', 'b']);
    expect(root.children).toHaveLength(2);
  });

  it('内容相同的块复用原 DOM，事件监听与滚动状态不丢', () => {
    const root = container();
    replacePreview(root, '<div id="a">A</div><div id="b">B</div>');
    const a = root.querySelector<HTMLElement>('#a')!;
    const b = root.querySelector<HTMLElement>('#b')!;
    let clicks = 0;
    a.addEventListener('click', () => {
      clicks += 1;
    });

    const result = patchPreview(root, '<div id="a">A</div><div id="b">B</div>');

    expect(result.reused).toBe(2);
    expect(result.changed).toHaveLength(0);
    expect(root.querySelector('#a')).toBe(a);
    expect(root.querySelector('#b')).toBe(b);
    a.click();
    expect(clicks).toBe(1);
  });

  it('只替换发生变化的块', () => {
    const root = container();
    replacePreview(root, '<div id="a">A</div><div id="b">B</div>');
    const b = root.querySelector<HTMLElement>('#b');

    const result = patchPreview(root, '<div id="a">A2</div><div id="b">B</div>');

    expect(result.reused).toBe(1);
    expect(result.changed).toHaveLength(1);
    expect(result.changed[0]?.id).toBe('a');
    expect(root.querySelector('#a')?.textContent).toBe('A2');
    expect(root.querySelector('#b')).toBe(b);
  });

  it('删除不再存在的块', () => {
    const root = container();
    replacePreview(root, '<div id="a">A</div><div id="b">B</div>');
    patchPreview(root, '<div id="a">A</div>');
    expect([...root.children].map((node) => node.id)).toEqual(['a']);
  });

  it('按新顺序摆放块，同时保持 DOM 身份', () => {
    const root = container();
    replacePreview(root, '<div id="a">A</div><div id="b">B</div>');
    const a = root.querySelector('#a');
    const b = root.querySelector('#b');

    patchPreview(root, '<div id="b">B</div><div id="a">A</div>');

    expect([...root.children]).toEqual([b, a]);
  });

  it('没有 id 的顶层块按内容安全替换', () => {
    const root = container();
    replacePreview(root, '<p>one</p>');
    const first = root.querySelector('p');
    const result = patchPreview(root, '<p>one</p>');
    expect(result.changed).toHaveLength(1);
    expect(root.querySelector('p')).not.toBe(first);
  });

  it('装饰后 id 落在块内部的包装层，仍能复用', () => {
    const root = container();
    replacePreview(root, '<pre id="md-block-0"><code>const a = 1;</code></pre>');
    // 模拟 enhanceCodeBlocks 的包装：id 留在内层 pre 上
    const wrapper = document.createElement('div');
    wrapper.className = 'code-block';
    const pre = root.querySelector('pre')!;
    pre.before(wrapper);
    wrapper.append(pre);

    const result = patchPreview(root, '<pre id="md-block-0"><code>const a = 1;</code></pre>');

    expect(result.reused).toBe(1);
    expect(root.querySelector('.code-block')).toBe(wrapper);
  });

  it('忽略块之间的空白文本节点', () => {
    const root = container();
    replacePreview(root, '<div id="a">A</div>\n\n<div id="b">B</div>');
    expect(root.childNodes).toHaveLength(2);
  });

  it('保留关闭原始 HTML 时内核转义出的顶层文本块，并在增量更新时替换', () => {
    const root = container();
    const nodes = replacePreview(
      root,
      '<h1 id="a">T</h1>\n&lt;div&gt;hello div&lt;/div&gt;\n<p id="b">after</p>',
    );
    expect(nodes.map((node) => node.id)).toEqual(['a', 'b']);
    expect(root.childNodes).toHaveLength(3);
    expect(root.textContent).toContain('<div>hello div</div>');

    const heading = root.querySelector('#a');
    const result = patchPreview(
      root,
      '<h1 id="a">T</h1>\n&lt;div&gt;changed&lt;/div&gt;\n<p id="b">after</p>',
    );
    expect(result.reused).toBe(2);
    expect(root.querySelector('#a')).toBe(heading);
    expect(root.textContent).toContain('<div>changed</div>');
    expect(root.textContent).not.toContain('hello div');
    expect(root.childNodes).toHaveLength(3);
  });

  it('阻止远程图片在插入预览 DOM 前产生请求，同时保留本地图片', () => {
    const root = container();
    replacePreview(
      root,
      '<p><img id="remote" src="https://example.com/a.png" srcset="//cdn.example.com/b.png 2x" alt="示例"><img id="local" src="data:image/png;base64,AA=="></p>',
      { blockRemoteContent: true, remoteBlockedLabel: '已阻止远程图片' },
    );
    const remote = root.querySelector<HTMLImageElement>('#remote')!;
    const local = root.querySelector<HTMLImageElement>('#local')!;
    expect(remote.hasAttribute('src')).toBe(false);
    expect(remote.hasAttribute('srcset')).toBe(false);
    expect(remote.dataset.blockedRemoteSrc).toBe('https://example.com/a.png');
    expect(remote.alt).toBe('已阻止远程图片: 示例');
    expect(remote.classList.contains('remote-content-blocked')).toBe(true);
    expect(local.getAttribute('src')).toBe('data:image/png;base64,AA==');
  });

  it('关闭阻止开关时保留远程图片地址', () => {
    const root = container();
    replacePreview(root, '<p><img id="remote" src="https://example.com/a.png"></p>', {
      blockRemoteContent: false,
    });
    expect(root.querySelector('#remote')?.getAttribute('src')).toBe('https://example.com/a.png');
  });
});
