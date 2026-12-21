// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { installDomFixture } from '../dom-fixture.js';

installDomFixture();

const { APP_VERSION } = await import('../../src/update/update.js');
const {
  appendReleaseInline,
  createUpdatePanel,
  formatAssetSize,
  formatUpdateTime,
  renderReleaseNotes,
  updateDownloadLabel,
  updateErrorLabel,
} = await import('../../src/update/update-panel.js');
const { t } = await import('../../src/shared/i18n.js');

describe('update-panel helpers', () => {
  it('formatUpdateTime 格式化有效时间并拒绝非法值', () => {
    expect(formatUpdateTime(Number.NaN)).toBe('');
    expect(formatUpdateTime(Number.POSITIVE_INFINITY)).toBe('');
    const ms = new Date(2026, 0, 2, 3, 4).getTime();
    expect(formatUpdateTime(ms)).toBe('2026-01-02 03:04');
  });

  it('formatAssetSize 按 B / KB / MB 分档并过滤非法输入', () => {
    expect(formatAssetSize(-1)).toBe('');
    expect(formatAssetSize(Number.NaN)).toBe('');
    expect(formatAssetSize(0)).toBe('0 B');
    expect(formatAssetSize(1023)).toBe('1023 B');
    expect(formatAssetSize(1024)).toBe('1 KB');
    expect(formatAssetSize(1536)).toBe('2 KB');
    expect(formatAssetSize(1024 * 1024)).toBe('1.0 MB');
    expect(formatAssetSize(1_572_864)).toBe('1.5 MB');
  });

  it('updateErrorLabel 映射已知错误码与 HTTP 状态码', () => {
    expect(updateErrorLabel('timeout')).toBe(t('连接更新服务超时，请检查网络后重试'));
    expect(updateErrorLabel('network')).toBe(t('无法连接更新服务，请检查网络或代理设置'));
    expect(updateErrorLabel('invalid_response')).toBe(t('更新服务返回的数据无效，请稍后重试'));
    expect(updateErrorLabel('http_503')).toContain('503');
    expect(updateErrorLabel('custom_code')).toBe('custom_code');
  });

  it('updateDownloadLabel 在大小未知时只返回标签', () => {
    const asset = {
      name: 'a.exe',
      url: 'https://example.com/a.exe',
      size: 2048,
      sha256: 'a'.repeat(64),
    };
    expect(updateDownloadLabel('下载安装包', asset)).toBe(
      t('{label}（{size}）', {
        label: '下载安装包',
        size: '2 KB',
      }),
    );
    expect(updateDownloadLabel('下载安装包', { ...asset, size: Number.NaN })).toBe('下载安装包');
  });

  it('appendReleaseInline / renderReleaseNotes 渲染标题、列表、粗体、代码与链接', () => {
    const host = document.createElement('div');
    appendReleaseInline(host, '普通 **粗体** `code` [链接](https://example.com) 尾部');
    expect(host.querySelector('strong')?.textContent).toBe('粗体');
    expect(host.querySelector('code')?.textContent).toBe('code');
    expect(host.textContent).toContain('链接 (https://example.com)');

    const notes = document.createElement('div');
    renderReleaseNotes(notes, '### 更新\n\n- **修复**：测试\n\n一段说明');
    expect(notes.querySelector('h5')?.textContent).toBe('更新');
    expect(notes.querySelector('li')?.textContent).toBe('修复：测试');
    expect(notes.querySelector('p')?.textContent).toBe('一段说明');
  });

  it('createUpdatePanel 初始化后同步界面并绑定更新按钮', () => {
    const panel = createUpdatePanel({
      isCheckUpdatesEnabled: () => true,
      anyDirtyTab: () => false,
      captureHistoryForExit: vi.fn(async () => undefined),
      saveSessionForExit: vi.fn(async () => undefined),
      stopSpeech: vi.fn(),
      setAllowUnload: vi.fn(),
    });
    panel.syncUpdateUI();
    const current = document.getElementById('update-current-version');
    expect(current?.textContent).toContain(APP_VERSION);
    expect(document.getElementById('update-banner')?.hidden).toBe(true);
    const checkButton = document.getElementById('update-check');
    expect(checkButton?.textContent).toBe(t('检查更新'));
    expect(() => panel.bindEvents()).not.toThrow();
    expect(() => panel.handleProgress({ downloaded: 1, total: 2 })).not.toThrow();
  });
});
