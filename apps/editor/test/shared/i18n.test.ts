// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import indexHtml from '../../index.html?raw';
import {
  resolveUiLanguage,
  searchPhrases,
  setUiLanguage,
  t,
  translateStaticDom,
} from '../../src/shared/i18n.js';

afterEach(() => {
  setUiLanguage('zh');
  document.body.replaceChildren();
});

describe('i18n', () => {
  it('中文界面直接使用原文', () => {
    expect(t('保存')).toBe('保存');
    expect(t('行 {line}，列 {column}', { line: 3, column: 7 })).toBe('行 3，列 7');
  });

  it('英文界面翻译文案并填充占位符', () => {
    setUiLanguage('en');
    expect(t('保存')).toBe('Save');
    expect(t('行 {line}，列 {column}', { line: 3, column: 7 })).toBe('Line 3, Column 7');
    expect(t('“{name}”有未保存的修改，关闭后这些修改会丢失。继续吗？', { name: 'a.md' })).toBe(
      '“a.md” has unsaved changes that will be lost. Continue?',
    );
  });

  it('缺少翻译时回退到中文', () => {
    setUiLanguage('en');
    expect(t('这段文案还没有英文')).toBe('这段文案还没有英文');
  });

  it('新增主题名有英文映射', () => {
    setUiLanguage('en');
    expect(t('樱花')).toBe('Sakura');
    expect(t('海盐')).toBe('Sea Salt');
    expect(t('暮紫')).toBe('Dusk');
    expect(t('墨绿')).toBe('Forest');
  });

  it('侧栏调宽与收起文案有英文映射', () => {
    setUiLanguage('en');
    expect(t('调整侧栏宽度')).toBe('Resize sidebar');
    expect(t('拖动调整宽度，双击恢复')).toBe('Drag to resize; double-click to reset');
  });

  it('Frontmatter 表单文案有英文映射', () => {
    setUiLanguage('en');
    expect(t('添加文档信息')).toBe('Add document info');
    expect(t('标签')).toBe('Tags');
    expect(t('日期')).toBe('Date');
    expect(t('未设置')).toBe('Not set');
    expect(t('用逗号分隔')).toBe('Separate with commas');
    expect(t('删除字段')).toBe('Remove field');
    expect(t('添加字段')).toBe('Add field');
    expect(t('字段名')).toBe('Field name');
    expect(t('字段值')).toBe('Field value');
    expect(t('添加')).toBe('Add');
    expect(t('字段名无效：请使用字母、数字、下划线、点或短横线')).toBe(
      'Invalid field name: use letters, digits, underscores, dots or hyphens',
    );
  });

  it('插入链接对话框关闭按钮有英文映射', () => {
    setUiLanguage('en');
    expect(t('关闭插入链接')).toBe('Close insert link');
  });

  it('AI 写作文案与设置分组有英文映射', () => {
    setUiLanguage('en');
    expect(t('AI 写作助手')).toBe('AI Writing Assistant');
    expect(t('AI 润色')).toBe('AI Polish');
    expect(t('翻译与 AI 服务')).toBe('Translation & AI');
    expect(
      t('{action} · {scope} · {count} 字符', { action: 'Polish', scope: 'Selection', count: 3 }),
    ).toBe('Polish · Selection · 3 characters');
    expect(t('原文 · {scope}', { scope: 'Selection' })).toBe('Source · Selection');
  });

  it('配置与许可弹窗提示文案有英文映射', () => {
    setUiLanguage('en');
    expect(t('需要设置 API Key')).toBe('API key required');
    expect(t('需要配置翻译服务')).toBe('Translation setup required');
    expect(t('需要配置 AI 服务')).toBe('AI setup required');
    expect(t('需要激活许可')).toBe('License activation required');
    expect(t('翻译需要使用 API Key，请先在设置中填写后再试。')).toBe(
      'Translation requires an API key. Add it in settings and try again.',
    );
    expect(t('AI 功能需要使用 API Key，请先在设置中填写后再试。')).toBe(
      'AI features require an API key. Add it in settings and try again.',
    );
    expect(
      t('请先在设置中完成翻译服务配置（缺少：{fields}）。', {
        fields: [t('API 地址'), t('模型')].join(t('、')),
      }),
    ).toBe(
      'Complete the translation service setup in settings first (missing: API address, Model).',
    );
    expect(
      t('请先在设置中完成翻译 / AI 服务配置（缺少：{fields}）。', {
        fields: [t('模型'), t('API Key')].join(t('、')),
      }),
    ).toBe(
      'Complete the translation / AI service setup in settings first (missing: Model, API key).',
    );
  });

  it('工作区删除保留未保存标签的提示有英文映射', () => {
    setUiLanguage('en');
    expect(t('文件已被删除，未保存的修改保留在标签页中')).toBe(
      'The file was deleted; unsaved changes are kept in the tab',
    );
  });

  it('AI 文档问答、diff 与提示词模板文案有英文映射', () => {
    setUiLanguage('en');
    expect(t('差异对比')).toBe('Diff comparison');
    expect(t('结果预览')).toBe('Result preview');
    expect(t('清空对话')).toBe('Clear chat');
    expect(t('AI 文档问答')).toBe('AI Document Q&A');
    expect(t('AI 文档问答…')).toBe('AI Document Q&A…');
    expect(t('关闭 AI 文档问答')).toBe('Close AI document Q&A');
    expect(t('当前文档')).toBe('Current document');
    expect(t('向当前文档提问')).toBe('Ask about the current document');
    expect(t('我会仅根据当前文档内容回答，并记住本次对话上下文。')).toBe(
      'I answer only based on the current document and remember the context of this conversation.',
    );
    expect(t('试试这样问')).toBe('Try asking');
    expect(t('总结这篇文档的核心内容')).toBe('Summarize the core content of this document');
    expect(t('列出文档中的关键要点')).toBe('List the key points in the document');
    expect(t('文档里有哪些结论或待办？')).toBe('What conclusions or to-dos are in the document?');
    expect(t('针对当前文档提问…')).toBe('Ask about the current document…');
    expect(t('Enter 发送 · Shift+Enter 换行')).toBe('Enter to send · Shift+Enter for new line');
    expect(t('回到底部')).toBe('Back to bottom');
    expect(t('正在思考…')).toBe('Thinking…');
    expect(t('确认清空当前对话吗？')).toBe('Clear the current conversation?');
    expect(t('调整面板宽度')).toBe('Resize panel');
    expect(t('复制')).toBe('Copy');
    expect(t('已复制')).toBe('Copied');
    expect(t('输入问题')).toBe('Enter a question');
    expect(t('发送')).toBe('Send');
    expect(t('停止')).toBe('Stop');
    expect(t('AI 提示词模板')).toBe('AI prompt template');
    expect(t('AI 提示词模板…')).toBe('AI prompt template…');
    expect(t('关闭 AI 提示词模板')).toBe('Close AI prompt template');
    expect(t('模板')).toBe('Template');
    expect(t('提示词')).toBe('Prompt');
    expect(t('运行')).toBe('Run');
    expect(t('自定义提示词模板')).toBe('Custom prompt templates');
    expect(t('每行一条「名称=提示词」，同名覆盖内置模板')).toBe(
      'One “name=prompt” per line; matching names override built-in templates',
    );
  });

  it('AI 文档问答面板静态文案会翻译，消息区与文档名不被误翻', () => {
    const body = /<body[^>]*>([\s\S]*)<\/body>/iu.exec(indexHtml)?.[1] ?? '';
    document.body.innerHTML = body.replace(/<(link|script)\b[^>]*>/giu, '');
    document
      .getElementById('ai-chat-messages')
      ?.insertAdjacentHTML('beforeend', '<div class="ai-chat-markdown">保存</div>');
    const docName = document.getElementById('ai-chat-doc-name');
    if (docName !== null) docName.textContent = '保存';

    setUiLanguage('en');
    translateStaticDom();

    expect(document.getElementById('ai-chat-panel')?.getAttribute('aria-label')).toBe(
      'AI Document Q&A',
    );
    expect(document.querySelector('#ai-chat-panel h2')?.textContent).toBe('AI Document Q&A');
    expect(document.querySelector('#ai-chat-doc .ai-chat-doc-label')?.textContent).toBe(
      'Current document',
    );
    expect(document.getElementById('ai-chat-empty')?.textContent).toContain(
      'Ask about the current document',
    );
    expect(document.getElementById('ai-chat-empty')?.textContent).toContain(
      'I answer only based on the current document and remember the context of this conversation.',
    );
    expect(document.querySelector('#ai-chat-panel .ai-chat-head-btn')?.textContent).toBe('Clear');
    expect(document.querySelector('#ai-chat-panel .ai-chat-head-btn')?.getAttribute('title')).toBe(
      'Clear chat',
    );
    const suggestions = [...document.querySelectorAll('.ai-chat-suggestion')].map(
      (node) => node.textContent,
    );
    expect(suggestions).toEqual([
      'Summarize the core content of this document',
      'List the key points in the document',
      'What conclusions or to-dos are in the document?',
    ]);
    expect(document.getElementById('ai-chat-input')?.getAttribute('placeholder')).toBe(
      'Ask about the current document…',
    );
    expect(document.getElementById('ai-chat-hint')?.textContent).toBe(
      'Enter to send · Shift+Enter for new line',
    );
    expect(document.getElementById('ai-chat-jump')?.getAttribute('aria-label')).toBe(
      'Back to bottom',
    );
    expect(document.getElementById('ai-chat-resizer')?.getAttribute('aria-label')).toBe(
      'Resize panel',
    );
    expect(document.getElementById('ai-chat-resizer')?.getAttribute('title')).toBe(
      'Drag to resize; double-click to reset',
    );

    // 动态消息与文档名属于用户/运行时内容，不会被翻译
    expect(document.querySelector('#ai-chat-messages .ai-chat-markdown')?.textContent).toBe('保存');
    expect(docName?.textContent).toBe('保存');
  });

  it('文档模板文案有英文映射', () => {
    setUiLanguage('en');
    expect(t('从模板新建…')).toBe('New from template…');
    expect(t('从模板新建')).toBe('New from template');
    expect(t('关闭从模板新建')).toBe('Close new from template');
    expect(t('创建文档')).toBe('Create document');
    expect(t('自定义文档模板')).toBe('Custom document templates');
    expect(t('该模板没有变量，点击「创建文档」直接生成')).toBe(
      'This template has no variables; click “Create document” to generate it directly',
    );
    expect(t('时间')).toBe('Time');
    expect(t('日期时间')).toBe('Date & time');
    expect(t('年份')).toBe('Year');
    expect(t('月份')).toBe('Month');
    expect(t('日')).toBe('Day');
    expect(t('星期')).toBe('Weekday');
    expect(t('已根据模板新建文档')).toBe('Created document from template');
    expect(t('周报')).toBe('Weekly report');
    expect(t('技术文档')).toBe('Technical document');
    expect(t('读书笔记')).toBe('Reading notes');
    expect(t('论文')).toBe('Paper');
    expect(t('=== 会议记录 ===\n# {{title}}\n日期：{{date}}\n参会人：{{attendees}}')).toBe(
      '=== Meeting notes ===\n# {{title}}\nDate: {{date}}\nAttendees: {{attendees}}',
    );
  });

  it('朗读与桌面窗口文案有英文映射', () => {
    setUiLanguage('en');
    expect(t('朗读')).toBe('Read aloud');
    expect(t('朗读控制')).toBe('Read aloud controls');
    expect(t('正在朗读')).toBe('Reading aloud');
    expect(t('朗读已暂停')).toBe('Read aloud paused');
    expect(t('暂停')).toBe('Pause');
    expect(t('停止')).toBe('Stop');
    expect(t('朗读 / 停止朗读')).toBe('Read aloud / Stop reading');
    expect(t('暂停 / 继续朗读')).toBe('Pause / Resume reading');
    expect(t('当前环境不支持语音朗读')).toBe('Speech reading is not supported in this environment');
    expect(t('没有可朗读的内容')).toBe('Nothing to read aloud');
    expect(t('朗读失败')).toBe('Failed to read aloud');
    expect(t('桌面窗口')).toBe('Desktop window');
    expect(t('窗口置顶')).toBe('Always on top');
    expect(t('让 Mdleaf 窗口始终显示在其他窗口之上（仅桌面端生效）')).toBe(
      'Keep the Mdleaf window above all other windows (desktop app only)',
    );
    expect(t('关闭时最小化到托盘')).toBe('Minimize to tray on close');
    expect(t('点击窗口关闭按钮时隐藏到系统托盘；可从托盘图标重新打开或退出')).toBe(
      'Hide to the system tray when the window close button is clicked; reopen from the tray icon or quit from the tray menu',
    );
    expect(t('最小化到托盘失败：{error}', { error: 'boom' })).toBe(
      'Failed to minimize to tray: boom',
    );
  });

  it('新建工作区与菜单重组文案有英文映射', () => {
    setUiLanguage('en');
    expect(t('工具')).toBe('Tools');
    expect(t('导出')).toBe('Export');
    expect(t('新建工作区…')).toBe('New workspace…');
    expect(t('新建工作区')).toBe('New workspace');
    expect(t('工作区名称')).toBe('Workspace name');
    expect(t('我的工作区')).toBe('My workspace');
    expect(t('选择位置并创建')).toBe('Choose location and create');
    expect(t('新建工作区失败：{error}', { error: 'boom' })).toBe(
      'Could not create workspace: boom',
    );
    expect(t('已创建工作区：{name}', { name: 'Notes' })).toBe('Workspace created: Notes');
    expect(t('请输入工作区名称')).toBe('Please enter a workspace name');
  });

  it('解析语言偏好', () => {
    expect(resolveUiLanguage('zh')).toBe('zh');
    expect(resolveUiLanguage('en')).toBe('en');
    expect(['zh', 'en']).toContain(resolveUiLanguage('system'));
  });

  it('查找面板 phrases 随界面语言切换', () => {
    setUiLanguage('zh');
    expect(searchPhrases()).toMatchObject({
      Find: '查找',
      Replace: '替换',
      'replace all': '全部替换',
      close: '关闭',
      'replaced match on line $': '已替换第 $ 行的匹配',
    });

    setUiLanguage('en');
    expect(searchPhrases()).toMatchObject({
      Find: 'Find',
      Replace: 'Replace',
      next: 'Next',
      'match case': 'Match case',
      'replace all': 'Replace all',
      close: 'Close',
      'replaced match on line $': 'Replaced match on line $',
      'replaced $ matches': 'Replaced $ matches',
    });
  });

  it('静态界面随语言切换，可重复切换', () => {
    document.body.innerHTML =
      '<div id="titlebar"><button id="save" title="保存">保存</button></div>';
    const button = document.querySelector<HTMLButtonElement>('#save');

    translateStaticDom();
    expect(button?.textContent).toBe('保存');
    expect(button?.title).toBe('保存');

    setUiLanguage('en');
    translateStaticDom();
    expect(button?.textContent).toBe('Save');
    expect(button?.title).toBe('Save');
    expect(document.documentElement.lang).toBe('en');

    setUiLanguage('zh');
    translateStaticDom();
    expect(button?.textContent).toBe('保存');
    expect(button?.title).toBe('保存');
    expect(document.documentElement.lang).toBe('zh-CN');
  });

  it('不翻译编辑器与预览里的用户内容', () => {
    document.body.innerHTML = '<div id="preview">保存</div>';
    setUiLanguage('en');
    translateStaticDom();
    expect(document.querySelector('#preview')?.textContent).toBe('保存');
  });

  // 这些容器的静态 aria-label 曾经不在扫描集合里，英文界面下读屏仍会念出中文；
  // 同时它们的子树全是用户内容（标签页文件名、大纲标题、预览正文），不能整块扫描。
  it('真实界面的静态属性会被翻译，容器内的用户内容不会', () => {
    const body = /<body[^>]*>([\s\S]*)<\/body>/iu.exec(indexHtml)?.[1] ?? '';
    // 去掉外链与入口脚本：happy-dom 解析到 <script src> 会报无关的加载错误
    document.body.innerHTML = body.replace(/<(link|script)\b[^>]*>/giu, '');
    // 往三个容器里塞进与界面词条同名的用户内容
    document.getElementById('tabbar')?.insertAdjacentHTML('beforeend', '<button>保存</button>');
    document.getElementById('outline')?.insertAdjacentHTML('beforeend', '<a>预览</a>');
    document.querySelector('#preview')?.insertAdjacentHTML('beforeend', '<p>设置</p>');

    setUiLanguage('en');
    translateStaticDom();

    expect(document.getElementById('tabbar')?.getAttribute('aria-label')).toBe('Open documents');
    expect(document.getElementById('outline-panel')?.getAttribute('aria-label')).toBe(
      'Document outline',
    );
    expect(document.querySelector('#frontmatter-card h3')?.textContent).toBe('Document info');
    expect(document.querySelector('.editor-pane')?.getAttribute('aria-label')).toBe(
      'Markdown editor',
    );
    expect(document.querySelector('.preview-pane')?.getAttribute('aria-label')).toBe('Preview');
    expect(document.getElementById('divider')?.getAttribute('aria-label')).toBe(
      'Resize the editor and preview',
    );
    expect(document.getElementById('divider')?.getAttribute('title')).toBe(
      'Drag to resize; double-click to reset',
    );
    expect(document.getElementById('outline-resizer')?.getAttribute('aria-label')).toBe(
      'Resize sidebar',
    );
    expect(document.getElementById('outline-resizer')?.getAttribute('title')).toBe(
      'Drag to resize; double-click to reset',
    );

    // 用户内容保持原样
    expect(document.querySelector('#tabbar button')?.textContent).toBe('保存');
    expect(document.querySelector('#outline a')?.textContent).toBe('预览');
    expect(document.querySelector('#preview p')?.textContent).toBe('设置');
  });

  it('翻译设置的服务商卡片只显示服务商名称并会翻译，不再显示固定模型', () => {
    const body = /<body[^>]*>([\s\S]*)<\/body>/iu.exec(indexHtml)?.[1] ?? '';
    document.body.innerHTML = body.replace(/<(link|script)\b[^>]*>/giu, '');

    setUiLanguage('en');
    translateStaticDom();

    const dialog = document.getElementById('settings-dialog');
    expect(dialog?.textContent).toContain('Domestic services');
    expect(dialog?.textContent).toContain('International services');
    expect(dialog?.textContent).toContain('Local & custom');
    const custom = dialog?.querySelector('[data-translate-preset="custom"]');
    expect(custom?.querySelector('.provider-name')?.textContent).toBe('Custom endpoint');
    const qwen = dialog?.querySelector('[data-translate-preset="qwen"]');
    expect(qwen?.querySelector('.provider-name')?.textContent).toBe('Qwen');
    const glm = dialog?.querySelector('[data-translate-preset="glm"] .provider-name');
    expect(glm?.textContent).toBe('Zhipu GLM');
    const ark = dialog?.querySelector('[data-translate-preset="ark"] .provider-name');
    expect(ark?.textContent).toBe('Volcengine Ark');
    const lmstudio = dialog?.querySelector('[data-translate-preset="lmstudio"] .provider-name');
    expect(lmstudio?.textContent).toBe('LM Studio');
    expect(dialog?.querySelector('.provider-model')).toBeNull();
    expect(document.getElementById('translate-model-toggle')?.getAttribute('aria-label')).toBe(
      'Choose model',
    );
    expect(document.getElementById('translate-fetch-models-button')?.textContent).toBe(
      'Fetch models',
    );
  });

  it('获取模型相关文案有英文映射', () => {
    setUiLanguage('en');
    expect(t('获取模型')).toBe('Fetch models');
    expect(t('获取中…')).toBe('Fetching…');
    expect(t('正在获取模型…')).toBe('Fetching models…');
    expect(t('已获取 {count} 个模型', { count: 3 })).toBe('3 models fetched');
    expect(t('请先填写 API 地址')).toBe('Enter the API address first');
    expect(t('未从服务获取到任何可用模型')).toBe('The service returned no models');
    expect(t('尚未获取模型，可点击「获取模型」或直接输入模型 ID')).toBe(
      'No models loaded yet; click “Fetch models” or type a model ID',
    );
  });

  it('翻译设置底部精简说明文案有英文映射', () => {
    setUiLanguage('en');
    expect(
      t(
        'API 地址填到 /v1 等兼容路径即可（可省略 /chat/completions），选择「自定义接口」可连接任意 OpenAI 兼容端点；本地服务（Ollama、LM Studio）API Key 可留空。',
      ),
    ).toBe(
      'Set the API address to the compatible base path such as /v1 (/chat/completions may be omitted), or choose “Custom endpoint” to connect to any OpenAI-compatible endpoint; the API key may be left empty for local services (Ollama, LM Studio).',
    );
  });

  it('工作区面板静态文案会被翻译，动态文件名不会被翻译', () => {
    const body = /<body[^>]*>([\s\S]*)<\/body>/iu.exec(indexHtml)?.[1] ?? '';
    document.body.innerHTML = body.replace(/<(link|script)\b[^>]*>/giu, '');
    const tree = document.getElementById('workspace-tree');
    tree?.insertAdjacentHTML('beforeend', '<button class="workspace-file">保存</button>');

    setUiLanguage('en');
    translateStaticDom();

    expect(document.getElementById('workspace-title')?.textContent).toBe('Workspace');
    expect(document.getElementById('workspace-refresh')?.textContent).toBe('Refresh');
    expect(document.getElementById('workspace-close')?.textContent).toBe('Close');
    expect(document.getElementById('workspace-refresh')?.getAttribute('title')).toBe('Refresh');
    expect(document.getElementById('workspace-close')?.getAttribute('title')).toBe(
      'Close workspace',
    );
    expect(tree?.getAttribute('aria-label')).toBe('Workspace files');
    // 工作区里的文件名是用户内容，不能被当成界面文案翻译
    expect(tree?.querySelector('button')?.textContent).toBe('保存');
  });

  it('历史版本对话框静态文案会翻译，动态列表与预览不会被误翻', () => {
    const body = /<body[^>]*>([\s\S]*)<\/body>/iu.exec(indexHtml)?.[1] ?? '';
    document.body.innerHTML = body.replace(/<(link|script)\b[^>]*>/giu, '');
    const meta = document.getElementById('history-meta');
    if (meta !== null) meta.textContent = '保存';
    document
      .getElementById('history-list')
      ?.insertAdjacentHTML('beforeend', '<button>保存</button>');
    document
      .getElementById('history-preview')
      ?.insertAdjacentHTML('beforeend', '<p title="保存">保存</p>');

    setUiLanguage('en');
    translateStaticDom();

    expect(document.getElementById('history-dialog')?.getAttribute('aria-label')).toBe('History');
    expect(document.querySelector('#history-dialog h2')?.textContent).toBe('History');
    expect(document.getElementById('history-empty')?.textContent).toBe('No history versions yet');
    expect(t('暂无历史版本。编辑停止约 30 秒、保存文件或打开此面板时会自动记录版本。')).toBe(
      'No history versions yet. Versions are recorded automatically after about 30 seconds without typing, when you save the file, or when you open this panel.',
    );
    expect(document.getElementById('history-close')?.getAttribute('aria-label')).toBe(
      'Close history',
    );
    expect(document.getElementById('history-restore')?.textContent).toBe('Restore this version');
    // 动态内容保持原样
    expect(meta?.textContent).toBe('保存');
    expect(document.querySelector('#history-list button')?.textContent).toBe('保存');
    expect(document.querySelector('#history-preview p')?.textContent).toBe('保存');
    expect(document.querySelector('#history-preview p')?.getAttribute('title')).toBe('保存');
  });

  it('检查对话框静态文案会翻译，动态问题列表不会被误翻', () => {
    const body = /<body[^>]*>([\s\S]*)<\/body>/iu.exec(indexHtml)?.[1] ?? '';
    document.body.innerHTML = body.replace(/<(link|script)\b[^>]*>/giu, '');
    document
      .getElementById('lint-list')
      ?.insertAdjacentHTML('beforeend', '<button>标题缺少文字</button>');
    document.querySelector('#lint-empty')?.removeAttribute('hidden');

    setUiLanguage('en');
    translateStaticDom();

    expect(document.getElementById('lint-dialog')?.getAttribute('aria-label')).toBe(
      'Markdown check',
    );
    expect(document.querySelector('#lint-dialog h2')?.textContent).toBe('Markdown check');
    expect(document.getElementById('lint-close')?.getAttribute('aria-label')).toBe(
      'Close Markdown check',
    );
    expect(document.getElementById('lint-empty')?.textContent).toBe('No issues found');
    expect(document.getElementById('lint-cancel')?.textContent).toBe('Close');
    expect(document.querySelector('#lint-list button')?.textContent).toBe('标题缺少文字');
  });

  it('导出主题对话框文案会翻译', () => {
    const body = /<body[^>]*>([\s\S]*)<\/body>/iu.exec(indexHtml)?.[1] ?? '';
    document.body.innerHTML = body.replace(/<(link|script)\b[^>]*>/giu, '');

    setUiLanguage('en');
    translateStaticDom();

    expect(document.getElementById('export-theme-dialog')?.getAttribute('aria-label')).toBe(
      'Export themed HTML',
    );
    expect(document.querySelector('#export-theme-dialog h2')?.textContent).toBe(
      'Export themed HTML',
    );
    expect(document.getElementById('export-theme-run')?.textContent).toBe('Export');
  });

  it('来回切换语言后静态属性回到中文', () => {
    const body = /<body[^>]*>([\s\S]*)<\/body>/iu.exec(indexHtml)?.[1] ?? '';
    // 去掉外链与入口脚本：happy-dom 解析到 <script src> 会报无关的加载错误
    document.body.innerHTML = body.replace(/<(link|script)\b[^>]*>/giu, '');
    const tabbar = document.getElementById('tabbar');

    setUiLanguage('en');
    translateStaticDom();
    expect(tabbar?.getAttribute('aria-label')).toBe('Open documents');

    setUiLanguage('zh');
    translateStaticDom();
    expect(tabbar?.getAttribute('aria-label')).toBe('打开的文档');
  });

  it('设置分类导航、排版小标题与自动保存提示有英文映射', () => {
    const body = /<body[^>]*>([\s\S]*)<\/body>/iu.exec(indexHtml)?.[1] ?? '';
    document.body.innerHTML = body.replace(/<(link|script)\b[^>]*>/giu, '');

    setUiLanguage('en');
    translateStaticDom();

    const dialog = document.getElementById('settings-dialog');
    const labels = [
      ...(dialog?.querySelectorAll('[data-settings-tab] .settings-tab-label') ?? []),
    ].map((node) => node.textContent);
    expect(labels).toEqual([
      'General',
      'Appearance',
      'Edit',
      'Markdown & preview',
      'Translation & AI',
      'License',
      'Updates',
    ]);
    expect(dialog?.querySelector('.settings-nav')?.getAttribute('aria-label')).toBe(
      'Settings categories',
    );
    const subheads = [...(dialog?.querySelectorAll('h4.setting-subhead') ?? [])].map(
      (node) => node.textContent,
    );
    expect(subheads).toEqual(['Editor typography', 'Reading typography']);
    expect(dialog?.querySelector('.sheet-foot-hint')?.textContent).toBe(
      'Changes are saved automatically',
    );
    expect(t('通用')).toBe('General');
    expect(t('设置分类')).toBe('Settings categories');
    expect(t('翻译与 AI')).toBe('Translation & AI');
    expect(t('编辑器排版')).toBe('Editor typography');
    expect(t('阅读排版')).toBe('Reading typography');
    expect(t('更改会自动保存')).toBe('Changes are saved automatically');
  });

  it('演示模式文案会翻译，幻灯片与页码里的动态内容不会被误翻', () => {
    const body = /<body[^>]*>([\s\S]*)<\/body>/iu.exec(indexHtml)?.[1] ?? '';
    document.body.innerHTML = body.replace(/<(link|script)\b[^>]*>/giu, '');
    const slide = document.getElementById('presentation-slide');
    slide?.insertAdjacentHTML('beforeend', '<p>保存</p>');
    const counter = document.getElementById('presentation-counter');
    if (counter !== null) counter.textContent = '第 1 / 2 页';

    setUiLanguage('en');
    translateStaticDom();

    expect(document.getElementById('presentation')?.getAttribute('aria-label')).toBe(
      'Presentation mode',
    );
    expect(document.getElementById('presentation-prev')?.textContent).toBe('Previous');
    expect(document.getElementById('presentation-next')?.textContent).toBe('Next');
    expect(document.getElementById('presentation-close')?.textContent).toBe('Exit presentation');
    expect(document.querySelector('#shortcuts-dialog')?.textContent).toContain(
      'Start presentation',
    );
    // 动态渲染的幻灯片与页码保持原样
    expect(slide?.querySelector('p')?.textContent).toBe('保存');
    expect(counter?.textContent).toBe('第 1 / 2 页');
  });

  it('许可与激活文案有英文映射，静态许可面板与横幅会翻译', () => {
    const body = /<body[^>]*>([\s\S]*)<\/body>/iu.exec(indexHtml)?.[1] ?? '';
    document.body.innerHTML = body.replace(/<(link|script)\b[^>]*>/giu, '');

    setUiLanguage('en');
    translateStaticDom();

    expect(document.getElementById('license-banner-text')?.textContent).toBe(
      'Trial ended — read-only mode',
    );
    expect(document.getElementById('license-banner-activate')?.textContent).toBe('Activate');
    const panel = document.getElementById('settings-panel-license');
    expect(panel?.querySelector('h3')?.textContent).toBe('License & activation');
    expect(panel?.querySelector('label[for="license-email"]')?.textContent).toBe('License email');
    expect(panel?.querySelector('label[for="license-key"]')?.textContent).toBe('License key');
    expect(document.getElementById('license-activate')?.textContent).toBe('Activate');
    expect(document.getElementById('license-deactivate')?.textContent).toBe('Unbind this device');
    expect(panel?.querySelector('#license-buy-hint')?.textContent).toBe(
      'Purchase channels are coming soon. Contact the developer to obtain a license key.',
    );
    expect(t('许可')).toBe('License');
    expect(t('试用中 · 剩余 {days} 天', { days: 3 })).toBe('Trial · 3 days left');
    expect(t('已激活 · {email}', { email: 'a@b.co' })).toBe('Activated · a@b.co');
    expect(t('试用已结束，请激活后继续使用')).toBe('Trial ended — activate to continue');
    expect(t('授权码或邮箱不正确')).toBe('Incorrect license key or email');
    expect(t('该授权已绑定 {max} 台设备，请先解绑其中一台', { max: 2 })).toBe(
      'This license is already active on 2 devices. Unbind one of them first.',
    );
    expect(t('网络连接失败，请稍后重试')).toBe(
      'Network connection failed. Please try again later.',
    );
    expect(t('授权码格式不正确')).toBe('Invalid license key format');
    expect(t('请输入正确的邮箱')).toBe('Enter a valid email address');
  });

  it('更新面板与更新提示文案有英文映射并随静态界面翻译', () => {
    const body = /<body[^>]*>([\s\S]*)<\/body>/iu.exec(indexHtml)?.[1] ?? '';
    document.body.innerHTML = body.replace(/<(link|script)\b[^>]*>/giu, '');

    setUiLanguage('en');
    translateStaticDom();

    const panel = document.getElementById('settings-panel-update');
    expect(panel?.querySelector('h3')?.textContent).toBe('Software updates');
    expect(document.getElementById('update-banner-download')?.textContent).toBe('Download update');
    expect(document.getElementById('update-banner-ignore')?.textContent).toBe('Skip this version');
    expect(document.getElementById('update-check')?.textContent).toBe('Check for updates');
    expect(document.getElementById('update-install')?.textContent).toBe('Update now');
    const toggle = panel?.querySelector('.switch-row .switch-copy strong');
    expect(toggle?.textContent).toBe('Check for updates automatically');
    expect(panel?.querySelector('#update-notes-wrap .update-notes-title')?.textContent).toBe(
      "What's new",
    );
    expect(t('更新')).toBe('Updates');
    expect(t('发现新版本 v{version}', { version: '1.2.0' })).toBe('New version available: v1.2.0');
    expect(t('已是最新版本')).toBe('You are on the latest version');
    expect(t('检查更新失败')).toBe('Update check failed');
    expect(t('无法连接更新服务，请检查网络或代理设置')).toBe(
      'Could not reach the update service. Check your network or proxy settings',
    );
    expect(t('服务器返回错误（HTTP {status}），请稍后重试', { status: '503' })).toBe(
      'The update service returned an error (HTTP 503). Please try again later',
    );
    expect(t('立即更新')).toBe('Update now');
    expect(
      t('正在下载更新 {downloaded} / {total}（{percent}%）', {
        downloaded: '1.0 MB',
        total: '6.1 MB',
        percent: 16,
      }),
    ).toBe('Downloading update 1.0 MB / 6.1 MB (16%)');
    expect(t('无法更新：{error}', { error: '网络错误' })).toBe('Update failed: 网络错误');
    expect(t('{label}（{size}）', { label: t('下载安装包'), size: '12.0 MB' })).toBe(
      'Download installer (12.0 MB)',
    );
  });

  it('首次启动试用对话框静态文案与动态文案有英文映射', () => {
    const body = /<body[^>]*>([\s\S]*)<\/body>/iu.exec(indexHtml)?.[1] ?? '';
    document.body.innerHTML = body.replace(/<(link|script)\b[^>]*>/giu, '');

    setUiLanguage('en');
    translateStaticDom();

    expect(document.getElementById('trial-dialog')?.getAttribute('aria-label')).toBe(
      'Welcome to Mdleaf',
    );
    expect(document.getElementById('trial-dialog-title')?.textContent).toBe('Welcome to Mdleaf');
    expect(document.getElementById('trial-quit')?.textContent).toBe('Quit');
    expect(document.getElementById('trial-activate')?.textContent).toBe(
      'Activate with a license key',
    );
    expect(document.getElementById('trial-accept')?.textContent).toBe('Agree and start trial');
    expect(
      t(
        '本软件提供 {days} 天免费试用。试用期间可使用全部功能；试用结束后将进入只读模式，需要激活授权码才能继续使用。',
        {
          days: 14,
        },
      ),
    ).toBe(
      'This app offers a 14-day free trial with full access to all features. After the trial ends, the app becomes read-only until you activate a license key.',
    );
    expect(t('试用未开始')).toBe('Trial not started');
    expect(t('同意试用后可开始 {days} 天免费试用，也可以直接输入授权码激活。', { days: 14 })).toBe(
      'Agree to the trial to start your 14-day free trial, or activate with a license key now.',
    );
    expect(t('请先同意试用或激活授权码')).toBe(
      'Agree to the trial or activate a license key first',
    );
    expect(t('已开始 {days} 天免费试用', { days: 14 })).toBe('Started your 14-day free trial');
  });

  it('图片压缩与重命名文案有英文映射', () => {
    setUiLanguage('en');
    expect(t('重命名图片…')).toBe('Rename image…');
    expect(t('重命名图片')).toBe('Rename image');
    expect(t('关闭重命名图片')).toBe('Close rename image');
    expect(t('文件名')).toBe('File name');
    expect(t('请输入文件名')).toBe('Enter a file name');
    expect(t('重命名')).toBe('Rename');
    expect(t('请输入有效的图片文件名（如 note.png）')).toBe(
      'Enter a valid image file name (e.g. note.png)',
    );
    expect(t('同名图片已存在')).toBe('An image with that name already exists');
    expect(t('当前图片无法重命名')).toBe('This image cannot be renamed');
    expect(t('图片已重命名为 {name}', { name: 'a.png' })).toBe('Image renamed to a.png');
    expect(t('图片重命名失败：{error}', { error: 'boom' })).toBe('Failed to rename image: boom');
    expect(t('图片已压缩并保存到文档旁的 assets 目录')).toBe(
      'Image compressed and saved to the assets folder next to the document',
    );
    expect(t('图片已压缩并插入')).toBe('Compressed image inserted');
    expect(t('图片超过 20MB，请压缩或裁剪后再插入')).toBe(
      'Image exceeds 20 MB; compress or crop it before inserting',
    );
    expect(t('图片压缩后仍超过 5MB，请裁剪后再插入')).toBe(
      'Image still exceeds 5 MB after compression; crop it before inserting',
    );
  });

  it('图片重命名对话框静态文案会翻译', () => {
    const body = /<body[^>]*>([\s\S]*)<\/body>/iu.exec(indexHtml)?.[1] ?? '';
    document.body.innerHTML = body.replace(/<(link|script)\b[^>]*>/giu, '');

    setUiLanguage('en');
    translateStaticDom();

    expect(document.getElementById('image-rename-dialog')?.getAttribute('aria-label')).toBe(
      'Rename image',
    );
    expect(document.querySelector('#image-rename-dialog h2')?.textContent).toBe('Rename image');
    expect(document.querySelector('#image-rename-dialog label')?.textContent).toBe('File name');
    expect(document.getElementById('image-rename-confirm')?.textContent).toBe('Rename');
  });

  it('工作区文件管理与外部修改检测文案有英文映射', () => {
    setUiLanguage('en');
    expect(t('新建 Markdown 文件…')).toBe('New Markdown file…');
    expect(t('新建 Markdown 文件')).toBe('New Markdown file');
    expect(t('新建文件夹…')).toBe('New folder…');
    expect(t('新建文件夹')).toBe('New folder');
    expect(t('重命名…')).toBe('Rename…');
    expect(t('删除文件')).toBe('Delete file');
    expect(t('删除文件夹')).toBe('Delete folder');
    expect(t('打开')).toBe('Open');
    expect(t('刷新')).toBe('Refresh');
    expect(t('文件名')).toBe('File name');
    expect(t('文件夹名')).toBe('Folder name');
    expect(t('新名称')).toBe('New name');
    expect(t('创建')).toBe('Create');
    expect(t('确定')).toBe('OK');
    expect(t('确认')).toBe('Confirm');
    expect(t('删除')).toBe('Delete');
    expect(t('请输入内容')).toBe('Enter some text');
    expect(t('文件名无效：请使用 .md / .markdown / .mdx / .txt 结尾')).toBe(
      'Invalid file name: use .md / .markdown / .mdx / .txt',
    );
    expect(t('名称不能为空或仅由点组成')).toBe('Name cannot be empty or consist only of dots');
    expect(t('名称不能包含路径分隔符或以下字符：\\ / : * ? " < > |')).toBe(
      'Name cannot contain path separators or any of: \\ / : * ? " < > |',
    );
    expect(t('名称使用了系统保留名称，请更换')).toBe(
      'This name is reserved by the system; choose another',
    );
    expect(t('操作失败：{error}', { error: 'boom' })).toBe('Operation failed: boom');
    expect(t('确定删除文件「{name}」吗？此操作不可恢复。', { name: 'a.md' })).toBe(
      'Delete file “a.md”? This cannot be undone.',
    );
    expect(
      t('确定删除文件夹「{name}」及其中的所有内容吗？此操作不可恢复。', { name: 'notes' }),
    ).toBe('Delete folder “notes” and everything in it? This cannot be undone.');
    expect(t('检测到文件外部修改，已自动重新载入')).toBe(
      'File changed externally; reloaded automatically',
    );
    expect(t('文件已在外部被修改，当前有未保存的修改')).toBe(
      'File changed externally while you have unsaved changes',
    );
    expect(t('当前文件已在外部被删除或移动')).toBe(
      'The current file was deleted or moved externally',
    );
    expect(t('未命名.md')).toBe('Untitled.md');
  });

  it('工作区高级搜索与批量替换文案有英文映射', () => {
    setUiLanguage('en');
    expect(t('筛选文件名（如 notes/*.md）')).toBe('Filter file names (e.g. notes/*.md)');
    expect(t('按文件名过滤')).toBe('Filter by file name');
    expect(t('正则')).toBe('Regex');
    expect(t('全词')).toBe('Whole word');
    expect(t('替换为…')).toBe('Replace with…');
    expect(t('全部替换')).toBe('Replace all');
    expect(t('替换中…')).toBe('Replacing…');
    expect(t('批量替换')).toBe('Replace in workspace');
    expect(t('（空）')).toBe('(empty)');
    expect(
      t('确定将工作区中匹配「{query}」的内容全部替换为「{replacement}」吗？此操作不可撤销。', {
        query: 'hello',
        replacement: 'world',
      }),
    ).toBe(
      'Replace all occurrences of “hello” in the workspace with “world”? This cannot be undone.',
    );
    expect(t('已替换 {count} 处（{files} 个文件）', { count: 3, files: 2 })).toBe(
      'Replaced 3 occurrences (2 files)',
    );
    expect(t('替换工作区失败：{error}', { error: 'boom' })).toBe('Workspace replace failed: boom');
    expect(t('部分已打开的文件有未保存修改，未自动刷新，请手动检查')).toBe(
      'Some open files have unsaved changes and were not refreshed automatically; please check them manually',
    );

    const body = /<body[^>]*>([\s\S]*)<\/body>/iu.exec(indexHtml)?.[1] ?? '';
    document.body.innerHTML = body.replace(/<(link|script)\b[^>]*>/giu, '');
    translateStaticDom();
    expect(
      document.getElementById('workspace-file-filter-input')?.getAttribute('placeholder'),
    ).toBe('Filter file names (e.g. notes/*.md)');
    expect(document.getElementById('workspace-file-filter-input')?.getAttribute('aria-label')).toBe(
      'Filter by file name',
    );
    expect(
      document.getElementById('workspace-regex-toggle')?.parentElement?.textContent?.trim(),
    ).toBe('Regex');
    expect(
      document.getElementById('workspace-whole-word-toggle')?.parentElement?.textContent?.trim(),
    ).toBe('Whole word');
    expect(document.getElementById('workspace-replace-input')?.getAttribute('placeholder')).toBe(
      'Replace with…',
    );
    expect(document.getElementById('workspace-replace-input')?.getAttribute('aria-label')).toBe(
      'Replace with',
    );
    expect(document.getElementById('workspace-replace-all')?.textContent).toBe('Replace all');
  });

  it('输入对话框静态文案会翻译', () => {
    const body = /<body[^>]*>([\s\S]*)<\/body>/iu.exec(indexHtml)?.[1] ?? '';
    document.body.innerHTML = body.replace(/<(link|script)\b[^>]*>/giu, '');

    setUiLanguage('en');
    translateStaticDom();

    expect(document.getElementById('prompt-dialog')?.getAttribute('aria-label')).toBe('Input');
    expect(document.getElementById('prompt-close')?.getAttribute('aria-label')).toBe('Close');
    expect(document.getElementById('prompt-cancel')?.textContent).toBe('Cancel');
    expect(document.getElementById('prompt-confirm')?.textContent).toBe('OK');
  });

  it('导出增强与批量导出文案有英文映射', () => {
    setUiLanguage('en');
    expect(t('包含目录')).toBe('Include table of contents');
    expect(t('页眉')).toBe('Header');
    expect(t('页脚')).toBe('Footer');
    expect(t('纸张')).toBe('Paper');
    expect(t('A4 纵向')).toBe('A4 portrait');
    expect(t('A4 横向')).toBe('A4 landscape');
    expect(t('Letter 纵向')).toBe('Letter portrait');
    expect(t('A5 纵向')).toBe('A5 portrait');
    expect(t('导出 Word (DOCX)…')).toBe('Export Word (DOCX)…');
    expect(t('导出 EPUB…')).toBe('Export EPUB…');
    expect(t('批量导出工作区…')).toBe('Batch export workspace…');
    expect(t('批量导出工作区')).toBe('Batch export workspace');
    expect(t('导出格式')).toBe('Export format');
    expect(t('仅 HTML')).toBe('HTML only');
    expect(t('仅 PDF')).toBe('PDF only');
    expect(t('HTML + PDF')).toBe('HTML + PDF');
    expect(t('选择输出文件夹并导出')).toBe('Choose output folder and export');
    expect(t('批量导出仅在桌面端可用')).toBe('Batch export is only available in the desktop app');
    expect(t('请先打开工作区文件夹')).toBe('Open a workspace folder first');
    expect(t('输出文件夹不能与工作区相同')).toBe(
      'The output folder cannot be the same as the workspace',
    );
    expect(t('已导出 {html} 个 HTML、{pdf} 个 PDF', { html: 2, pdf: 1 })).toBe(
      'Exported 2 HTML and 1 PDF files',
    );
    expect(t('{count} 个文件导出失败', { count: 3 })).toBe('3 files failed to export');
    expect(t('批量导出失败：{error}', { error: 'boom' })).toBe('Batch export failed: boom');
    expect(t('已导出 Word 文档')).toBe('Exported Word document');
    expect(t('已导出 EPUB')).toBe('Exported EPUB');

    const body = /<body[^>]*>([\s\S]*)<\/body>/iu.exec(indexHtml)?.[1] ?? '';
    document.body.innerHTML = body.replace(/<(link|script)\b[^>]*>/giu, '');
    translateStaticDom();
    expect(document.getElementById('export-theme-dialog')?.textContent).toContain(
      'Include table of contents',
    );
    expect(document.getElementById('export-theme-dialog')?.textContent).toContain('Header');
    expect(document.getElementById('export-theme-dialog')?.textContent).toContain('Paper');
    expect(document.getElementById('batch-export-dialog')?.getAttribute('aria-label')).toBe(
      'Batch export workspace',
    );
    expect(document.querySelector('#batch-export-dialog h2')?.textContent).toBe(
      'Batch export workspace',
    );
    expect(document.querySelector('#batch-export-dialog label')?.textContent).toBe('Export format');
    expect(document.getElementById('batch-export-run')?.textContent).toBe(
      'Choose output folder and export',
    );
    expect(document.querySelector('#batch-export-dialog .export-theme-hint')?.textContent).toBe(
      'Export all Markdown files in the current workspace to the selected folder (preserving relative folder structure). PDFs are generated by local Edge / Chrome in headless mode.',
    );
  });

  it('知识管理文案有英文映射', () => {
    setUiLanguage('en');
    expect(t('知识')).toBe('Knowledge');
    expect(t('当前标签')).toBe('Current tags');
    expect(t('无标签')).toBe('No tags');
    expect(t('工作区标签')).toBe('Workspace tags');
    expect(t('反向链接')).toBe('Backlinks');
    expect(t('暂无标签与反向链接')).toBe('No tags or backlinks');
    expect(t('关系图…')).toBe('Graph…');
    expect(t('知识关系图')).toBe('Knowledge graph');
    expect(t('知识关系图…')).toBe('Knowledge graph…');
    expect(t('关闭知识关系图')).toBe('Close knowledge graph');
    expect(t('导出 SVG')).toBe('Export SVG');
    expect(t('展示当前工作区文档之间的双链关系；点击节点可打开对应笔记。')).toBe(
      'Shows wiki-link relationships between workspace documents; click a node to open the note.',
    );
    expect(t('工作区暂无文档')).toBe('No documents in the workspace');
    expect(t('双链跳转需要先打开工作区文件夹')).toBe(
      'Open a workspace folder to follow wiki links',
    );
    expect(t('未找到笔记：{target}', { target: 'Note' })).toBe('Note not found: Note');
    expect(t('打开双链目标')).toBe('Open wiki link target');
  });

  it('知识卡片与关系图对话框静态文案会翻译', () => {
    const body = /<body[^>]*>([\s\S]*)<\/body>/iu.exec(indexHtml)?.[1] ?? '';
    document.body.innerHTML = body.replace(/<(link|script)\b[^>]*>/giu, '');
    setUiLanguage('en');
    translateStaticDom();
    expect(document.querySelector('#knowledge-card h3')?.textContent).toBe('Knowledge');
    expect(document.getElementById('knowledge-graph-dialog')?.getAttribute('aria-label')).toBe(
      'Knowledge graph',
    );
    expect(document.querySelector('#knowledge-graph-dialog h2')?.textContent).toBe(
      'Knowledge graph',
    );
    expect(document.getElementById('knowledge-graph-close')?.getAttribute('aria-label')).toBe(
      'Close knowledge graph',
    );
    expect(document.getElementById('knowledge-graph-export')?.textContent).toBe('Export SVG');
    expect(document.querySelector('#knowledge-graph-dialog .export-theme-hint')?.textContent).toBe(
      'Shows wiki-link relationships between workspace documents; click a node to open the note.',
    );
  });

  it('静态站点与局域网分享文案有英文映射', () => {
    setUiLanguage('en');
    expect(t('导出静态站点…')).toBe('Export static site…');
    expect(t('导出静态站点')).toBe('Export static site');
    expect(t('关闭导出静态站点')).toBe('Close export static site');
    expect(t('站点标题')).toBe('Site title');
    expect(t('生成首页 index.html')).toBe('Generate home page index.html');
    expect(t('我的文档站点')).toBe('My document site');
    expect(t('静态站点导出仅在桌面端可用')).toBe(
      'Static site export is only available in the desktop app',
    );
    expect(t('输出文件夹不能与工作区相同或位于工作区内')).toBe(
      'The output folder cannot be the same as or inside the workspace',
    );
    expect(t('已生成静态站点：{pages} 个页面', { pages: 5 })).toBe(
      'Static site generated: 5 pages',
    );
    expect(t('{count} 个页面生成失败', { count: 2 })).toBe('2 pages failed to generate');
    expect(t('导出静态站点失败：{error}', { error: 'boom' })).toBe(
      'Could not export static site: boom',
    );
    expect(t('局域网分享…')).toBe('LAN share…');
    expect(t('局域网分享')).toBe('LAN share');
    expect(t('关闭局域网分享')).toBe('Close LAN share');
    expect(t('正在生成站点…')).toBe('Generating site…');
    expect(t('分享中')).toBe('Sharing');
    expect(t('局域网地址')).toBe('LAN address');
    expect(t('本机预览')).toBe('Local preview');
    expect(t('停止分享')).toBe('Stop sharing');
    expect(t('已复制分享地址')).toBe('Share address copied');
    expect(t('启动局域网分享失败：{error}', { error: 'boom' })).toBe(
      'Could not start LAN share: boom',
    );
    expect(t('局域网分享仅在桌面端可用')).toBe('LAN sharing is only available in the desktop app');
  });

  it('静态站点与局域网分享对话框静态文案会翻译', () => {
    const body = /<body[^>]*>([\s\S]*)<\/body>/iu.exec(indexHtml)?.[1] ?? '';
    document.body.innerHTML = body.replace(/<(link|script)\b[^>]*>/giu, '');
    setUiLanguage('en');
    translateStaticDom();
    expect(document.getElementById('static-site-dialog')?.getAttribute('aria-label')).toBe(
      'Export static site',
    );
    expect(document.querySelector('#static-site-dialog h2')?.textContent).toBe(
      'Export static site',
    );
    expect(document.getElementById('static-site-close')?.getAttribute('aria-label')).toBe(
      'Close export static site',
    );
    expect(document.getElementById('lan-share-dialog')?.getAttribute('aria-label')).toBe(
      'LAN share',
    );
    expect(document.querySelector('#lan-share-dialog h2')?.textContent).toBe('LAN share');
    expect(document.getElementById('lan-share-status')?.textContent).toBe('Generating site…');
    expect(document.getElementById('lan-share-stop')?.textContent).toBe('Stop sharing');
  });

  it('表格编辑器文案有英文映射，静态界面同步翻译', () => {
    setUiLanguage('en');
    expect(t('＋ 添加行')).toBe('＋ Add row');
    expect(t('＋ 添加列')).toBe('＋ Add column');
    expect(t('编辑表头与单元格内容、列对齐方式')).toBe(
      'Edit headers, cell contents and column alignment',
    );
    expect(t('Enter 下一格 · Ctrl+Enter 应用')).toBe('Enter next cell · Ctrl+Enter to apply');
    expect(t('表头')).toBe('Header');
    expect(t('删除表头行')).toBe('Delete header row');
    expect(t('删除第 {column} 列', { column: 2 })).toBe('Delete column 2');
    expect(t('删除第 {row} 行', { row: 3 })).toBe('Delete row 3');
    expect(t('{columns} 列 · {rows} 行', { columns: 2, rows: 3 })).toBe('2 columns · 3 rows');

    const body = /<body[^>]*>([\s\S]*)<\/body>/iu.exec(indexHtml)?.[1] ?? '';
    document.body.innerHTML = body.replace(/<(link|script)\b[^>]*>/giu, '');
    translateStaticDom();

    expect(document.getElementById('table-dialog')?.getAttribute('aria-label')).toBe('Edit table');
    expect(document.getElementById('table-add-row')?.textContent?.trim()).toBe('＋ Add row');
    expect(document.getElementById('table-add-col')?.textContent?.trim()).toBe('＋ Add column');
    expect(document.getElementById('table-del-row')).toBeNull();
    expect(document.getElementById('table-del-col')).toBeNull();
    expect(document.querySelector('#table-dialog .table-subtitle')?.textContent).toBe(
      'Edit headers, cell contents and column alignment',
    );
    expect(document.querySelector('#table-dialog .table-hint')?.textContent).toBe(
      'Enter next cell · Ctrl+Enter to apply',
    );
    expect(document.getElementById('table-grid')?.getAttribute('aria-label')).toBe('Table content');
    expect(document.getElementById('table-close')?.getAttribute('aria-label')).toBe(
      'Close table editor',
    );
  });
});
