import { describe, expect, it, vi } from 'vitest';
import {
  createSpeechController,
  markdownToSpeech,
  splitSpeechChunks,
} from '../../src/editor/speech.js';

describe('markdownToSpeech', () => {
  it('移除 YAML frontmatter（--- 与 ... 闭合）', () => {
    expect(markdownToSpeech('---\ntitle: 标题\ntags: [a]\n---\n# 正文\n内容')).toBe('正文\n内容');
    expect(markdownToSpeech('---\na: 1\n...\n第一段')).toBe('第一段');
    expect(markdownToSpeech('---\n没有闭合的 frontmatter')).toBe('没有闭合的 frontmatter');
  });

  it('移除围栏代码块，支持 ``` 与 ~~~ 及未闭合围栏', () => {
    const md = [
      '前文',
      '```js',
      'const x = 1;',
      '```',
      '中间',
      '~~~',
      'ignored',
      '~~~',
      '后文',
    ].join('\n');
    expect(markdownToSpeech(md)).toBe('前文\n中间\n后文');
    expect(markdownToSpeech('前文\n```\nconst a = 1;\n```\n后文')).toBe('前文\n后文');
    expect(markdownToSpeech('前文\n```\n未闭合代码')).toBe('前文');
  });

  it('行内代码去掉反引号但保留内容', () => {
    expect(markdownToSpeech('使用 `npm test` 运行 `mdleaf`')).toBe('使用 npm test 运行 mdleaf');
  });

  it('图片、链接、引用式链接与 HTML 标签只保留可读文字', () => {
    const md =
      '![架构图](a.png) 和 [文档](https://example.com) 以及 [参考][ref] 还有 <span>强调</span><br>结束';
    expect(markdownToSpeech(md)).toBe('架构图 和 文档 以及 参考 还有 强调结束');
  });

  it('去除标题、引用、列表、任务列表与分隔线标记', () => {
    const md = [
      '# 一级标题',
      '> 引用内容',
      '- 项目一',
      '* 项目二',
      '+ 项目三',
      '1. 第一项',
      '2) 第二项',
      '- [ ] 待办',
      '- [x] 已完成',
      '',
      '---',
      '结尾',
    ].join('\n');
    expect(markdownToSpeech(md)).toBe(
      [
        '一级标题',
        '引用内容',
        '项目一',
        '项目二',
        '项目三',
        '第一项',
        '第二项',
        '待办',
        '已完成',
        '结尾',
      ].join('\n'),
    );
  });

  it('表格去掉分隔行与管道符，保留单元格文字', () => {
    const md = ['| 名称 | 值 |', '| --- | :---: |', '| 甲 | 1 |', '| 乙 | 2 |'].join('\n');
    expect(markdownToSpeech(md)).toBe('名称 值\n甲 1\n乙 2');
  });

  it('去除强调符号，折叠空白与空行', () => {
    expect(markdownToSpeech('**粗体** 与 *斜体* 以及 ~~删除~~ 和 _下划线_')).toBe(
      '粗体 与 斜体 以及 删除 和 下划线',
    );
    expect(markdownToSpeech('  第一行   \n\n\n\t第二行\t内容  ')).toBe('第一行\n第二行 内容');
  });

  it('空文档与只有标记的文档返回空字符串', () => {
    expect(markdownToSpeech('')).toBe('');
    expect(markdownToSpeech('  \n\n  ')).toBe('');
    expect(markdownToSpeech('```\nonly code\n```')).toBe('');
    expect(markdownToSpeech('---\ntitle: x\n---\n')).toBe('');
  });

  it('保留中文标点与正常句子', () => {
    expect(markdownToSpeech('# 标题\n\n这是**第一句**，包含中文标点！（对吗？）')).toBe(
      '标题\n这是第一句，包含中文标点！（对吗？）',
    );
  });
});

