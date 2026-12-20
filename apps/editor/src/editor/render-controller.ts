import {
  createProcessor,
  gfm,
  MissingRendererError,
  NestingLimitError,
  PluginConflictError,
  PluginMissingError,
  PluginShapeError,
  type Processor,
  type Root,
  SanitizePolicyError,
  TokenizerStallError,
} from '@mdleaf/core';
import {
  container,
  footnote,
  frontmatter,
  headingIds,
  math,
  mermaid,
  toc,
  wikilink,
} from '@mdleaf/plugins';
import type { Settings } from '../settings/settings.js';
import { notice, previewEl } from '../shared/dom.js';
import { errorMessage } from '../shared/errors.js';
import { t } from '../shared/i18n.js';
import { toast } from '../ui/toast.js';
import { type BlockAnchor, blockAnchors, blockAnchorsOf } from './anchors.js';
import { editRange } from './diff.js';
import type { EditorHandle } from './editor.js';
import { buildOutline, type OutlineResult } from './outline.js';
import { decoratePreviewNodes, type PreviewOptions } from './preview.js';
import { patchPreview, replacePreview } from './preview-patch.js';
import { enhanceTaskCheckboxes, taskSourceLines } from './task-list.js';

/**
 * 内核抛出的错误按类型翻成界面文案。
 *
 * 内核的 message 是中文常量（例如「块嵌套超过上限 300」），直接塞进提示条会让
 * 英文界面夹一句中文，而且对用户没有解释价值。这里只认内核的错误家族。
 * S6 之后 `NestingLimitError` 不再只代表解析阶段：渲染侧的深度上限同样抛它
 * （`render/html.ts` 的 depth 护栏），并在入口处把调用栈溢出翻译成它，
 * 所以这条分支的文案不写「块级 / 解析」。`RangeError` 分支留给内核之外的
 * 递归爆栈（例如页面自己注册的渲染器），内核渲染路径已经不会再漏出裸 `RangeError`。
 */
export function describeRenderError(error: unknown): string {
  if (error instanceof NestingLimitError) return t('文档嵌套过深，已停止渲染');
  if (error instanceof TokenizerStallError) return t('解析在这一行无法继续推进');
  if (error instanceof PluginShapeError) return t('某个插件返回了不符合约定的结果');
  if (error instanceof PluginConflictError) return t('插件之间发生冲突');
  if (error instanceof PluginMissingError) return t('引用的插件不存在');
  if (error instanceof MissingRendererError) return t('缺少对应节点的渲染器');
  if (error instanceof SanitizePolicyError) return t('安全策略拒绝了这份文档的写法');
  if (error instanceof RangeError) return t('文档嵌套过深，超出了运行栈上限');
  return errorMessage(error);
}

export interface RenderControllerDeps {
  getSettings(): Settings;
  getPreviewOptions(): PreviewOptions;
  getPreviewPatchOptions(): { blockRemoteContent: boolean; remoteBlockedLabel: string };
  getCurrentPath(): string | null;
  editor: EditorHandle;
  outlineView: {
    render(result: OutlineResult): void;
    updateActive(offset: number): void;
  };
  frontmatterForm: { render(value: string): void };
  knowledgePanel: { update(value: string, path: string | null): void };
  statusBar: {
    updateStats(value: string): void;
    updateEol(value: string): void;
    updateEmpty(value: string): void;
    updateSaveState(): void;
  };
  previewTranslation: {
    isTranslated(): boolean;
    onSourceChanged(value: string): void;
  };
  showNotice(message: string): void;
  scheduleSession(): void;
  requireLicense(): boolean;
}

export interface RenderController {
  renderNow(forceFull?: boolean): void;
  scheduleRender(): void;
  cancelScheduledRender(): void;
  ensureSafeProcessor(): Processor;
  ensureTranslatedProcessor(): Processor;
  getAnchors(): BlockAnchor[];
  getOutlineResult(): OutlineResult;
  clearPreviousSource(): void;
}

