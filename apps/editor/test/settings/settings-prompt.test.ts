import { describe, expect, it, vi } from 'vitest';
import { createSettingsPrompt } from '../../src/settings/settings-prompt.js';

describe('settings-prompt', () => {
  it('确认后延迟执行并打开对应设置页与聚焦项', async () => {
    const ask = vi.fn(async () => true);
    const openSettings = vi.fn();
    const defer = vi.fn((run: () => void) => run());
    const prompt = createSettingsPrompt({
      ask,
      isDialogOpen: () => false,
      openSettings,
      defer,
    });

    prompt({
      title: '需要设置 API Key',
      message: '翻译需要使用 API Key，请先在设置中填写后再试。',
      tab: 'translation',
      focus: 'translateApiKey',
    });
    await Promise.resolve();
    await Promise.resolve();

    expect(ask).toHaveBeenCalledWith(
      '翻译需要使用 API Key，请先在设置中填写后再试。',
      '打开设置',
      '需要设置 API Key',
    );
    expect(defer).toHaveBeenCalledTimes(1);
    expect(openSettings).toHaveBeenCalledWith('translation', 'translateApiKey');
  });

  it('取消时不打开设置', async () => {
    const openSettings = vi.fn();
    const defer = vi.fn((run: () => void) => run());
    const prompt = createSettingsPrompt({
      ask: vi.fn(async () => false),
      isDialogOpen: () => false,
      openSettings,
      defer,
    });
    prompt({ title: '需要配置翻译服务', message: '请先完成翻译服务配置。', tab: 'translation' });
    await Promise.resolve();
    await Promise.resolve();
    expect(defer).not.toHaveBeenCalled();
    expect(openSettings).not.toHaveBeenCalled();
  });

  it('确认框已打开时忽略，避免重复 showModal', () => {
    const ask = vi.fn(async () => true);
    const prompt = createSettingsPrompt({
      ask,
      isDialogOpen: () => true,
      openSettings: vi.fn(),
      defer: vi.fn(),
    });
    prompt({ title: '需要配置翻译服务', message: '请先完成翻译服务配置。', tab: 'translation' });
    expect(ask).not.toHaveBeenCalled();
  });
});
