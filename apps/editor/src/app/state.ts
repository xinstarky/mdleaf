import { uiLanguage } from '../shared/i18n.js';
import { isPathSameOrInside, renamePathPrefix, sameFsPath } from '../shared/paths.js';
import { readLocal, removeLocal, writeLocal } from '../shared/storage.js';
import { nameOf } from './bridge.js';

const RECENT_KEY = 'mdleaf.recent';
const RECENT_LIMIT = 8;

export interface RecentFile {
  path: string;
  name: string;
  at: number;
}

function dedupeRecent(entries: readonly RecentFile[]): RecentFile[] {
  const seen: string[] = [];
  const result: RecentFile[] = [];
  for (const entry of entries) {
    if (seen.some((path) => sameFsPath(path, entry.path))) continue;
    seen.push(entry.path);
    result.push(entry);
    if (result.length >= RECENT_LIMIT) break;
  }
  return result;
}

export function loadRecent(): RecentFile[] {
  const raw = readLocal(RECENT_KEY);
  if (raw === null) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid = parsed.filter(
      (entry): entry is RecentFile =>
        entry !== null &&
        typeof entry === 'object' &&
        typeof (entry as RecentFile).path === 'string' &&
        typeof (entry as RecentFile).name === 'string' &&
        typeof (entry as RecentFile).at === 'number',
    );
    return dedupeRecent(valid);
  } catch {
    return [];
  }
}

export function addRecent(file: { path: string; name: string }): RecentFile[] {
  const next = dedupeRecent([
    { path: file.path, name: file.name, at: Date.now() },
    ...loadRecent().filter((entry) => !sameFsPath(entry.path, file.path)),
  ]);
  writeLocal(RECENT_KEY, JSON.stringify(next));
  return next;
}

/** 重命名/移动文件或目录后同步最近记录：改写受影响路径、去重并持久化。 */
export function renameRecent(from: string, to: string): RecentFile[] {
  const renamed = loadRecent().map((entry) => {
    if (!isPathSameOrInside(entry.path, from)) return entry;
    const nextPath = renamePathPrefix(entry.path, from, to);
    return { ...entry, path: nextPath, name: nameOf(nextPath) };
  });
  const next = dedupeRecent(renamed);
  writeLocal(RECENT_KEY, JSON.stringify(next));
  return next;
}

/** 删除文件或目录后清理最近记录：移除等于或位于该路径下的条目并持久化。 */
export function removeRecent(pathOrDir: string): RecentFile[] {
  const next = loadRecent().filter((entry) => !isPathSameOrInside(entry.path, pathOrDir));
  writeLocal(RECENT_KEY, JSON.stringify(next));
  return next;
}

export function clearRecent(): void {
  removeLocal(RECENT_KEY);
}

const SAMPLE = `# Mdleaf 编辑器

左边写 Markdown，右边即时看到渲染结果。内核与 CLI 用的是同一份 \`@mdleaf/core\`。

## 语法演示

- [x] 表格、删除线、任务列表、裸 URL（GFM）
- [x] 数学公式、Mermaid 图表
- [ ] 提示块、目录、脚注

| 功能 | 快捷键 | 说明 |
| --- | --- | --- |
| 加粗 | Ctrl+B | 再次按下取消 |
| 斜体 | Ctrl+I | |
| 链接 | Ctrl+K | 弹出插入对话框 |
| 保存 | Ctrl+S | 桌面端写入原文件 |

:::tip 提示
这段由官方 \`container\` 插件渲染。输入 \`:::note\`、\`:::warning\`、\`:::danger\` 也能得到不同样式。
:::

## 数学

行内公式 $E = mc^2$，块级公式：

$$
\\int_{-\\infty}^{\\infty} e^{-x^2}\\,dx = \\sqrt{\\pi}
$$

## 图表

\`\`\`mermaid
flowchart LR
  A[写作] --> B[解析]
  B --> C[渲染]
  C --> D[导出]
\`\`\`

## 代码

\`\`\`ts
import { createProcessor } from '@mdleaf/core';
import { gfm } from '@mdleaf/core';

const processor = createProcessor({ plugins: [gfm()] });
console.log(processor.toHtml('# hi'));
\`\`\`

> 引用块里的 *强调* 与 \`行内代码\`。
> 脚注也能用[^1]。

[^1]: 这是脚注示例，点击引用可以跳转。

[[toc]]
`;

const SAMPLE_EN = `# Mdleaf editor

Write Markdown on the left and see the rendered result on the right. The editor, the CLI and the desktop app share the same \`@mdleaf/core\` kernel.

## Syntax tour

- [x] Tables, strikethrough, task lists and bare URLs (GFM)
- [x] Math and Mermaid diagrams
- [ ] Callouts, table of contents and footnotes

| Feature | Shortcut | Notes |
| --- | --- | --- |
| Bold | Ctrl+B | Press again to remove |
| Italic | Ctrl+I | |
| Link | Ctrl+K | Opens the insert dialog |
| Save | Ctrl+S | Writes back to the file on desktop |

:::tip Tip
This block is rendered by the official \`container\` plugin. \`:::note\`, \`:::warning\` and \`:::danger\` produce other styles.
:::

## Math

Inline math $E = mc^2$, and a display formula:

$$
\\int_{-\\infty}^{\\infty} e^{-x^2}\\,dx = \\sqrt{\\pi}
$$

## Diagrams

\`\`\`mermaid
flowchart LR
  A[Write] --> B[Parse]
  B --> C[Render]
  C --> D[Export]
\`\`\`

## Code

\`\`\`ts
import { createProcessor } from '@mdleaf/core';
import { gfm } from '@mdleaf/core';

const processor = createProcessor({ plugins: [gfm()] });
console.log(processor.toHtml('# hi'));
\`\`\`

> *Emphasis* and \`inline code\` inside a quote.
> Footnotes work too[^1].

[^1]: This is a footnote; click the reference to jump back.

[[toc]]
`;

/** 新建文档时按当前界面语言选择示例内容。 */
export function sampleDocument(): string {
  return uiLanguage() === 'en' ? SAMPLE_EN : SAMPLE;
}
