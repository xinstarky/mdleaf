import { t } from '../shared/i18n.js';

export type SpeechState = 'idle' | 'speaking' | 'paused';

export interface SpeechOptions {
  synth?: SpeechSynthesis | null;
  createUtterance?: (text: string) => SpeechSynthesisUtterance;
  onStateChange?: (state: SpeechState) => void;
  notify?: (message: string, kind?: 'info' | 'success' | 'warning' | 'error') => void;
}

export interface SpeechController {
  isSupported(): boolean;
  state(): SpeechState;
  speak(text: string): boolean;
  pause(): void;
  resume(): void;
  togglePause(): void;
  stop(): void;
}

/** 把 Markdown 转成适合朗读的纯文本：去掉语法标记与代码块，保留可读的文字与标点。 */
export function markdownToSpeech(markdown: string): string {
  let source = markdown.replace(/\r\n?/gu, '\n').replace(/^﻿/u, '');

  // 文档开头的 YAML frontmatter（由 --- 或 ... 闭合）
  source = source.replace(/^---[ \t]*\n(?:[\s\S]*?\n)?(?:---|\.\.\.)[ \t]*(?:\n|$)/u, '');

  // 围栏代码块整体移除（``` / ~~~，支持未闭合到文末）
  const kept: string[] = [];
  let fenceChar = '';
  let fenceLength = 0;
  for (const line of source.split('\n')) {
    if (fenceChar === '') {
      const opener = /^[ \t]{0,3}(`{3,}|~{3,})/u.exec(line);
      if (opener !== null) {
        const marker = opener[1] ?? '```';
        fenceChar = marker[0] ?? '`';
        fenceLength = marker.length;
        continue;
      }
      kept.push(line);
      continue;
    }
    const closer = /^[ \t]{0,3}(`{3,}|~{3,})[ \t]*$/u.exec(line);
    if (closer !== null) {
      const marker = closer[1] ?? '```';
      if (marker[0] === fenceChar && marker.length >= fenceLength) {
        fenceChar = '';
        fenceLength = 0;
      }
    }
  }

  const lines: string[] = [];
  for (let line of kept) {
    // 分隔线
    if (/^[ \t]{0,3}(?:[-*_][ \t]*){3,}$/u.test(line)) continue;

    // 表格：去掉分隔行，其余行把管道符换成空格
    if (line.includes('|')) {
      const cells = line
        .trim()
        .replace(/^\|/u, '')
        .replace(/\|$/u, '')
        .split('|')
        .map((cell) => cell.trim());
      if (cells.length > 0 && cells.every((cell) => /^:?-+:?$/u.test(cell))) continue;
      line = line.replace(/\|/gu, ' ');
    }

    // 标题、引用、列表、任务清单标记
    line = line.replace(/^[ \t]{0,3}#{1,6}[ \t]+/u, '').replace(/[ \t]+#+[ \t]*$/u, '');
    line = line.replace(/^[ \t]{0,3}(?:>[ \t]?)+/u, '');
    line = line.replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+/u, '');
    line = line.replace(/^[ \t]*\[[ xX]\][ \t]*/u, '');

    // 图片、链接、引用式链接、HTML 标签、行内代码、强调符号
    line = line.replace(/!\[([^\]]*)\]\([^)]*\)/gu, '$1');
    line = line.replace(/!\[([^\]]*)\]\[[^\]]*\]/gu, '$1');
    line = line.replace(/\[([^\]]+)\]\([^)]*\)/gu, '$1');
    line = line.replace(/\[([^\]]+)\]\[[^\]]*\]/gu, '$1');
    line = line.replace(/<!--[\s\S]*?-->|<\/?[A-Za-z][^>]*>/gu, '');
    line = line.replace(/`+/gu, '');
    line = line.replace(/\\([\\`*_{}[\]()#+\-.!~|>])/gu, '$1');
    line = line.replace(/[*_~]+/gu, '');

    line = line.replace(/[ \t]+/gu, ' ').trim();
    if (line !== '') lines.push(line);
  }

  return lines.join('\n');
}

