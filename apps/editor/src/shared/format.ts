/** 通用数值格式化工具。 */

/** 不足两位时左侧补零（月份、日期、时、分、秒等）。 */
export function pad2(value: number): string {
  return String(value).padStart(2, '0');
}
