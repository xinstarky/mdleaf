export interface CliIo {
  readFile(path: string): string;
  writeFile(path: string, data: string): void;
  stdout(data: string): void;
  stderr(data: string): void;
  stdin(): string;
  /** 监听输入文件变化；返回清理函数。不实现时 --watch 静默退化为单次渲染 */
  watch?(paths: readonly string[], onChange: () => void): () => void;
  /** 判断本地路径是否存在（check-links 检查本地资源）；不实现时只识别本次输入的文件 */
  exists?(path: string): boolean;
}
