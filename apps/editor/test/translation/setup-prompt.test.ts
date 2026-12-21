// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { translationSetupPrompt } from '../../src/translation/setup-prompt.js';

describe('translationSetupPrompt', () => {
  it('仅缺 API Key 时针对翻译给出专用标题与文案', () => {
    expect(
      translationSetupPrompt({
        baseUrl: 'https://api.example.com/v1',
        apiKey: '',
        model: 'model',
      }),
    ).toEqual({
      title: '需要设置 API Key',
      message: '翻译需要使用 API Key，请先在设置中填写后再试。',
      tab: 'translation',
      focus: 'translateApiKey',
    });
  });

  it('仅缺 API Key 时针对 AI 给出专用文案', () => {
    expect(
      translationSetupPrompt(
        { baseUrl: 'https://api.example.com/v1', apiKey: ' ', model: 'model' },
        'ai',
      ),
    ).toEqual({
      title: '需要设置 API Key',
      message: 'AI 功能需要使用 API Key，请先在设置中填写后再试。',
      tab: 'translation',
      focus: 'translateApiKey',
    });
  });

  it('缺多项时列出缺失字段并聚焦第一个缺失项', () => {
    expect(
      translationSetupPrompt({ baseUrl: 'https://api.example.com/v1', apiKey: '', model: '' }),
    ).toEqual({
      title: '需要配置翻译服务',
      message: '请先在设置中完成翻译服务配置（缺少：模型、API Key）。',
      tab: 'translation',
      focus: 'translateModel',
    });
    expect(translationSetupPrompt({ baseUrl: '', apiKey: '', model: '' }, 'ai')).toEqual({
      title: '需要配置 AI 服务',
      message: '请先在设置中完成翻译 / AI 服务配置（缺少：API 地址、模型）。',
      tab: 'translation',
      focus: 'translateBaseUrl',
    });
  });
});
