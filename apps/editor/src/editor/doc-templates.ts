export interface DocTemplate {
  id: string;
  name: string;
  content: string;
  builtin: boolean;
}

const WEEKLY_TEMPLATE = `---
title: "{{title}}"
date: "{{date}}"
tags: [周报]
---

# {{title}}

> {{date}} 周报

## 本周完成
-\x20

## 进行中
-\x20

## 下周计划
-\x20

## 风险与需要支持
-\x20`;

const TECH_TEMPLATE = `---
title: "{{title}}"
date: "{{date}}"
tags: [技术文档]
---

# {{title}}

## 背景与目标

## 方案设计

### 架构与流程

## 实现细节

## 测试与验证

## 风险与后续`;

const READING_TEMPLATE = `---
title: "{{title}}"
date: "{{date}}"
tags: [读书笔记]
---

# {{title}}

## 书籍信息
- 作者：
- 评分：

## 内容概要

## 关键观点与摘录
>\x20

## 个人思考与行动`;

const PAPER_TEMPLATE = `---
title: "{{title}}"
date: "{{date}}"
tags: [论文]
---

# {{title}}

## 摘要

## 关键词

## 1. 引言

## 2. 相关工作

## 3. 方法

## 4. 实验

## 5. 结论

## 参考文献`;

export const BUILTIN_DOC_TEMPLATES: readonly DocTemplate[] = [
  { id: 'weekly', name: '周报', content: WEEKLY_TEMPLATE, builtin: true },
  { id: 'tech', name: '技术文档', content: TECH_TEMPLATE, builtin: true },
  { id: 'reading', name: '读书笔记', content: READING_TEMPLATE, builtin: true },
  { id: 'paper', name: '论文', content: PAPER_TEMPLATE, builtin: true },
];

const TEMPLATE_HEADER = /^\s*===\s*(.+?)\s*===\s*$/u;
const TEMPLATE_VARIABLE = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/gu;

export function parseCustomDocTemplates(text: string): DocTemplate[] {
  const result: DocTemplate[] = [];
  const indexByName = new Map<string, number>();
  let currentName: string | null = null;
  let lines: string[] = [];

  function flush(): void {
    if (currentName === null) return;
    const name = currentName;
    let start = 0;
    let end = lines.length;
    while (start < end && (lines[start] ?? '').trim() === '') start += 1;
    while (end > start && (lines[end - 1] ?? '').trim() === '') end -= 1;
    const content = lines.slice(start, end).join('\n');
    currentName = null;
    lines = [];
    if (content === '') return;
    const existing = indexByName.get(name);
    if (existing !== undefined) {
      result[existing] = { id: `custom:${name}`, name, content, builtin: false };
      return;
    }
    indexByName.set(name, result.length);
    result.push({ id: `custom:${name}`, name, content, builtin: false });
  }

  for (const line of text.split(/\r?\n/u)) {
    const header = TEMPLATE_HEADER.exec(line);
    if (header !== null) {
      const name = (header[1] ?? '').trim();
      if (name === '') continue;
      flush();
      currentName = name;
      lines = [];
      continue;
    }
    if (currentName !== null) lines.push(line);
  }
  flush();
  return result;
}

export function listDocTemplates(customText: string): DocTemplate[] {
  const templates: DocTemplate[] = BUILTIN_DOC_TEMPLATES.map((template) => ({ ...template }));
  for (const custom of parseCustomDocTemplates(customText)) {
    const index = templates.findIndex((template) => template.name === custom.name);
    if (index >= 0) {
      templates[index] = { ...custom };
    } else {
      templates.push(custom);
    }
  }
  return templates;
}

export function extractTemplateVariables(content: string): string[] {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const match of content.matchAll(TEMPLATE_VARIABLE)) {
    const name = match[1];
    if (name === undefined || seen.has(name)) continue;
    seen.add(name);
    names.push(name);
  }
  return names;
}

const VARIABLE_LABELS: Readonly<Record<string, string>> = {
  title: '标题',
  date: '日期',
  time: '时间',
  datetime: '日期时间',
  year: '年份',
  month: '月份',
  day: '日',
  weekday: '星期',
};

export function templateVariableLabel(name: string): string {
  return VARIABLE_LABELS[name] ?? name;
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

const WEEKDAYS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'] as const;

export function templateVariableDefaults(now: Date = new Date()): Record<string, string> {
  const year = String(now.getFullYear());
  const month = pad2(now.getMonth() + 1);
  const day = pad2(now.getDate());
  const hours = pad2(now.getHours());
  const minutes = pad2(now.getMinutes());
  const date = `${year}-${month}-${day}`;
  return {
    title: '',
    date,
    time: `${hours}:${minutes}`,
    datetime: `${date} ${hours}:${minutes}`,
    year,
    month,
    day,
    weekday: WEEKDAYS[now.getDay()] ?? '',
  };
}

export function renderDocTemplate(
  template: DocTemplate,
  values: Record<string, string>,
  now: Date = new Date(),
): string {
  const merged: Record<string, string | undefined> = {
    ...templateVariableDefaults(now),
    ...values,
  };
  return template.content.replace(TEMPLATE_VARIABLE, (_match, rawName: string) => {
    const value = merged[rawName];
    return value === undefined ? `{{${rawName}}}` : value;
  });
}
