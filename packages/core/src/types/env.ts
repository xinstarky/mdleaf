import type { Position } from './position.js';

export interface RefDefinition {
  label: string;
  destination: string;
  title: string;
}

export type DiagnosticSeverity = 'info' | 'warning' | 'error';

export interface Diagnostic {
  severity: DiagnosticSeverity;
  message: string;
  position?: Position;
  /** 产生诊断的插件名 */
  source?: string;
}

export interface ParseEnv {
  /** 归一化后的引用标签 → 定义 */
  refs: Map<string, RefDefinition>;
  diagnostics: Diagnostic[];
  /** 插件私有命名空间 */
  [key: string]: unknown;
}

export function createEnv(): ParseEnv {
  return { refs: new Map<string, RefDefinition>(), diagnostics: [] };
}
