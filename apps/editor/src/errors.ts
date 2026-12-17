/** 把任意异常转成可展示的文本，避免各模块重复同一段类型判断。 */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
