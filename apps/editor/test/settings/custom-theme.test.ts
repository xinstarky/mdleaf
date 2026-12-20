// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import {
  applyCustomThemeCss,
  CUSTOM_THEME_MAX_LENGTH,
  CUSTOM_THEME_STYLE_ID,
  sanitizeCustomCss,
} from '../../src/settings/custom-theme.js';

afterEach(() => {
  document.getElementById(CUSTOM_THEME_STYLE_ID)?.remove();
});

describe('sanitizeCustomCss', () => {
  it('移除多种写法的 @import（大小写不敏感）并计入 removed', () => {
    const input = [
      '@import url("https://example.com/a.css");',
      "@IMPORT 'theme.css';",
      '@import url(https://example.com/b.css);',
      'body { color: red; }',
    ].join('\n');
    const result = sanitizeCustomCss(input);
    expect(result.css).not.toContain('@import');
    expect(result.css).not.toContain('IMPORT');
    expect(result.css).toContain('body { color: red; }');
    expect(result.removed).toBe(3);
  });

  it('@import 没有分号时移除到行尾，保留后续规则', () => {
    const result = sanitizeCustomCss('@import "x.css"\n.a { color: red; }');
    expect(result.css).toContain('\n.a { color: red; }');
    expect(result.css).not.toContain('@import');
    expect(result.removed).toBe(1);
  });

  it('移除外部、协议相对、相对路径与 javascript: url()', () => {
    const cases = [
      'background: url("https://example.com/a.png")',
      'background: url(https://example.com/a.png)',
      'background: url( //cdn.example.com/a.png )',
      'background: url(../img/a.png)',
      'background: url(javascript:alert(1))',
      "background: url('data:text/html,<script>')",
    ];
    for (const source of cases) {
      const result = sanitizeCustomCss(source);
      expect(result.css).toBe('background: none');
      expect(result.removed).toBe(1);
    }
  });

  it('保留 data:image 与 #fragment 的 url() 原样', () => {
    const dataUrl = 'background: url("data:image/png;base64,AAAA")';
    expect(sanitizeCustomCss(dataUrl)).toEqual({ css: dataUrl, removed: 0 });

    const upper = 'background: url(DATA:IMAGE/svg+xml;utf8,<svg/>)';
    expect(sanitizeCustomCss(upper)).toEqual({ css: upper, removed: 0 });

    const fragment = "background: url('#gradient')";
    expect(sanitizeCustomCss(fragment)).toEqual({ css: fragment, removed: 0 });

    const spaced = 'background: url(  data:image/gif;base64,AAAA  )';
    expect(sanitizeCustomCss(spaced)).toEqual({ css: spaced, removed: 0 });
  });

  it('移除 expression(...)（含嵌套括号与字符串）', () => {
    const result = sanitizeCustomCss(
      "a { width: expression(alert('x')); height: EXPRESSION((1 + 2) * 3); }",
    );
    expect(result.css).not.toMatch(/expression/iu);
    expect(result.removed).toBe(2);
    expect(result.css).toContain('a {');
    expect(result.css).toContain('height: ;');
  });

  it('移除 behavior: 与 -moz-binding: 声明，不误伤普通选择器', () => {
    const input = [
      'a { behavior: url(evil.htc); color: red; }',
      'b { -moz-binding: url("https://example.com/x.xml#xss"); font-weight: bold; }',
      '.behavior:hover { color: blue; }',
    ].join('\n');
    const result = sanitizeCustomCss(input);
    expect(result.css).not.toContain('behavior: url');
    expect(result.css).not.toContain('-moz-binding');
    expect(result.css).toContain('color: red;');
    expect(result.css).toContain('font-weight: bold;');
    expect(result.css).toContain('.behavior:hover { color: blue; }');
    // 两个危险声明 + 两个外部 url()
    expect(result.removed).toBe(4);
  });

  it('保留正常 CSS：选择器、变量、注释与嵌套括号', () => {
    const css = [
      '/* url(http://example.com) 在注释里不算 */',
      ':root {',
      '  --accent: #e11d48;',
      '  --size: calc((100% - 2rem) / 3);',
      '}',
      '.markdown-body { color: var(--accent); content: "url(http://x)"; }',
    ].join('\n');
    expect(sanitizeCustomCss(css)).toEqual({ css, removed: 0 });
  });

  it('识别 CSS 转义写法绕过（@import、url、expression、behavior）', () => {
    const importResult = sanitizeCustomCss(
      '@\\69mport "https://evil.example/a.css";\n.a { color: red; }',
    );
    expect(importResult.css).not.toContain('mport');
    expect(importResult.css).toContain('.a { color: red; }');
    expect(importResult.removed).toBe(1);

    const urlResult = sanitizeCustomCss('body { background: u\\72l(https://evil.example/p.png); }');
    expect(urlResult.css).toBe('body { background: none; }');
    expect(urlResult.removed).toBe(1);

    const exprResult = sanitizeCustomCss('a { width: ex\\pression(alert(1)); }');
    expect(exprResult.css).not.toContain('alert');
    expect(exprResult.removed).toBe(1);

    const declResult = sanitizeCustomCss('a { \\62ehavior: url(x.htc); color: blue; }');
    expect(declResult.css).not.toContain('.htc');
    expect(declResult.css).toContain('color: blue;');
  });

  it('拦截 image-set / -webkit-image-set 中的外部资源，保留 data:image', () => {
    const external = sanitizeCustomCss(
      'body { background-image: image-set("https://evil.example/p.png" 1x); }',
    );
    expect(external.css).toBe('body { background-image: none; }');
    expect(external.removed).toBe(1);

    const nested = sanitizeCustomCss(
      'body { background: -webkit-image-set(url(https://evil.example/p.png) 1x); }',
    );
    expect(nested.css).toBe('body { background: none; }');
    expect(nested.removed).toBe(1);

    const unsafeInList = sanitizeCustomCss(
      'body { background: image-set("data:image/png;base64,AAAA" 1x, "https://evil.example/p.png" 2x); }',
    );
    expect(unsafeInList.css).toBe('body { background: none; }');

    const safe = 'background-image: image-set("data:image/png;base64,AAAA" 1x)';
    expect(sanitizeCustomCss(safe)).toEqual({ css: safe, removed: 0 });

    const safeNested = 'background-image: image-set(url(data:image/png;base64,AAAA) 1x)';
    expect(sanitizeCustomCss(safeNested)).toEqual({ css: safeNested, removed: 0 });

    // 普通自定义函数名里的 "url" 不应被误判
    const customFn = 'width: myurl(10px)';
    expect(sanitizeCustomCss(customFn)).toEqual({ css: customFn, removed: 0 });
  });

  it('超过 64 KB 的输入会被截断处理', () => {
    const css = `.a { color: red; }\n${'x'.repeat(CUSTOM_THEME_MAX_LENGTH)}`;
    const result = sanitizeCustomCss(css);
    expect(result.css.length).toBeLessThanOrEqual(CUSTOM_THEME_MAX_LENGTH);
  });
});

