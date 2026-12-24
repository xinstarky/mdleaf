/**
 * 文件系统路径的纯函数工具，供前端各处共用。
 *
 * 路径可能来自桌面端 Rust（Windows 下通常是反斜杠与 `\\?\` 之外的常规路径）、
 * 浏览器 File System Access API，或用户输入；比较时统一按 Windows 风格：
 * 分隔符统一为 `/`、忽略大小写。
 */

/** 统一 `/`、折叠重复分隔符、去掉尾部斜杠；保留 UNC 前导 `//` 与盘符根 `C:/`。 */
export function normalizeFsPath(path: string): string {
  let slashes = path.replace(/\\/gu, '/');
  // Rust canonicalize 在 Windows 上会返回 \\?\D:\... 或 \\?\UNC\server\share；
  // 与文件对话框/最近记录里的普通路径比较前先剥掉逐字前缀。
  if (slashes.toLowerCase().startsWith('//?/unc/')) {
    slashes = `//${slashes.slice(8)}`;
  } else if (slashes.startsWith('//?/')) {
    slashes = slashes.slice(4);
  }
  const unc = slashes.startsWith('//') && !slashes.startsWith('///');
  let normalized = slashes.replace(/\/{2,}/gu, '/');
  if (unc) normalized = `/${normalized}`;
  if (normalized === '') return '';
  if (/^[A-Za-z]:\/$/u.test(normalized)) return normalized;
  if (normalized.length > 1 && normalized.endsWith('/')) {
    normalized = normalized.replace(/\/+$/u, '');
  }
  return normalized;
}

/** 取路径最后一段（兼容 `/` 与 `\`），忽略尾部分隔符；路径为空时原样返回。 */
export function baseName(path: string): string {
  const normalized = normalizeFsPath(path);
  const index = normalized.lastIndexOf('/');
  const name = index === -1 ? normalized : normalized.slice(index + 1);
  if (name === '' || name === normalized) return path;
  return name;
}

/** 去掉常见 Markdown 文本扩展名；大小写不敏感，没有匹配时原样返回。 */
export function stripMarkdownExtension(name: string): string {
  return name.replace(/\.(?:md|markdown|mdx|txt)$/iu, '');
}

/** child 是否等于 parent 或位于 parent 子树内；忽略分隔符差异与大小写。 */
export function isPathSameOrInside(child: string, parent: string): boolean {
  const childKey = normalizeFsPath(child).toLowerCase();
  const parentKey = normalizeFsPath(parent).toLowerCase();
  if (childKey === '' || parentKey === '') return false;
  if (childKey === parentKey) return true;
  const prefix = parentKey.endsWith('/') ? parentKey : `${parentKey}/`;
  return childKey.startsWith(prefix);
}

/** 两个路径是否指向同一位置（规范化 + 大小写不敏感）。 */
export function sameFsPath(left: string, right: string): boolean {
  return isPathSameOrInside(left, right) && isPathSameOrInside(right, left);
}

/** 把位于 from（或其下）的 path 前缀改写为 to；不相关路径原样返回。 */
export function renamePathPrefix(path: string, from: string, to: string): string {
  if (!isPathSameOrInside(path, from)) return path;
  const pathNormalized = normalizeFsPath(path);
  const fromNormalized = normalizeFsPath(from);
  if (pathNormalized.toLowerCase() === fromNormalized.toLowerCase()) return to;
  const prefixLength = fromNormalized.endsWith('/')
    ? fromNormalized.length
    : fromNormalized.length + 1;
  const remainder = pathNormalized.slice(prefixLength);
  const separator = to.includes('\\') && !to.includes('/') ? '\\' : '/';
  const trimmedTo = to.replace(/[\\/]+$/u, '');
  const joinedRemainder = remainder
    .split('/')
    .filter((segment) => segment !== '')
    .join(separator);
  return `${trimmedTo}${separator}${joinedRemainder}`;
}