/** 按句子边界切分并合并短句，控制每段长度，便于分段朗读。 */
export function splitSpeechChunks(text: string, maxChars = 220): string[] {
  const limit = Number.isFinite(maxChars) && maxChars >= 1 ? Math.floor(maxChars) : 220;
  const normalized = text.replace(/\r\n?/gu, '\n').trim();
  if (normalized === '') return [];

  const terminators = '。！？；.!?;';
  const units: string[] = [];
  let start = 0;
  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i] ?? '';
    if (ch === '\n') {
      const piece = normalized.slice(start, i).trim();
      if (piece !== '') units.push(piece);
      start = i + 1;
    } else if (terminators.includes(ch)) {
      let end = i + 1;
      while (end < normalized.length && terminators.includes(normalized[end] ?? '')) end += 1;
      const piece = normalized.slice(start, end).trim();
      if (piece !== '') units.push(piece);
      start = end;
      i = end - 1;
    }
  }
  const tail = normalized.slice(start).trim();
  if (tail !== '') units.push(tail);

  const chunks: string[] = [];
  let current = '';
  const flush = (): void => {
    if (current !== '') {
      chunks.push(current);
      current = '';
    }
  };
  for (const unit of units) {
    if (unit.length > limit) {
      flush();
      for (let offset = 0; offset < unit.length; offset += limit) {
        const piece = unit.slice(offset, offset + limit).trim();
        if (piece !== '') chunks.push(piece);
      }
      continue;
    }
    if (current === '') {
      current = unit;
    } else if (current.length + 1 + unit.length <= limit) {
      current = `${current} ${unit}`;
    } else {
      chunks.push(current);
      current = unit;
    }
  }
  flush();
  return chunks;
}

function defaultSynth(): SpeechSynthesis | null {
  if (typeof window === 'undefined') return null;
  return window.speechSynthesis ?? null;
}

/** 朗读控制器：分段播放、暂停/继续/停止，并防止停止后的过期回调改状态。 */
export function createSpeechController(options: SpeechOptions = {}): SpeechController {
  const synth = options.synth !== undefined ? options.synth : defaultSynth();
  const hasUtterance =
    options.createUtterance !== undefined
      ? typeof options.createUtterance === 'function'
      : typeof SpeechSynthesisUtterance !== 'undefined';
  const createUtterance =
    options.createUtterance ??
    ((text: string): SpeechSynthesisUtterance => new SpeechSynthesisUtterance(text));

  let currentState: SpeechState = 'idle';
  let token = 0;

  function setState(next: SpeechState): void {
    if (currentState === next) return;
    currentState = next;
    options.onStateChange?.(next);
  }

  function isSupported(): boolean {
    return synth !== null && hasUtterance;
  }

  function speak(text: string): boolean {
    const trimmed = text.trim();
    if (trimmed === '' || synth === null || !isSupported()) return false;
    const chunks = splitSpeechChunks(trimmed);
    if (chunks.length === 0) return false;

    token += 1;
    const runToken = token;
    synth.cancel();

    const finish = (): void => {
      if (runToken !== token) return;
      token += 1;
      setState('idle');
    };

    const play = (index: number): void => {
      if (runToken !== token) return;
      if (index >= chunks.length) {
        finish();
        return;
      }
      const chunk = chunks[index] ?? '';
      const utterance = createUtterance(chunk);
      utterance.lang = /[㐀-鿿]/u.test(chunk) ? 'zh-CN' : 'en-US';
      utterance.rate = 1;
      utterance.onend = () => {
        if (runToken !== token) return;
        play(index + 1);
      };
      utterance.onerror = (event) => {
        if (runToken !== token) return;
        if (event.error === 'interrupted' || event.error === 'canceled') return;
        token += 1;
        synth.cancel();
        setState('idle');
        options.notify?.(t('朗读失败'), 'error');
      };
      synth.speak(utterance);
    };

    setState('speaking');
    play(0);
    return true;
  }

  function pause(): void {
    if (currentState !== 'speaking' || synth === null) return;
    synth.pause();
    setState('paused');
  }

  function resume(): void {
    if (currentState !== 'paused' || synth === null) return;
    synth.resume();
    setState('speaking');
  }

  function togglePause(): void {
    if (currentState === 'speaking') pause();
    else if (currentState === 'paused') resume();
  }

  function stop(): void {
    token += 1;
    synth?.cancel();
    setState('idle');
  }

  return {
    isSupported,
    state: () => currentState,
    speak,
    pause,
    resume,
    togglePause,
    stop,
  };
}
