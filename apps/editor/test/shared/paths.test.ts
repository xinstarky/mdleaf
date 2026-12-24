import { describe, expect, it } from 'vitest';
import {
  baseName,
  isPathSameOrInside,
  normalizeFsPath,
  renamePathPrefix,
  sameFsPath,
  stripMarkdownExtension,
} from '../../src/shared/paths.js';

describe('normalizeFsPath', () => {
  it('统一分隔符、折叠重复斜杠并去掉尾部斜杠', () => {
    expect(normalizeFsPath('C:\\Notes\\a.md')).toBe('C:/Notes/a.md');
    expect(normalizeFsPath('/docs//notes///')).toBe('/docs/notes');
    expect(normalizeFsPath('/')).toBe('/');
    expect(normalizeFsPath('')).toBe('');
  });

  it('保留盘符根与 UNC 前导双斜杠', () => {
    expect(normalizeFsPath('C:\\')).toBe('C:/');
    expect(normalizeFsPath('C:/')).toBe('C:/');
    expect(normalizeFsPath('\\\\server\\share\\docs\\')).toBe('//server/share/docs');
    expect(normalizeFsPath('//server//share')).toBe('//server/share');
  });

  it('剥离 Windows canonicalize 的逐字前缀，便于与普通路径比较', () => {
    expect(normalizeFsPath('\\\\?\\D:\\Notes\\a.md')).toBe('D:/Notes/a.md');
    expect(normalizeFsPath('//?/D:/Notes')).toBe('D:/Notes');
    expect(normalizeFsPath('\\\\?\\UNC\\server\\share\\docs')).toBe('//server/share/docs');
    expect(normalizeFsPath('//?/unc/server/share')).toBe('//server/share');
  });
});

describe('isPathSameOrInside', () => {
  it('忽略大小写与分隔符差异', () => {
    expect(isPathSameOrInside('/docs/a.md', '/docs/a.md')).toBe(true);
    expect(isPathSameOrInside('C:\\Docs\\A.md', 'c:/docs')).toBe(true);
    expect(isPathSameOrInside('C:\\Docs\\A.md', 'C:/Docs')).toBe(true);
    expect(isPathSameOrInside('c:/Docs', 'C:\\docs\\')).toBe(true);
  });

  it('按目录前缀判断，不把相似前缀误判为子路径', () => {
    expect(isPathSameOrInside('/docs/a.md', '/docs')).toBe(true);
    expect(isPathSameOrInside('/docs/notes/a.md', '/docs')).toBe(true);
    expect(isPathSameOrInside('/docs/a.md', '/docs-other')).toBe(false);
    expect(isPathSameOrInside('/docs2/a.md', '/docs')).toBe(false);
    expect(isPathSameOrInside('/docs', '/docs/notes')).toBe(false);
  });

  it('支持根路径、盘符根与 UNC 路径', () => {
    expect(isPathSameOrInside('/a.md', '/')).toBe(true);
    expect(isPathSameOrInside('c:/notes/a.md', 'C:\\')).toBe(true);
    expect(isPathSameOrInside('//server/share/docs/a.md', '//server/share')).toBe(true);
    expect(isPathSameOrInside('//server/share2/a.md', '//server/share')).toBe(false);
  });
});

describe('sameFsPath', () => {
  it('双向同一性且忽略大小写与分隔符', () => {
    expect(sameFsPath('/Docs/Note.md', '\\docs\\note.md')).toBe(true);
    expect(sameFsPath('C:\\Docs\\', 'c:/docs')).toBe(true);
    expect(sameFsPath('\\\\?\\C:\\Docs\\a.md', 'c:/docs/a.md')).toBe(true);
    expect(sameFsPath('/docs/a.md', '/docs/a.md/b.md')).toBe(false);
    expect(sameFsPath('/docs/a.md', '/docs/b.md')).toBe(false);
  });
});

describe('baseName', () => {
  it('处理 Windows、POSIX 与裸文件名', () => {
    expect(baseName('C:\\docs\\note.md')).toBe('note.md');
    expect(baseName('/home/u/note.md')).toBe('note.md');
    expect(baseName('note.md')).toBe('note.md');
  });

  it('空路径保持原样，尾部分隔符被忽略', () => {
    expect(baseName('')).toBe('');
    expect(baseName('/home/u/')).toBe('u');
  });
});

describe('stripMarkdownExtension', () => {
  it('大小写不敏感地去掉 Markdown 文本扩展名', () => {
    expect(stripMarkdownExtension('note.md')).toBe('note');
    expect(stripMarkdownExtension('notes/GUIDE.MARKDOWN')).toBe('notes/GUIDE');
    expect(stripMarkdownExtension('draft.mdx')).toBe('draft');
    expect(stripMarkdownExtension('readme.txt')).toBe('readme');
  });

  it('只去掉末尾扩展名，其他名称保持原样', () => {
    expect(stripMarkdownExtension('archive.md.zip')).toBe('archive.md.zip');
    expect(stripMarkdownExtension('plain')).toBe('plain');
  });
});

describe('renamePathPrefix', () => {
  it('重命名文件本身', () => {
    expect(renamePathPrefix('/docs/a.md', '/docs/a.md', '/docs/b.md')).toBe('/docs/b.md');
    expect(renamePathPrefix('C:\\Notes\\A.md', 'c:/notes/a.md', 'C:\\Notes\\B.md')).toBe(
      'C:\\Notes\\B.md',
    );
  });

  it('改写目录下所有子路径，保留剩余层级', () => {
    expect(renamePathPrefix('/docs/notes/a.md', '/docs', '/docs/archive')).toBe(
      '/docs/archive/notes/a.md',
    );
    expect(renamePathPrefix('/docs/', '/docs/', '/archive')).toBe('/archive');
    expect(renamePathPrefix('/docs/sub/a.md', '/docs/', '/archive/')).toBe('/archive/sub/a.md');
    expect(renamePathPrefix('C:\\Notes\\sub\\a.md', 'C:\\Notes', 'C:\\Archive')).toBe(
      'C:\\Archive\\sub\\a.md',
    );
  });

  it('不相关路径与相似前缀保持原样', () => {
    expect(renamePathPrefix('/other/a.md', '/docs', '/archive')).toBe('/other/a.md');
    expect(renamePathPrefix('/docs2/a.md', '/docs', '/archive')).toBe('/docs2/a.md');
  });

  it('支持根路径与盘符根作为前缀', () => {
    expect(renamePathPrefix('/a.md', '/', '/new')).toBe('/new/a.md');
    expect(renamePathPrefix('C:\\sub\\a.md', 'C:\\', 'D:\\')).toBe('D:\\sub\\a.md');
  });
});
