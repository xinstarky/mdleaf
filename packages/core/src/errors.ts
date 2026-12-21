export class MdError extends Error {
  /**
   * `options.cause` 透传给原生 Error：护栏类错误（如渲染栈溢出翻译出的
   * NestingLimitError）需要留下原始异常，否则排障时只知道"太深"而不知道深在哪。
   * 参数可选，既有 `new XxxError(message)` 调用方不受影响。
   */
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = new.target.name;
  }
}

export class PluginConflictError extends MdError {}
export class PluginMissingError extends MdError {}
export class PluginShapeError extends MdError {}
export class MissingRendererError extends MdError {}
export class SanitizePolicyError extends MdError {}
export class TokenizerStallError extends MdError {}
export class NestingLimitError extends MdError {}
