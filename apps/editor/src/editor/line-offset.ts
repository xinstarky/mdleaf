/** 计算从 1 开始的行号在文本中的字符偏移；行号越界时夹到有效范围。 */
export function offsetForLine(value: string, line: number): number {
  const lines = value.split('\n');
  const requested = Number.isFinite(line) ? Math.trunc(line) : 1;
  const target = Math.min(Math.max(requested, 1), lines.length);
  let offset = 0;
  for (let index = 0; index < target - 1; index += 1) {
    offset += (lines[index]?.length ?? 0) + 1;
  }
  return offset;
}
