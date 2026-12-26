import { describe, expect, it } from 'vitest';
// @ts-expect-error 发布检查脚本是直接由 Node 执行的 JavaScript 模块。
import { parseChecksums, parseGiteaRemote, parseGitHubRemote } from '../../check-release.mjs';

describe('release check helpers', () => {
  it('解析 GitHub HTTPS 与 SSH 远程地址', () => {
    expect(parseGitHubRemote('https://github.com/xinstarky/mdleaf.git')).toBe('xinstarky/mdleaf');
    expect(parseGitHubRemote('git@github.com:xinstarky/mdleaf.git')).toBe('xinstarky/mdleaf');
    expect(parseGitHubRemote('https://example.com/xinstarky/mdleaf.git')).toBeNull();
  });

  it('解析 Gitea 远程地址时保留服务源与仓库路径', () => {
    expect(parseGiteaRemote('http://127.0.0.1:3000/xinstarky/mdleaf.git')).toEqual({
      baseUrl: 'http://127.0.0.1:3000',
      owner: 'xinstarky',
      repo: 'mdleaf',
    });
  });

  it('解析 SHA256SUMS 并兼容二进制模式的星号前缀', () => {
    const hash = 'a'.repeat(64);
    const checksums = parseChecksums(`${hash}  mdleaf.exe\n${hash}  *LICENSE\ninvalid\n`);
    expect(checksums.get('mdleaf.exe')).toBe(hash);
    expect(checksums.get('LICENSE')).toBe(hash);
    expect(checksums).toHaveLength(2);
  });
});