describe('splitSpeechChunks', () => {
  it('空输入返回空数组', () => {
    expect(splitSpeechChunks('')).toEqual([]);
    expect(splitSpeechChunks('   \n  ')).toEqual([]);
  });

  it('按中文句子边界切分并合并短句', () => {
    expect(splitSpeechChunks('第一句。第二句！第三句？', 10)).toEqual([
      '第一句。 第二句！',
      '第三句？',
    ]);
    expect(splitSpeechChunks('第一句。第二句！第三句？')).toEqual(['第一句。 第二句！ 第三句？']);
  });

  it('按英文句子边界切分并合并短句', () => {
    expect(splitSpeechChunks('Hello world. How are you? Fine.', 18)).toEqual([
      'Hello world.',
      'How are you? Fine.',
    ]);
  });

  it('按换行切分', () => {
    expect(splitSpeechChunks('第一行\n第二行', 3)).toEqual(['第一行', '第二行']);
    expect(splitSpeechChunks('first line\nsecond line')).toEqual(['first line second line']);
  });

  it('无标点的超长段落硬切且每段不超过 maxChars', () => {
    const long = 'a'.repeat(250);
    const chunks = splitSpeechChunks(long);
    expect(chunks.map((chunk) => chunk.length)).toEqual([220, 30]);
    expect(chunks.join('')).toBe(long);

    expect(splitSpeechChunks('abcdefghijklmnopqrstuvwxyz', 10)).toEqual([
      'abcdefghij',
      'klmnopqrst',
      'uvwxyz',
    ]);
  });

  it('切分后每段都非空且不超过 maxChars', () => {
    const text =
      '这是一个比较长的中文句子，用来测试分段朗读。Another English sentence follows here! 最后一句；还有吗？';
    for (const limit of [12, 20, 40, 220]) {
      const chunks = splitSpeechChunks(text, limit);
      expect(chunks.length).toBeGreaterThan(0);
      for (const chunk of chunks) {
        expect(chunk.length).toBeGreaterThan(0);
        expect(chunk.length).toBeLessThanOrEqual(limit);
        expect(chunk.trim()).toBe(chunk);
      }
    }
  });
});

