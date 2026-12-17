/**
 * localStorage 在隐私模式、文件系统受限或被 WebView 禁用时会抛错。
 * 统一在这里静默降级，避免设置或草稿读写失败导致编辑器打不开。
 */
export function readLocal(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeLocal(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* 忽略写入失败 */
  }
}

export function removeLocal(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    /* 忽略删除失败 */
  }
}
