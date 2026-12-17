import { createProcessor } from '@mdleaf/core';
import { wikilink } from '@mdleaf/plugins';
import { describe, expect, it } from 'vitest';

const render = (src: string): string => createProcessor({ plugins: [wikilink()] }).toHtml(src);

describe('wikilink', () => {
  it('渲染基本双链', () => {
    expect(render('见 [[Note]]。\n')).toBe(
      '<p>见 <a class="wiki-link" href="#wiki:Note" data-wiki-target="Note" title="Note">Note</a>。</p>\n',
    );
  });

  it('支持别名、小节与两者组合', () => {
    expect(render('[[Note|显示名]]\n')).toBe(
      '<p><a class="wiki-link" href="#wiki:Note" data-wiki-target="Note" title="Note">显示名</a></p>\n',
    );

    const section = render('[[Note#标题]]\n');
    expect(section).toContain('class="wiki-link"');
    expect(section).toContain(`href="#wiki:${encodeURIComponent('Note#标题')}"`);
    expect(section).toContain('data-wiki-target="Note"');
    expect(section).toContain('data-wiki-section="标题"');
    expect(section).toContain('title="Note"');
    expect(section).toContain('>Note#标题</a>');

    const both = render('[[Note#标题|别名]]\n');
    expect(both).toContain('data-wiki-target="Note"');
    expect(both).toContain('data-wiki-section="标题"');
    expect(both).toContain('>别名</a>');
  });

  it('空白、空目标或包含方括号的写法不识别', () => {
    expect(render('[[ ]]\n')).not.toContain('wiki-link');
    expect(render('[[]]\n')).not.toContain('wiki-link');
    expect(render('[[|别名]]\n')).not.toContain('wiki-link');
    expect(render('[[a[[b]]\n')).not.toContain('wiki-link');
    expect(render('[[a]b]]\n')).not.toContain('wiki-link');
  });

  it('不跨行匹配', () => {
    expect(render('[[Note\n]]\n')).not.toContain('wiki-link');
    expect(render('[[No\nte]]\n')).not.toContain('wiki-link');
  });

  it('文本与属性里的特殊字符会转义', () => {
    const output = render('[[a&"<]]\n');
    expect(output).toContain('data-wiki-target="a&amp;&quot;&lt;"');
    expect(output).toContain('title="a&amp;&quot;&lt;"');
    expect(output).toContain('>a&amp;&quot;&lt;</a>');
    expect(output).toContain(`href="#wiki:${encodeURIComponent('a&"<')}"`);

    const alias = render('[[Note|<b>&"x]]\n');
    expect(alias).toContain('>&lt;b&gt;&amp;&quot;x</a>');
    expect(alias).toContain('data-wiki-target="Note"');
  });

  it('默认消毒开启时 class 与 data-wiki-* 保留', () => {
    const output = render('[[Note#S]]\n');
    expect(output).toContain('class="wiki-link"');
    expect(output).toContain('data-wiki-target="Note"');
    expect(output).toContain('data-wiki-section="S"');
  });
});