describe('applyCustomThemeCss', () => {
  it('创建 style#custom-theme-css 并写入清理后的内容', () => {
    const result = applyCustomThemeCss(':root { --accent: #e11d48; }');
    const style = document.getElementById(CUSTOM_THEME_STYLE_ID);
    expect(style).not.toBeNull();
    expect(style?.tagName.toLowerCase()).toBe('style');
    expect(style?.textContent).toBe(':root { --accent: #e11d48; }');
    expect(result.removed).toBe(0);
  });

  it('重复应用更新同一个 style，不重复创建', () => {
    applyCustomThemeCss('.a { color: red; }');
    applyCustomThemeCss('.b { color: blue; }');
    const styles = document.querySelectorAll(`#${CUSTOM_THEME_STYLE_ID}`);
    expect(styles.length).toBe(1);
    expect(styles[0]?.textContent).toBe('.b { color: blue; }');
  });

  it('用 textContent 写入，包含 < 的内容不会被当成 HTML 解析', () => {
    const css = '.x::before { content: "</style><script>alert(1)</script>"; }';
    applyCustomThemeCss(css);
    const style = document.getElementById(CUSTOM_THEME_STYLE_ID);
    expect(style?.textContent).toBe(css);
    expect(document.querySelector('script')).toBeNull();
  });

  it('清理前后为空时移除已有 style 并返回空 css', () => {
    applyCustomThemeCss('.a { color: red; }');
    const result = applyCustomThemeCss('   @import "x.css";  ');
    expect(result.css).toBe('');
    expect(result.removed).toBe(1);
    expect(document.getElementById(CUSTOM_THEME_STYLE_ID)).toBeNull();
  });

  it('清空时如果还没有 style 也不会报错', () => {
    expect(applyCustomThemeCss('')).toEqual({ css: '', removed: 0 });
    expect(document.getElementById(CUSTOM_THEME_STYLE_ID)).toBeNull();
  });
});
