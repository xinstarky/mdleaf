import type { AiWritingAction } from '../ai/ai-writing.js';
import { t } from '../shared/i18n.js';
import type { PaletteCommand } from '../ui/command-palette.js';

export interface PaletteCommandsDeps {
  routeMenu(id: string): boolean;
  openWorkspaceFolder(): void;
  closeWorkspace(): void;
  openHistoryDialog(): void;
  openTranslateDialog(): void;
  openBatchTranslateDialog(): void;
  toggleSpeech(): void;
  togglePauseSpeech(): void;
  runAiWriting(action: AiWritingAction): void;
  openAiChat(): void;
  runPromptTemplateFlow(): void;
  openKnowledgeGraph(): void;
  toggleFocusMode(): void;
  toggleTone(): void;
  startPresentation(): void;
  openTableEditor(): void;
  checkUpdates(): void;
}

export function createPaletteCommands(deps: PaletteCommandsDeps): () => readonly PaletteCommand[] {
  return function paletteCommands(): readonly PaletteCommand[] {
    return [
      {
        label: t('新建标签页'),
        hint: 'Ctrl N',
        keywords: 'new tab',
        run: () => void deps.routeMenu('new'),
      },
      {
        label: t('从模板新建…'),
        hint: '',
        keywords: 'template new document weekly tech reading paper',
        run: () => void deps.routeMenu('new-from-template'),
      },
      {
        label: t('打开文件…'),
        hint: 'Ctrl O',
        keywords: 'open file',
        run: () => void deps.routeMenu('open'),
      },
      {
        label: t('新建工作区…'),
        hint: '',
        keywords: 'new workspace create folder',
        run: () => void deps.routeMenu('new-workspace'),
      },
      {
        label: t('打开文件夹…'),
        hint: '',
        keywords: 'open folder workspace directory',
        run: () => deps.openWorkspaceFolder(),
      },
      {
        label: t('关闭工作区'),
        hint: '',
        keywords: 'close folder workspace',
        run: () => deps.closeWorkspace(),
      },
      {
        label: t('关闭标签页'),
        hint: 'Ctrl W',
        keywords: 'close tab',
        run: () => void deps.routeMenu('close-tab'),
      },
      {
        label: t('保存'),
        hint: 'Ctrl S',
        keywords: 'save',
        run: () => void deps.routeMenu('save'),
      },
      {
        label: t('另存为…'),
        hint: 'Ctrl Shift S',
        keywords: 'save as',
        run: () => void deps.routeMenu('save-as'),
      },
      {
        label: t('历史版本…'),
        hint: '',
        keywords: 'history version snapshot restore',
        run: () => deps.openHistoryDialog(),
      },
      {
        label: t('导出独立 HTML…'),
        hint: 'Ctrl Shift E',
        keywords: 'export html',
        run: () => void deps.routeMenu('export'),
      },
      {
        label: t('导出主题 HTML…'),
        hint: '',
        keywords: 'export theme html template',
        run: () => void deps.routeMenu('export-themed'),
      },
      {
        label: t('导出 Word (DOCX)…'),
        hint: '',
        keywords: 'docx word export',
        run: () => void deps.routeMenu('export-docx'),
      },
      {
        label: t('导出 EPUB…'),
        hint: '',
        keywords: 'epub ebook export',
        run: () => void deps.routeMenu('export-epub'),
      },
      {
        label: t('批量导出工作区…'),
        hint: '',
        keywords: 'batch export folder workspace',
        run: () => void deps.routeMenu('export-folder'),
      },
      {
        label: t('导出静态站点…'),
        hint: '',
        keywords: 'static site publish',
        run: () => void deps.routeMenu('export-site'),
      },
      {
        label: t('局域网分享…'),
        hint: '',
        keywords: 'lan share server',
        run: () => void deps.routeMenu('lan-share'),
      },
      {
        label: t('导出双语对照…'),
        hint: '',
        keywords: 'export bilingual translation',
        run: () => void deps.routeMenu('export-bilingual'),
      },
      {
        label: t('打印预览 / 保存为 PDF…'),
        hint: 'Ctrl P',
        keywords: 'print pdf',
        run: () => void deps.routeMenu('print'),
      },
      {
        label: t('查找…'),
        hint: 'Ctrl F',
        keywords: 'find search',
        run: () => void deps.routeMenu('find'),
      },
      {
        label: t('替换…'),
        hint: 'Ctrl H',
        keywords: 'replace',
        run: () => void deps.routeMenu('replace'),
      },
      {
        label: t('翻译…'),
        hint: '',
        keywords: 'translate translation language',
        run: () => deps.openTranslateDialog(),
      },
      {
        label: t('批量翻译标签页…'),
        hint: '',
        keywords: 'batch translate tabs translation',
        run: () => deps.openBatchTranslateDialog(),
      },
      {
        label: t('CSV 转表格…'),
        hint: '',
        keywords: 'csv table convert',
        run: () => void deps.routeMenu('csv-table'),
      },
      {
        label: t('检查 Markdown…'),
        hint: '',
        keywords: 'lint check markdown diagnostics',
        run: () => void deps.routeMenu('lint'),
      },
      {
        label: t('朗读 / 停止朗读'),
        hint: '',
        keywords: 'speak read aloud tts speech',
        run: () => deps.toggleSpeech(),
      },
      {
        label: t('暂停 / 继续朗读'),
        hint: '',
        keywords: 'pause resume speech tts',
        run: () => deps.togglePauseSpeech(),
      },
      {
        label: t('AI 润色'),
        hint: '',
        keywords: 'ai polish writing',
        run: () => deps.runAiWriting('polish'),
      },
      {
        label: t('AI 改写'),
        hint: '',
        keywords: 'ai rewrite writing',
        run: () => deps.runAiWriting('rewrite'),
      },
      {
        label: t('AI 摘要'),
        hint: '',
        keywords: 'ai summarize summary writing',
        run: () => deps.runAiWriting('summarize'),
      },
      {
        label: t('AI 校对'),
        hint: '',
        keywords: 'ai proofread proofreading writing',
        run: () => deps.runAiWriting('proofread'),
      },
      {
        label: t('AI 续写'),
        hint: '',
        keywords: 'ai continue writing',
        run: () => deps.runAiWriting('continue'),
      },
      {
        label: t('AI 文档问答…'),
        hint: '',
        keywords: 'ai chat qa document',
        run: () => deps.openAiChat(),
      },
      {
        label: t('AI 提示词模板…'),
        hint: '',
        keywords: 'prompt template ai',
        run: () => deps.runPromptTemplateFlow(),
      },
      {
        label: t('知识关系图…'),
        hint: '',
        keywords: 'graph knowledge backlink',
        run: () => deps.openKnowledgeGraph(),
      },
      {
        label: t('编辑模式'),
        hint: 'Ctrl Shift 1',
        keywords: 'view edit',
        run: () => void deps.routeMenu('view-edit'),
      },
      {
        label: t('分栏模式'),
        hint: 'Ctrl Shift 2',
        keywords: 'view split',
        run: () => void deps.routeMenu('view-split'),
      },
      {
        label: t('预览模式'),
        hint: 'Ctrl Shift 3',
        keywords: 'view preview',
        run: () => void deps.routeMenu('view-preview'),
      },
      {
        label: t('切换专注模式'),
        hint: 'Ctrl Shift F',
        keywords: 'focus zen',
        run: () => deps.toggleFocusMode(),
      },
      {
        label: t('切换深浅色'),
        hint: 'Ctrl Shift L',
        keywords: 'theme dark light',
        run: () => deps.toggleTone(),
      },
      {
        label: t('开始演示'),
        hint: 'F5',
        keywords: 'present presentation slides slideshow',
        run: () => deps.startPresentation(),
      },
      {
        label: t('显示 / 隐藏大纲'),
        hint: '',
        keywords: 'outline',
        run: () => void deps.routeMenu('outline'),
      },
      {
        label: t('开关滚动同步'),
        hint: '',
        keywords: 'sync scroll',
        run: () => void deps.routeMenu('sync'),
      },
      {
        label: t('开关 GFM 扩展'),
        hint: '',
        keywords: 'gfm table',
        run: () => void deps.routeMenu('gfm'),
      },
      {
        label: t('开关数学公式'),
        hint: '',
        keywords: 'math katex',
        run: () => void deps.routeMenu('math'),
      },
      {
        label: t('开关 Mermaid 图表'),
        hint: '',
        keywords: 'mermaid diagram',
        run: () => void deps.routeMenu('mermaid'),
      },
      {
        label: t('开关原始 HTML'),
        hint: '',
        keywords: 'html allow',
        run: () => void deps.routeMenu('allow-html'),
      },
      {
        label: t('设置…'),
        hint: 'Ctrl ,',
        keywords: 'settings preferences',
        run: () => void deps.routeMenu('settings'),
      },
      {
        label: t('快捷键…'),
        hint: 'Ctrl /',
        keywords: 'shortcuts keys',
        run: () => void deps.routeMenu('shortcuts'),
      },
      {
        label: t('检查更新…'),
        hint: '',
        keywords: 'update upgrade version latest',
        run: () => deps.checkUpdates(),
      },
      {
        label: t('加粗'),
        hint: 'Ctrl B',
        keywords: 'bold',
        run: () => void deps.routeMenu('bold'),
      },
      {
        label: t('斜体'),
        hint: 'Ctrl I',
        keywords: 'italic',
        run: () => void deps.routeMenu('italic'),
      },
      {
        label: t('行内代码'),
        hint: 'Ctrl E',
        keywords: 'code',
        run: () => void deps.routeMenu('code'),
      },
      {
        label: t('插入链接…'),
        hint: 'Ctrl K',
        keywords: 'link',
        run: () => void deps.routeMenu('link'),
      },
      {
        label: t('标题 1'),
        hint: 'Alt 1',
        keywords: 'heading h1',
        run: () => void deps.routeMenu('h1'),
      },
      {
        label: t('标题 2'),
        hint: 'Alt 2',
        keywords: 'heading h2',
        run: () => void deps.routeMenu('h2'),
      },
      {
        label: t('标题 3'),
        hint: 'Alt 3',
        keywords: 'heading h3',
        run: () => void deps.routeMenu('h3'),
      },
      {
        label: t('编辑表格…'),
        hint: '',
        keywords: 'table cell grid',
        run: () => deps.openTableEditor(),
      },
    ];
  };
}
