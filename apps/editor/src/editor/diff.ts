import type { SourceEdit } from '@mdleaf/core';

/**
 * 从「旧文档 → 新文档」推出改动区间（旧文档坐标）。
 * 用公共前缀 + 公共后缀夹出来即可；后缀比较不能越过前缀，否则重叠部分会被误判成删除。
 */
export function editRange(previous: string, next: string): SourceEdit {
  const limit = Math.min(previous.length, next.length);
  let start = 0;
  while (start < limit && previous.charCodeAt(start) === next.charCodeAt(start)) start += 1;

  let oldEnd = previous.length;
  let newEnd = next.length;
  while (
    oldEnd > start &&
    newEnd > start &&
    previous.charCodeAt(oldEnd - 1) === next.charCodeAt(newEnd - 1)
  ) {
    oldEnd -= 1;
    newEnd -= 1;
  }
  return { start, oldEnd };
}

interface DiffSegment {
  type: 'same' | 'add' | 'del';
  text: string;
}

export interface DiffLine {
  type: 'same' | 'add' | 'del';
  segments: DiffSegment[];
}

interface DiffOp {
  type: 'same' | 'add' | 'del';
  text: string;
}

const MAX_LCS_CELLS = 1_000_000;
const ASCII_WORD_CHAR = /[A-Za-z0-9_]/u;
const WHITESPACE_CHAR = /\s/u;

function commonAffixOps(a: readonly string[], b: readonly string[]): DiffOp[] {
  const n = a.length;
  const m = b.length;
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix += 1;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) {
    suffix += 1;
  }
  const ops: DiffOp[] = [];
  for (let i = 0; i < prefix; i += 1) ops.push({ type: 'same', text: a[i] ?? '' });
  for (let i = prefix; i < n - suffix; i += 1) ops.push({ type: 'del', text: a[i] ?? '' });
  for (let j = prefix; j < m - suffix; j += 1) ops.push({ type: 'add', text: b[j] ?? '' });
  for (let k = 0; k < suffix; k += 1) {
    ops.push({ type: 'same', text: a[n - suffix + k] ?? '' });
  }
  return ops;
}

function lcsOps(a: readonly string[], b: readonly string[]): DiffOp[] {
  const n = a.length;
  const m = b.length;
  if (n === 0 && m === 0) return [];
  if (n * m > MAX_LCS_CELLS) return commonAffixOps(a, b);
  const width = m + 1;
  const table = new Int32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      if (a[i] === b[j]) {
        table[i * width + j] = (table[(i + 1) * width + j + 1] ?? 0) + 1;
      } else {
        const down = table[(i + 1) * width + j] ?? 0;
        const right = table[i * width + j + 1] ?? 0;
        table[i * width + j] = Math.max(down, right);
      }
    }
  }
  const ops: DiffOp[] = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) {
      ops.push({ type: 'same', text: a[i] ?? '' });
      i += 1;
      j += 1;
    } else if (
      i < n &&
      (j === m || (table[(i + 1) * width + j] ?? 0) >= (table[i * width + j + 1] ?? 0))
    ) {
      ops.push({ type: 'del', text: a[i] ?? '' });
      i += 1;
    } else {
      ops.push({ type: 'add', text: b[j] ?? '' });
      j += 1;
    }
  }
  return ops;
}

function tokenize(line: string): string[] {
  const chars = Array.from(line);
  const tokens: string[] = [];
  let index = 0;
  while (index < chars.length) {
    const char = chars[index] ?? '';
    if (ASCII_WORD_CHAR.test(char)) {
      let word = char;
      index += 1;
      while (index < chars.length && ASCII_WORD_CHAR.test(chars[index] ?? '')) {
        word += chars[index] ?? '';
        index += 1;
      }
      tokens.push(word);
    } else if (WHITESPACE_CHAR.test(char)) {
      let space = char;
      index += 1;
      while (index < chars.length && WHITESPACE_CHAR.test(chars[index] ?? '')) {
        space += chars[index] ?? '';
        index += 1;
      }
      tokens.push(space);
    } else {
      tokens.push(char);
      index += 1;
    }
  }
  return tokens;
}

function appendSegment(segments: DiffSegment[], type: DiffSegment['type'], text: string): void {
  if (text === '') return;
  const last = segments[segments.length - 1];
  if (last !== undefined && last.type === type) {
    last.text += text;
    return;
  }
  segments.push({ type, text });
}

function diffLinePair(oldLine: string, newLine: string): { del: DiffLine; add: DiffLine } {
  const ops = lcsOps(tokenize(oldLine), tokenize(newLine));
  const delSegments: DiffSegment[] = [];
  const addSegments: DiffSegment[] = [];
  for (const op of ops) {
    if (op.type === 'same') {
      appendSegment(delSegments, 'same', op.text);
      appendSegment(addSegments, 'same', op.text);
    } else if (op.type === 'del') {
      appendSegment(delSegments, 'del', op.text);
    } else {
      appendSegment(addSegments, 'add', op.text);
    }
  }
  if (delSegments.length === 0) delSegments.push({ type: 'del', text: oldLine });
  if (addSegments.length === 0) addSegments.push({ type: 'add', text: newLine });
  return {
    del: { type: 'del', segments: delSegments },
    add: { type: 'add', segments: addSegments },
  };
}

function splitTextLines(text: string): string[] {
  return text.split('\n').map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line));
}

export function diffLines(previous: string, next: string): DiffLine[] {
  const ops = lcsOps(splitTextLines(previous), splitTextLines(next));
  const result: DiffLine[] = [];
  let index = 0;
  while (index < ops.length) {
    const op = ops[index];
    if (op === undefined) break;
    if (op.type === 'same') {
      result.push({ type: 'same', segments: [{ type: 'same', text: op.text }] });
      index += 1;
      continue;
    }
    const dels: string[] = [];
    const adds: string[] = [];
    while (index < ops.length) {
      const current = ops[index];
      if (current === undefined || current.type === 'same') break;
      if (current.type === 'del') dels.push(current.text);
      else adds.push(current.text);
      index += 1;
    }
    const paired = Math.min(dels.length, adds.length);
    const pairs: { del: DiffLine; add: DiffLine }[] = [];
    for (let k = 0; k < paired; k += 1) {
      pairs.push(diffLinePair(dels[k] ?? '', adds[k] ?? ''));
    }
    for (let k = 0; k < dels.length; k += 1) {
      const pair = pairs[k];
      result.push(pair?.del ?? { type: 'del', segments: [{ type: 'del', text: dels[k] ?? '' }] });
    }
    for (let k = 0; k < adds.length; k += 1) {
      const pair = pairs[k];
      result.push(pair?.add ?? { type: 'add', segments: [{ type: 'add', text: adds[k] ?? '' }] });
    }
  }
  return result;
}
