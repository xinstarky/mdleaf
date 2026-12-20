// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { errorMessage } from '../../src/shared/errors.js';
import { setUiLanguage } from '../../src/shared/i18n.js';

afterEach(() => {
  setUiLanguage('zh');
});

describe('errorMessage', () => {
  it('中文界面原样返回错误文案', () => {
    setUiLanguage('zh');
    expect(errorMessage(new Error('C:\\docs\\a.md: 不是文件'))).toBe('C:\\docs\\a.md: 不是文件');
  });

  it('英文界面翻译桌面壳返回的常见中文错误，并保留路径前缀', () => {
    setUiLanguage('en');
    expect(errorMessage(new Error('C:\\docs\\a.md: 不是文件'))).toBe('C:\\docs\\a.md: Not a file');
    expect(errorMessage(new Error('未找到可用的 Edge 或 Chrome 浏览器，无法生成 PDF'))).toBe(
      'No usable Edge or Chrome browser found; cannot generate PDF',
    );
    expect(errorMessage(new Error('不允许的文件类型: txt'))).toBe('File type not allowed: txt');
    expect(errorMessage(new Error('未授权访问该目录，请先用打开对话框选择它：D:\\secret'))).toBe(
      'This folder is not authorized. Open it with the Open dialog first: D:\\secret',
    );
    expect(errorMessage('无头浏览器生成 PDF 失败: exit 1')).toBe(
      'Headless browser failed to generate PDF: exit 1',
    );
  });

  it('未匹配的文案（含系统错误）保持原样', () => {
    setUiLanguage('en');
    expect(errorMessage(new Error('C:\\docs\\a.md: Access is denied. (os error 5)'))).toBe(
      'C:\\docs\\a.md: Access is denied. (os error 5)',
    );
  });
});
