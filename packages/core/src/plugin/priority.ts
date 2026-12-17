/**
 * 块级与行内规则的优先级。数值越大越先尝试。
 * 插件据此定位自己相对于内置语法的位置。
 */
export const PRIORITY = {
  /* ---- 块级：新块开启 ---- */
  DOC_PREPROCESS: 950,
  /** 插件块规则默认值：高于全部内置块起始规则 */
  PLUGIN_BLOCK: 850,
  BLOCKQUOTE: 800,
  ATX_HEADING: 790,
  FENCED_CODE: 780,
  HTML_BLOCK: 770,
  /** 仅在「段落打开」时尝试 */
  SETEXT_HEADING: 760,
  /** 必须高于 LIST_ITEM：`- - -` 是分隔线不是列表 */
  THEMATIC_BREAK: 750,
  LIST_ITEM: 740,
  INDENTED_CODE: 720,
  /**
   * GFM 表格两条行级规则共用的档位（表头 + 分隔行、数据行）。
   *
   * 刻意排在**所有**内置块起始规则之后（800/790/780/770/760/750/740/720）：
   * GFM 规定表格在第一个空行或其它块级结构开始处断开（spec 例 #201）。
   * 抬到任何一档之上，`> bar`、`- `、缩进行都会被表格抢走，
   * `a | b` 后跟 `-` 也会从 setext 二级标题变成表格。
   */
  TABLE_ROW: 700,
  PARAGRAPH: 100,

  /* ---- 行内：同一首字符内的候选顺序 ---- */
  /** 代码 span 必须高于所有分隔符规则：匹配成功后整段跳过 */
  CODE_SPAN: 900,
  RAW_HTML: 880,
  AUTOLINK: 870,
  /** 插件行内规则默认值 */
  PLUGIN_INLINE: 850,
  ESCAPE: 840,
  ENTITY: 830,
  LINK_BRACKET: 820,
  EMPHASIS: 810,
  TEXT: 100,
} as const;
