import { describe, expect, it } from 'vitest';
import {
  BUILTIN_DOC_TEMPLATES,
  extractTemplateVariables,
  listDocTemplates,
  parseCustomDocTemplates,
  renderDocTemplate,
  templateVariableDefaults,
  templateVariableLabel,
} from '../../src/editor/doc-templates.js';

describe('doc-templates 内置模板', () => {
  it('提供 4 个内置模板，带 frontmatter 与变量', () => {
    expect(BUILTIN_DOC_TEMPLATES.map((template) => template.id)).toEqual([
      'weekly',
      'tech',
      'reading',
      'paper',
    ]);
    expect(BUILTIN_DOC_TEMPLATES.map((template) => template.name)).toEqual([
      '周报',
      '技术文档',
      '读书笔记',
      '论文',
    ]);
    for (const template of BUILTIN_DOC_TEMPLATES) {
      expect(template.builtin).toBe(true);
      expect(template.content.startsWith('---\n')).toBe(true);
      expect(template.content).toContain('{{title}}');
      expect(template.content).toContain('{{date}}');
    }
    const weekly = BUILTIN_DOC_TEMPLATES[0];
    expect(weekly?.content).toContain('## 本周完成');
    expect(weekly?.content).toContain('## 下周计划');
  });
});

describe('parseCustomDocTemplates', () => {
  it('解析多个自定义模板，去除标题空白与正文首尾空白', () => {
    const text = [
      '  === 会议记录 ===  ',
      '',
      '# {{title}}',
      '日期：{{date}}',
      '',
      '=== 复盘 ===',
      '## 做得好',
      '- ',
    ].join('\n');
    const templates = parseCustomDocTemplates(text);
    expect(templates).toEqual([
      {
        id: 'custom:会议记录',
        name: '会议记录',
        content: '# {{title}}\n日期：{{date}}',
        builtin: false,
      },
      {
        id: 'custom:复盘',
        name: '复盘',
        content: '## 做得好\n- ',
        builtin: false,
      },
    ]);
  });

  it('跳过空内容模板与空名称分隔行', () => {
    const text = ['=== 空模板 ===', '   ', '=== ===', '=== 有效 ===', '内容'].join('\n');
    expect(parseCustomDocTemplates(text)).toEqual([
      { id: 'custom:有效', name: '有效', content: '内容', builtin: false },
    ]);
  });

  it('同名模板后者覆盖前者并保持首次出现顺序', () => {
    const text = ['=== 甲 ===', '第一次', '=== 乙 ===', '乙内容', '=== 甲 ===', '第二次'].join(
      '\n',
    );
    const templates = parseCustomDocTemplates(text);
    expect(templates.map((template) => template.name)).toEqual(['甲', '乙']);
    expect(templates[0]?.content).toBe('第二次');
  });

  it('正文中的等号不会被误判为模板分隔行', () => {
    const text = ['=== 笔记 ===', 'a === b', 'x = y === z', '=== 结束 ===', '尾部'].join('\n');
    const templates = parseCustomDocTemplates(text);
    expect(templates.map((template) => template.name)).toEqual(['笔记', '结束']);
    expect(templates[0]?.content).toBe('a === b\nx = y === z');
    expect(templates[1]?.content).toBe('尾部');
  });

  it('忽略第一个分隔行之前的内容', () => {
    expect(parseCustomDocTemplates('前言\n=== 模板 ===\n正文')).toEqual([
      { id: 'custom:模板', name: '模板', content: '正文', builtin: false },
    ]);
  });
});

