import { describe, expect, it } from 'vitest';
import { EXPORT_TEMPLATES, findExportTemplate } from '../../src/export/export-templates.js';

describe('export-templates', () => {
  it('列出默认、暖纸与深色三套模板，默认模板无附加样式', () => {
    expect(EXPORT_TEMPLATES.map((template) => template.id)).toEqual(['default', 'paper', 'dark']);
    expect(EXPORT_TEMPLATES.map((template) => template.label)).toEqual([
      '默认（跟随系统）',
      '暖纸阅读',
      '深色演示',
    ]);
    expect(findExportTemplate('default')).toMatchObject({ id: 'default', css: '' });
    expect(findExportTemplate('missing')).toBeUndefined();
  });

  it('暖纸与深色模板覆盖关键 CSS 变量，不含脚本或外链', () => {
    const paper = findExportTemplate('paper');
    const dark = findExportTemplate('dark');
    expect(paper).toBeDefined();
    expect(dark).toBeDefined();
    for (const template of [paper, dark]) {
      const css = template?.css ?? '';
      expect(css).toContain('--bg:');
      expect(css).toContain('--fg:');
      expect(css).toContain('--accent:');
      expect(css).toContain('main{max-width:');
      expect(css).not.toMatch(/<script|javascript:|@import|url\(/iu);
    }
    expect(paper?.css).toContain('--bg:#f6f1e7');
    expect(paper?.css).toContain('prefers-color-scheme:dark');
    expect(dark?.css).toContain('--bg:#0f1115');
    expect(dark?.css).toContain('--fg:#e8e6e1');
  });
});
