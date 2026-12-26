import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../../', import.meta.url));

function readText(path: string): string {
  return readFileSync(`${root}${path}`, 'utf8');
}

function packageJson(path: string): { dependencies?: Record<string, string> } {
  return JSON.parse(readText(path)) as {
    dependencies?: Record<string, string>;
  };
}

/** 跨平台一致地按换行计数（CRLF 与 LF 结果相同） */
function lineCount(path: string): number {
  return readText(path).split(/\r?\n/u).length;
}

/** 解析 CSP 为 `指令名 -> 指令值 token 列表`，同名指令取第一次出现。 */
function parseCsp(csp: string): Map<string, string[]> {
  const directives = new Map<string, string[]>();
  for (const segment of csp.split(';')) {
    const tokens = segment
      .trim()
      .split(/\s+/u)
      .filter((token) => token !== '');
    const name = tokens[0];
    if (name !== undefined && !directives.has(name)) directives.set(name, tokens.slice(1));
  }
  return directives;
}

describe('包依赖约束', () => {
  it('内核没有运行时依赖', () => {
    expect(packageJson('packages/core/package.json').dependencies ?? {}).toEqual({});
  });
});

describe('入口体积回归护栏', () => {
  it('编辑器入口 main.ts 不重新膨胀（上限 3500 行，应把新功能拆分到独立模块）', () => {
    const lines = lineCount('apps/editor/src/main.ts');
    expect(lines, `apps/editor/src/main.ts 当前 ${lines} 行，上限 3500 行`).toBeLessThanOrEqual(
      3500,
    );
  });

  it('桌面端入口 lib.rs 不重新膨胀（上限 600 行，应把新功能拆分到独立模块）', () => {
    const lines = lineCount('apps/desktop/src-tauri/src/lib.rs');
    expect(
      lines,
      `apps/desktop/src-tauri/src/lib.rs 当前 ${lines} 行，上限 600 行`,
    ).toBeLessThanOrEqual(600);
  });
});

describe('桌面端 CSP 约束', () => {
  const config = JSON.parse(readText('apps/desktop/src-tauri/tauri.conf.json')) as {
    app: { security: { csp: string } };
  };
  const csp = config.app.security.csp;
  const directives = parseCsp(csp);

  it('禁止脚本执行、嵌入、对象、基址改写、表单提交与页面被嵌套', () => {
    for (const required of [
      "script-src 'self'",
      "object-src 'none'",
      "frame-src 'none'",
      "frame-ancestors 'none'",
      "base-uri 'none'",
      "form-action 'none'",
    ]) {
      expect(csp, `CSP 缺少 ${required}：${csp}`).toContain(required);
    }
  });

  it('img-src 不允许明文 http:，远程图片仅支持 https 且由‘阻止远程内容’开关控制', () => {
    const imgSrc = directives.get('img-src');
    expect(imgSrc, 'CSP 缺少 img-src 指令').toBeDefined();
    expect(imgSrc).not.toContain('http:');
    expect(imgSrc).toContain('https:');
  });

  it('渲染进程不能直接连接外部网络，AI 与更新请求必须经过原生代理', () => {
    for (const [name, tokens] of directives) {
      if (name === 'connect-src') continue;
      const httpTokens = tokens.filter((token) => token.startsWith('http:'));
      expect(httpTokens, `指令 ${name} 不应包含明文 http 来源：${csp}`).toEqual([]);
    }
    const connectSrc = directives.get('connect-src');
    expect(connectSrc, 'CSP 缺少 connect-src 指令').toBeDefined();
    expect(connectSrc).toEqual(["'self'"]);
  });
});

describe('文档知识解析契约', () => {
  it('core、Rust 性能执行器与共享语料使用同一契约版本', () => {
    const core = readText('packages/core/src/knowledge.ts');
    const rust = readText('apps/desktop/src-tauri/src/knowledge.rs');
    const fixture = JSON.parse(
      readText('packages/core/test/fixtures/knowledge-conformance.json'),
    ) as { contractVersion: number };
    const coreVersion = /KNOWLEDGE_CONTRACT_VERSION: number = (\d+)/u.exec(core)?.[1];
    const rustVersion = /KNOWLEDGE_CONTRACT_VERSION: u32 = (\d+)/u.exec(rust)?.[1];

    expect(coreVersion).toBeDefined();
    expect(rustVersion).toBe(coreVersion);
    expect(fixture.contractVersion).toBe(Number(coreVersion));
  });

  it('编辑器复用 core 规范实现，不再保留第二套知识元数据解析器', () => {
    const editorKnowledge = readText('apps/editor/src/knowledge/knowledge.ts');
    expect(editorKnowledge).toContain("from '@mdleaf/core'");
    expect(editorKnowledge).toContain('collectDocumentTags');
    expect(editorKnowledge).not.toContain('INLINE_TAG_PATTERN');
    expect(editorKnowledge).not.toContain('function parseFrontmatterTags');
  });
});
