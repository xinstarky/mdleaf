export type ExportTemplateId = 'default' | 'paper' | 'dark';

export interface ExportTemplate {
  id: ExportTemplateId;
  label: string;
  css: string;
}

const PAPER_CSS = `:root{color-scheme:light;--bg:#f6f1e7;--fg:#3b3126;--muted:#7a6a56;--line:#e4d7c3;--soft:#efe6d6;--accent:#b45309;--code:#efe8db}
@media (prefers-color-scheme:dark){:root{color-scheme:light;--bg:#f6f1e7;--fg:#3b3126;--muted:#7a6a56;--line:#e4d7c3;--soft:#efe6d6;--accent:#b45309;--code:#efe8db}}
body{background:#f6f1e7;color:#3b3126;font-family:Georgia,"Songti SC","Noto Serif SC",serif}
main{max-width:44rem}
a{color:#b45309}
blockquote{border-left-color:#d8c6ac;background:#efe6d6}
th{background:#efe6d6}`;

const DARK_CSS = `:root{color-scheme:dark;--bg:#0f1115;--fg:#e8e6e1;--muted:#a19c93;--line:#2a2d35;--soft:#1c1f26;--accent:#7aa2ff;--code:#11141a}
@media (prefers-color-scheme:dark){:root{--bg:#0f1115;--fg:#e8e6e1;--muted:#a19c93;--line:#2a2d35;--soft:#1c1f26;--accent:#7aa2ff;--code:#11141a}}
body{background:#0f1115;color:#e8e6e1}
main{max-width:46rem}`;

export const EXPORT_TEMPLATES: readonly ExportTemplate[] = [
  { id: 'default', label: '默认（跟随系统）', css: '' },
  { id: 'paper', label: '暖纸阅读', css: PAPER_CSS },
  { id: 'dark', label: '深色演示', css: DARK_CSS },
] as const;

export function findExportTemplate(id: string): ExportTemplate | undefined {
  return EXPORT_TEMPLATES.find((template) => template.id === id);
}