export function createRenderController(deps: RenderControllerDeps): RenderController {
  let processor: Processor | null = null;
  let processorKey = '';
  let translatedProcessor: Processor | null = null;
  let translatedProcessorKey = '';
  let previousSource: string | null = null;
  let anchors: BlockAnchor[] = [];
  let outlineResult: OutlineResult = { roots: [], flat: [] };
  let safeProcessor: Processor | null = null;
  let safeProcessorKey = '';

  function processorSettingsKey(): string {
    const settings = deps.getSettings();
    return [settings.gfm, settings.allowHtml, settings.math, settings.mermaid].join('|');
  }

  function processorPlugins() {
    const settings = deps.getSettings();
    return [
      ...(settings.gfm ? gfm() : []),
      taskSourceLines(),
      frontmatter(),
      container(),
      footnote(),
      headingIds(),
      toc(),
      ...(settings.math ? [math()] : []),
      ...(settings.mermaid ? [mermaid()] : []),
      wikilink(),
      blockAnchors(),
    ];
  }

  function buildProcessor(
    html: 'allow' | 'escape' = deps.getSettings().allowHtml ? 'allow' : 'escape',
  ): Processor {
    return createProcessor({ html, plugins: processorPlugins() });
  }

  function ensureSafeProcessor(): Processor {
    const settings = deps.getSettings();
    const key = [settings.gfm, settings.math, settings.mermaid].join('|');
    if (safeProcessor !== null && key === safeProcessorKey) return safeProcessor;
    safeProcessor?.dispose();
    safeProcessor = buildProcessor('escape');
    safeProcessorKey = key;
    return safeProcessor;
  }

  function ensureProcessor(): Processor {
    const key = processorSettingsKey();
    if (processor !== null && key === processorKey) return processor;
    processor?.dispose();
    translatedProcessor?.dispose();
    translatedProcessor = null;
    translatedProcessorKey = '';
    processor = buildProcessor();
    processorKey = key;
    previousSource = null;
    return processor;
  }

  /** 译文渲染用独立 Processor，避免覆盖源码增量解析缓存的 incrementalState。 */
  function ensureTranslatedProcessor(): Processor {
    const key = processorSettingsKey();
    if (translatedProcessor !== null && key === translatedProcessorKey) return translatedProcessor;
    translatedProcessor?.dispose();
    translatedProcessor = buildProcessor();
    translatedProcessorKey = key;
    return translatedProcessor;
  }

  /** 预览复选框 → 编辑器源码：只改同一行里的 `[ ]` / `[x]` 标记 */
  function toggleTaskLine(lineNumber: number, checked: boolean): boolean {
    if (!deps.requireLicense()) return false;
    const doc = deps.editor.view.state.doc;
    if (lineNumber < 1 || lineNumber > doc.lines) return false;

    const line = doc.line(lineNumber);
    const match = /\[([ xX])\](?=[ \t]|$)/u.exec(line.text);
    if (match === null) return false;

    const next = checked ? 'x' : ' ';
    if (match[1] === next) return true;

    const from = line.from + (match.index ?? 0) + 1;
    deps.editor.view.dispatch({ changes: { from, to: from + 1, insert: next } });
    return true;
  }

  function renderNow(forceFull = false): void {
    const value = deps.editor.getValue();
    const base = previousSource;
    let engine: Processor;
    let tree: Root;
    // 是否整棵重建预览：全量解析、强制刷新、或增量失败改走全量时都要整棵重建
    let rebuild = forceFull || base === null;

    try {
      engine = ensureProcessor();
      if (base === null || forceFull) {
        tree = engine.run(engine.parse(value));
      } else {
        try {
          tree = engine.run(engine.parseIncremental(value, editRange(base, value)));
        } catch {
          // 增量这条路这次不通（缓存被改动打散、定义集合变化后越界等）。
          // 立刻用全量顶上；下面会刷新 previousSource，所以**下一次输入仍然走增量**，
          // 不像原先那样一次失败就把整个会话永久降级成全量重解析。
          rebuild = true;
          tree = engine.run(engine.parse(value));
        }
      }
      previousSource = value;
    } catch (error) {
      // 连全量解析都失败：这一份源码对应的 AST 已经不可信，只有这种情况下才清掉缓存，
      // 让下一次输入从全量重新开始（成功后同样会自动恢复增量）。
      previousSource = null;
      deps.showNotice(t('解析失败：{error}', { error: describeRenderError(error) }));
      toast(t('Markdown 解析失败，已保留上一次预览'), 'error', 4200);
      deps.scheduleSession();
      deps.statusBar.updateSaveState();
      return;
    }

    const translatedMode = deps.previewTranslation.isTranslated();
    try {
      if (!translatedMode) {
        previewEl.removeAttribute('data-translated');
        if (rebuild) {
          const nodes = replacePreview(
            previewEl,
            engine.render(tree),
            deps.getPreviewPatchOptions(),
          );
          decoratePreviewNodes(nodes, deps.getPreviewOptions());
          enhanceTaskCheckboxes(previewEl, toggleTaskLine);
        } else {
          const { changed } = patchPreview(
            previewEl,
            engine.render(tree),
            deps.getPreviewPatchOptions(),
          );
          decoratePreviewNodes(changed, deps.getPreviewOptions());
          for (const node of changed) enhanceTaskCheckboxes(node, toggleTaskLine);
        }
      }

      anchors = blockAnchorsOf(tree);
      outlineResult = buildOutline(tree, 4);
      deps.outlineView.render(outlineResult);
      deps.frontmatterForm.render(value);
      deps.knowledgePanel.update(value, deps.getCurrentPath());
      deps.statusBar.updateStats(value);
      deps.statusBar.updateEol(value);
      deps.statusBar.updateEmpty(value);
      deps.outlineView.updateActive(deps.editor.getCursor());
      notice.hidden = true;
      if (translatedMode) deps.previewTranslation.onSourceChanged(value);
    } catch (error) {
      // 解析与 transform 都成功了，失败出在渲染或界面同步：AST 与源码缓存依然可用，
      // 所以这里**不动 previousSource**，下一次输入照常走增量，逐键延迟不会被抬上去。
      deps.showNotice(t('预览更新失败：{error}', { error: describeRenderError(error) }));
      toast(t('预览更新失败，已保留上一次预览'), 'error', 4200);
    }

    deps.scheduleSession();
    deps.statusBar.updateSaveState();
  }

  let renderTimer = 0;

  function scheduleRender(): void {
    if (renderTimer !== 0) clearTimeout(renderTimer);
    renderTimer = window.setTimeout(() => {
      renderTimer = 0;
      renderNow();
    }, 70);
  }

  function cancelScheduledRender(): void {
    if (renderTimer !== 0) {
      clearTimeout(renderTimer);
      renderTimer = 0;
    }
  }

  return {
    renderNow,
    scheduleRender,
    cancelScheduledRender,
    ensureSafeProcessor,
    ensureTranslatedProcessor,
    getAnchors: () => anchors,
    getOutlineResult: () => outlineResult,
    clearPreviousSource: () => {
      previousSource = null;
    },
  };
}