interface FakeUtterance {
  text: string;
  lang: string;
  rate: number;
  onend: (() => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
}

function setupController() {
  const spoken: FakeUtterance[] = [];
  const created: FakeUtterance[] = [];
  const synth = {
    speak: vi.fn((utterance: FakeUtterance) => {
      spoken.push(utterance);
    }),
    cancel: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
  };
  const createUtterance = vi.fn((text: string): SpeechSynthesisUtterance => {
    const utterance: FakeUtterance = {
      text,
      lang: '',
      rate: 0,
      onend: null,
      onerror: null,
    };
    created.push(utterance);
    return utterance as unknown as SpeechSynthesisUtterance;
  });
  const onStateChange = vi.fn();
  const notify = vi.fn();
  const controller = createSpeechController({
    synth: synth as unknown as SpeechSynthesis,
    createUtterance,
    onStateChange,
    notify,
  });
  return { controller, synth, spoken, created, createUtterance, onStateChange, notify };
}

describe('createSpeechController', () => {
  it('默认环境不支持时 isSupported 为 false，speak 返回 false', () => {
    const controller = createSpeechController({ synth: null });
    expect(controller.isSupported()).toBe(false);
    expect(controller.speak('你好')).toBe(false);

    // node 测试环境里没有 window.speechSynthesis
    expect(createSpeechController().isSupported()).toBe(false);
  });

  it('空文本返回 false 且不调用合成器', () => {
    const { controller, synth, onStateChange } = setupController();
    expect(controller.isSupported()).toBe(true);
    expect(controller.speak('   ')).toBe(false);
    expect(synth.speak).not.toHaveBeenCalled();
    expect(controller.state()).toBe('idle');
    expect(onStateChange).not.toHaveBeenCalled();
  });

  it('按分段顺序播放，语言按内容选择，结束后回到 idle', () => {
    const { controller, spoken, createUtterance, onStateChange } = setupController();
    const long = `${'甲'.repeat(200)}。${'乙'.repeat(30)}。`;
    expect(controller.speak(long)).toBe(true);
    expect(controller.state()).toBe('speaking');
    expect(createUtterance).toHaveBeenCalledTimes(1);
    expect(spoken).toHaveLength(1);

    const first = spoken[0]!;
    expect(first.lang).toBe('zh-CN');
    expect(first.rate).toBe(1);
    expect(first.text.startsWith('甲')).toBe(true);
    expect(first.text.length).toBeLessThanOrEqual(220);

    first.onend?.();
    expect(spoken).toHaveLength(2);
    const second = spoken[1]!;
    expect(second.lang).toBe('zh-CN');
    expect(second.text.startsWith('乙')).toBe(true);
    expect(controller.state()).toBe('speaking');

    second.onend?.();
    expect(controller.state()).toBe('idle');
    expect(onStateChange.mock.calls.map(([state]) => state)).toEqual(['speaking', 'idle']);
  });

  it('英文内容使用 en-US', () => {
    const { controller, spoken } = setupController();
    expect(controller.speak('Hello world.')).toBe(true);
    expect(spoken[0]!.lang).toBe('en-US');
    spoken[0]!.onend?.();
    expect(controller.state()).toBe('idle');
  });

  it('暂停、继续与 togglePause 调用合成器并切换状态', () => {
    const { controller, synth, spoken, onStateChange } = setupController();
    controller.speak('Hello world.');
    expect(controller.state()).toBe('speaking');

    controller.pause();
    expect(synth.pause).toHaveBeenCalledTimes(1);
    expect(controller.state()).toBe('paused');

    controller.pause();
    expect(synth.pause).toHaveBeenCalledTimes(1);

    controller.resume();
    expect(synth.resume).toHaveBeenCalledTimes(1);
    expect(controller.state()).toBe('speaking');

    controller.togglePause();
    expect(controller.state()).toBe('paused');
    controller.togglePause();
    expect(controller.state()).toBe('speaking');

    expect(onStateChange.mock.calls.map(([state]) => state)).toEqual([
      'speaking',
      'paused',
      'speaking',
      'paused',
      'speaking',
    ]);
    // 暂停期间过期回调仍按当前 token 判断
    expect(spoken).toHaveLength(1);
  });

  it('停止后忽略过期的 onend / onerror 回调', () => {
    const { controller, synth, spoken, onStateChange, notify } = setupController();
    controller.speak('Hello world.');
    const first = spoken[0]!;

    controller.stop();
    expect(synth.cancel).toHaveBeenCalledTimes(2);
    expect(controller.state()).toBe('idle');

    first.onend?.();
    first.onerror?.({ error: 'synthesis-failed' });
    expect(spoken).toHaveLength(1);
    expect(notify).not.toHaveBeenCalled();
    expect(controller.state()).toBe('idle');
    expect(onStateChange.mock.calls.map(([state]) => state)).toEqual(['speaking', 'idle']);
  });

  it('重新朗读前会取消旧朗读并忽略旧回调', () => {
    const { controller, synth, spoken, createUtterance } = setupController();
    controller.speak('First document.');
    const old = spoken[0]!;

    controller.speak('Second document.');
    expect(synth.cancel).toHaveBeenCalledTimes(2);
    expect(spoken).toHaveLength(2);
    expect(createUtterance).toHaveBeenCalledTimes(2);

    old.onend?.();
    expect(spoken).toHaveLength(2);
    expect(controller.state()).toBe('speaking');
    spoken[1]!.onend?.();
    expect(controller.state()).toBe('idle');
  });

  it('忽略 interrupted / canceled 错误，其他错误停止并通知', () => {
    const { controller, synth, spoken, onStateChange, notify } = setupController();
    controller.speak('Hello world.');
    const first = spoken[0]!;

    first.onerror?.({ error: 'interrupted' });
    expect(controller.state()).toBe('speaking');
    expect(notify).not.toHaveBeenCalled();

    first.onerror?.({ error: 'canceled' });
    expect(controller.state()).toBe('speaking');
    expect(notify).not.toHaveBeenCalled();

    first.onerror?.({ error: 'synthesis-failed' });
    expect(controller.state()).toBe('idle');
    expect(synth.cancel).toHaveBeenCalledTimes(2);
    expect(notify).toHaveBeenCalledWith('朗读失败', 'error');
    expect(onStateChange.mock.calls.map(([state]) => state)).toEqual(['speaking', 'idle']);

    // 出错后后续过期回调不应再触发通知或状态变化
    first.onerror?.({ error: 'network' });
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('onStateChange 只在状态变化时通知；stop 在任意状态可用', () => {
    const { controller, onStateChange } = setupController();
    controller.stop();
    expect(onStateChange).not.toHaveBeenCalled();

    controller.speak('Hello.');
    controller.stop();
    controller.stop();
    expect(onStateChange.mock.calls.map(([state]) => state)).toEqual(['speaking', 'idle']);

    controller.resume();
    controller.pause();
    controller.togglePause();
    expect(onStateChange).toHaveBeenCalledTimes(2);
  });
});
