/** 判断值是否为非数组的对象（用于校验持久化与远端 JSON）。 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