describe('listDocTemplates', () => {
  it('无自定义模板时返回 4 个内置模板副本', () => {
    const templates = listDocTemplates('');
    expect(templates).toHaveLength(4);
    expect(templates.map((template) => template.id)).toEqual([
      'weekly',
      'tech',
      'reading',
      'paper',
    ]);
  });

  it('同名自定义模板覆盖内置模板且位置不变，新模板追加到末尾', () => {
    const templates = listDocTemplates(
      ['=== 周报 ===', '我的周报 {{title}}', '=== 会议记录 ===', '# {{title}}'].join('\n'),
    );
    expect(templates.map((template) => template.name)).toEqual([
      '周报',
      '技术文档',
      '读书笔记',
      '论文',
      '会议记录',
    ]);
    expect(templates[0]).toEqual({
      id: 'custom:周报',
      name: '周报',
      content: '我的周报 {{title}}',
      builtin: false,
    });
    expect(templates[4]?.id).toBe('custom:会议记录');
    expect(templates[1]?.builtin).toBe(true);
  });
});

describe('extractTemplateVariables', () => {
  it('按首次出现顺序去重提取变量', () => {
    const content = '{{title}} {{ date }} {{title}} {{custom_var}} {{date}} {{Custom1}}';
    expect(extractTemplateVariables(content)).toEqual(['title', 'date', 'custom_var', 'Custom1']);
  });

  it('忽略不合法变量名', () => {
    expect(extractTemplateVariables('{{a-b}} {{ }} {{中文}} {{ok}}')).toEqual(['ok']);
  });
});

describe('templateVariableLabel', () => {
  it('内置变量返回中文标签，未知变量返回原名', () => {
    expect(templateVariableLabel('title')).toBe('标题');
    expect(templateVariableLabel('date')).toBe('日期');
    expect(templateVariableLabel('time')).toBe('时间');
    expect(templateVariableLabel('datetime')).toBe('日期时间');
    expect(templateVariableLabel('year')).toBe('年份');
    expect(templateVariableLabel('month')).toBe('月份');
    expect(templateVariableLabel('day')).toBe('日');
    expect(templateVariableLabel('weekday')).toBe('星期');
    expect(templateVariableLabel('attendees')).toBe('attendees');
  });
});

describe('templateVariableDefaults', () => {
  it('按本地时间生成格式化默认值', () => {
    const now = new Date(2026, 0, 5, 9, 7, 3);
    expect(templateVariableDefaults(now)).toEqual({
      title: '',
      date: '2026-01-05',
      time: '09:07',
      datetime: '2026-01-05 09:07',
      year: '2026',
      month: '01',
      day: '05',
      weekday: '星期一',
    });
    expect(templateVariableDefaults(new Date(2026, 0, 4, 23, 59)).weekday).toBe('星期日');
  });
});

describe('renderDocTemplate', () => {
  const now = new Date(2026, 0, 5, 9, 7, 3);

  it('替换内置变量、自定义变量与带空白的占位符', () => {
    const template = {
      id: 'custom:测试',
      name: '测试',
      content: '# {{ title }}\n日期：{{date}} {{time}}\n参会人：{{ attendees }}\n{{unknown}}',
      builtin: false,
    };
    const rendered = renderDocTemplate(template, { title: '周会', attendees: '张三' }, now);
    expect(rendered).toBe('# 周会\n日期：2026-01-05 09:07\n参会人：张三\n{{unknown}}');
  });

  it('值为 undefined 的占位符保持原样，空字符串会被删除', () => {
    const template = {
      id: 'custom:测试',
      name: '测试',
      content: '{{title}}|{{date}}|{{extra}}',
      builtin: false,
    };
    expect(
      renderDocTemplate(template, { title: '', extra: undefined as unknown as string }, now),
    ).toBe('|2026-01-05|{{extra}}');
  });

  it('渲染内置模板', () => {
    const weekly = BUILTIN_DOC_TEMPLATES[0];
    if (weekly === undefined) throw new Error('missing weekly');
    const rendered = renderDocTemplate(weekly, { title: '第 1 周' }, now);
    expect(rendered).toContain('title: "第 1 周"');
    expect(rendered).toContain('date: "2026-01-05"');
    expect(rendered).toContain('> 2026-01-05 周报');
  });
});
