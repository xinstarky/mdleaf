import { visit } from '../ast/visit.js';
import { gfmTables } from './gfm-tables.js';

export { gfmTables };

import type {
  InlinePostProcess,
  Plugin,
  RenderContext,
  Renderer,
  Transform,
} from '../plugin/types.js';
import type { HtmlBlock, ListItem, LiteralNode, Node, ParentNode, Text } from '../types/node.js';

export interface GfmOptions {
  /** `| 表格 |` 扩展 */
  tables?: boolean;
  /**
   * 删除线档位：
   * - `'double'`（默认，等同 `true`）：只认 `~~x~~`。用户文档里的 `~1~`、`a~b~c`
   *   不会静默变删除线，这是既有对外承诺，**不翻转**。
   * - `'gfm'`：对齐上游 cmark-gfm——单波浪号 `~x~` 也成对（官方语料 extensions #17/#18 的口径）。
   * - `false`：关掉该扩展。
   *
   * 两种档位都拒绝长度大于 2 的波浪号游程成对（`~~~three~~~` 恒为字面），
   * 那是规范行为而不是产品政策，见 `DelimiterRule.maxCount`。
   */
  strikethrough?: boolean | 'double' | 'gfm';
  /** `- [x] 任务` */
  tasklist?: boolean;
  /** 裸 URL / 邮箱自动链接 */
  autolink?: boolean;
  /** Disallowed Raw HTML：把九种危险原始标签的 `<` 转义掉 */
  tagfilter?: boolean;
}

/* ---------------- 删除线 ---------------- */

const strikeRenderer: Renderer = (node, ctx) =>
  `<del${ctx.attrs(node, 'del')}>${ctx.renderChildren(node as ParentNode)}</del>`;

/** 删除线规则的两种档位；`maxCount: 2` 是共用的规范约束 */
function strikePlugin(mode: 'double' | 'gfm'): Plugin {
  return {
    name: mode === 'gfm' ? 'gfm-strikethrough-gfm' : 'gfm-strikethrough',
    delimiterRules: [
      {
        name: 'strikethrough',
        char: '~',
        order: 10,
        matchLength: 'equal',
        minCount: mode === 'gfm' ? 1 : 2,
        maxCount: 2,
        nodeType: () => 'delete',
      },
    ],
    renderers: { delete: strikeRenderer },
  };
}

/** 默认档位：只认 `~~ ~~` */
export const gfmStrike: Plugin = strikePlugin('double');

/**
 * 上游 cmark-gfm 档位：单波浪号也成对。
 * 官方语料的 `strikethrough` 标签映射到它——语料本身就是单波浪号口径，
 * 用它才能保证「跑测通过」等价于「行为对齐上游」，而不是靠放宽比对凑数字。
 */
export const gfmStrikeGfm: Plugin = strikePlugin('gfm');

/* ---------------- Disallowed Raw HTML（tagfilter） ---------------- */

/**
 * GFM「Disallowed Raw HTML」扩展：原始 HTML 里这九个标签的 `<` 改写成 `&lt;`。
 * 选这九个的理由是它们会吞掉后续内容或以作者身份执行（`<script>`、`<style>`、`<xmp>`、
 * `<iframe>`、`<noembed>`、`<noframes>`、`<textarea>`、`<title>`、`<plaintext>`）。
 *
 * 作用面严格限定在**原始 HTML 节点**（`htmlBlock` / `htmlInline`）：
 * 代码 span 与代码块里的 `<script>` 本来就是字面文本，不属于这条规则。
 * 大小写不敏感（`<XMP>` 同样被拦，spec 例 #652 就给了两种写法）；
 * 标签名后必须紧跟空白、`/` 或 `>`，否则 `<scriptx>` 这类普通词不该被误伤。
 */
const DISALLOWED_RE =
  /<(title|textarea|style|xmp|iframe|noembed|noframes|script|plaintext)(?=[\s/>])/giu;

/**
 * 只在原始 HTML 被放行时才改写。
 * `html: 'escape'` 下内核已经把 `<` 转义成 `&lt;`，再动节点文本会得到 `&amp;lt;`，
 * 那是把既有正确行为改坏；所以这里按渲染模式分流，默认处理器的输出逐字节不变。
 */
function filterRawHtml(value: string, ctx: RenderContext): string {
  return ctx.options.html === 'allow' ? value.replace(DISALLOWED_RE, '&lt;$1') : value;
}

export const gfmTagfilter: Plugin = {
  name: 'gfm-tagfilter',
  renderers: {
    htmlBlock: (node, ctx) => ctx.rawHtml(filterRawHtml((node as HtmlBlock).value, ctx)),
    htmlInline: (node, ctx) => ctx.rawHtml(filterRawHtml((node as LiteralNode).value, ctx)),
  },
};

/* ---------------- 任务列表 ---------------- */

const TASK_RE = /^\[([ xX])\][ \t]/;

const tasklistTransform: Transform = (tree) => {
  visit(tree, (node) => {
    if (node.type !== 'listItem') return;
    const item = node as ListItem;
    const paragraph = (item as ParentNode).children[0];
    if (paragraph === undefined || paragraph.type !== 'paragraph') return;

    const lead = (paragraph as ParentNode).children[0] as Text | undefined;
    if (lead === undefined || lead.type !== 'text') return;
    const match = TASK_RE.exec(lead.value);
    if (match === null) return;

    item.checked = match[1] !== ' ';
    const consumed = match[0].length;
    const rest = lead.value.slice(consumed);
    const start = lead.position.start;
    lead.position = {
      start: {
        line: start.line,
        column: start.column + consumed,
        offset: start.offset + consumed,
      },
      end: lead.position.end,
    };
    if (rest === '') (paragraph as ParentNode).children.shift();
    else lead.value = rest;
  });
};

export const gfmTasklist: Plugin = { name: 'gfm-tasklist', transforms: [tasklistTransform] };

/* ---------------- 裸 URL 自动链接 ---------------- */

// 协议前缀必须位于词边界：`xhttps://…` 不是裸链接。
// 第一个捕获组保存边界字符，第二个捕获组才是 URL。
// ftp 必须在列：sanitize/policy.ts 早就放行了 ftp:// 协议，
// 预设却不生成它会让白名单里出现一个内核永远用不到的条目（GFM 例 #628）。
// 同一份白名单里 `tel` 是**有意放行给手写链接**（`[联系](tel:+86…)`）的，预设从不生成裸 `tel:`；
// A 组若要收紧 tel，要改的是 sanitize/policy.ts，不在本文件的职责里。
const HTTP_RE = /(^|[^\p{L}\p{N}_])((?:https?|ftp):\/\/[^\s<]+)/gu;
const WWW_RE = /(^|[^\p{L}\p{N}_])(www\.[^\s<]+)/gu;

/**
 * 邮箱本体。两处细节都来自 extensions 例 #19，而不是规范正文：
 *
 * 1. **首字符必须是字母或数字**。cmark 的 `scan_email()` 在入口处只做
 *    `isalnum(first)` 判定；本地球部分仍允许 `.!#$%&'*+/=?^_{|}~-`。
 *    少了这条，`…pokemon.com/beedrill@pokemon.com` 里的斜杠会被当成本地部分吃掉，
 *    产出 `mailto:/beedrill@pokemon.com` 这种畸形目标（审查员点名的「坏 URL 输出」）。
 * 2. 域名部分要求至少一个点且末段是字母数字，`a.w@b.c` 这类极短形态照样成链。
 */
const EMAIL_BODY =
  "[A-Za-z0-9][A-Za-z0-9.!#$%&'*+/=?^_{|}~-]*@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+";

/**
 * `mailto:` 形态**不吞路径**：上游把 `mailto:` 之后交给 `scan_email()`，
 * 而邮箱语法里没有 `/`，所以例 #19 期望 `mailto:a@b.com/` 与 `mailto:a@b.com/message`
 * 只链到 `mailto:a@b.com`，斜杠与其后的文字留在正文。
 * 原先的 `mailto:[^\s<]+` 会把 `/message` 整段吸进目标，生成 `mailto:a@b.com/message`
 * 这种上游不会产出的地址。
 */
const MAILTO_RE = new RegExp(`(^|[^\\p{L}\\p{N}_])(mailto:${EMAIL_BODY})`, 'gu');
const EMAIL_RE = new RegExp(EMAIL_BODY, 'g');

/**
 * `HTTP_RE` 识别的显式 scheme。www 形态补出的 `http` 与邮箱形态的 `mailto` 不在这里，
 * 由测试侧并集。仅用于「预设生成集合 ⊆ 消毒白名单」的双向断言，`index.ts` 不导出它。
 */
export const AUTOLINK_SCHEMES = ['http', 'https', 'ftp'] as const;

/**
 * GFM 要求剥掉尾部标点，否则「访问 https://example.com。」会把句号算进 URL。
 * 括号不在这里：它按配对情况单独处理，见 trimUrl。
 */
const TRAILING = '?!.,:;*_~’”"\'';
const TRAILING_CODES = new Set<number>([...TRAILING].map((char) => char.charCodeAt(0)));
const CODE_OPEN_PAREN = 40;
const CODE_CLOSE_PAREN = 41;

/**
 * URL **末尾**出现 `&字母序列;` 时，GFM 认为那是紧接着的实体引用而不是 URL 的一部分，
 * 链接要断在 `&` 之前（GFM 例 #626：`…?q=commonmark&hl;` 断在 `commonmark`）。
 *
 * 只在末尾触发：上游 `autolink_delim()` 的 `case ';'` 是先看末字符是不是 `;`，
 * 是才回头找 `&字母串`。早先的实现拿 `/&[A-Za-z][A-Za-z0-9]*;/` 在整串里找**第一个**，
 * 于是 `https://e.com/a?x=1&y;z=2` 被截成 `?x=1`——查询串中段的 `;` 属于 URL 自身。
 * `&hl=en`（没有分号）两种口径都不受影响。
 */
const ENTITY_TAIL = /&[A-Za-z][A-Za-z0-9]*;/u;

type UrlKind = 'url' | 'www' | 'mailto' | 'email';

interface Found {
  readonly start: number;
  readonly end: number;
  readonly url: string;
  readonly kind: UrlKind;
}

function destinationOf(found: Found): string {
  if (found.kind === 'email') return `mailto:${found.url}`;
  if (found.kind === 'www') return `http://${found.url}`;
  return found.url;
}

/**
 * 收尾裁剪：先按实体引用截断，再剥尾部标点。
 *
 * 括号**不是**"遇到未配对就截断"——GFM 只在尾部多余右括号时剥掉它，括号内部原样保留：
 *   `www.google.com/search?q=(business))+ok`  → 整串都是 URL（例 #625）
 *   `(Visit https://…?q=Markup+(business))`   → 只剥掉最外面那个 `)`（例 #628）
 * 早先的实现从头部扫到第一个未配对 `)` 就切断，把搜索链接里常见的形态截成了两半。
 *
 * **与上游的一处有意差异**：上游 `autolink_delim()` 只回退多余的右括号，不剥末尾的左括号；
 * 这里连末尾的 `(` 一起剥（`见 http://a.com/（` 这类中文括号场景，留一个孤立 `(` 在
 * href 里比把它当正文更糟）。两份官方语料都没有该形态的判例，所以它属于产品取舍而非规范对齐，
 * 若要严格贴上游，删掉下面 `code === CODE_OPEN_PAREN` 分支即可（本文件唯一影响点）。
 */
function trimUrl(text: string, start: number, end: number): number {
  let cursor = end;
  const candidate = text.slice(start, cursor);
  const entity = ENTITY_TAIL.exec(candidate);
  const entityText = entity?.[0] ?? '';
  // 末字符不是 `;` 就不算实体引用尾巴，中段出现的 &…; 属于 URL 自身
  if (
    entity !== null &&
    entity.index > 0 &&
    entity.index + entityText.length === candidate.length
  ) {
    cursor = start + entity.index;
  }

  // 括号计数只在截断后算一次，之后随游标退回增量维护，整体仍是线性
  let opens = 0;
  let closes = 0;
  for (let i = start; i < cursor; i++) {
    const code = text.charCodeAt(i);
    if (code === CODE_OPEN_PAREN) opens += 1;
    else if (code === CODE_CLOSE_PAREN) closes += 1;
  }

  for (;;) {
    if (cursor <= start) break;
    const code = text.charCodeAt(cursor - 1);
    if (code === CODE_CLOSE_PAREN) {
      // 右括号多于左括号才剥，剥掉的是那个没有配对的外层括号
      if (closes > opens) {
        closes -= 1;
        cursor -= 1;
        continue;
      }
      break;
    }
    if (code === CODE_OPEN_PAREN) {
      opens -= 1;
      cursor -= 1;
      continue;
    }
    if (TRAILING_CODES.has(code)) {
      cursor -= 1;
      continue;
    }
    break;
  }
  return cursor;
}

/**
 * GFM 对"主机名要不要含点"的分歧：带显式 scheme 的 URL **不要求**含点，
 * 只有 `www.` 形态要求含点。之前对两者统一按整个 URL 数点，
 * 把 `http://localhost:3000/api`、`http://inlines`、`http://myserver/docs` 全判成不成链。
 */
function hostPart(url: string): string {
  const withoutScheme = url.includes('://') ? url.slice(url.indexOf('://') + 3) : url;
  const end = withoutScheme.search(/[/?#\\]/u);
  return end < 0 ? withoutScheme : withoutScheme.slice(0, end);
}

function hostAllowed(url: string, kind: UrlKind): boolean {
  // url / mailto：有显式 scheme。注意这里与 spec.txt 正文有出入——正文说 url 形态也要
  // 跟一个 valid domain（至少一个点），但 extensions.txt #19 里 cmark 自己把
  // `http://inlines` 链化了。语料是验收基准，所以显式 scheme 不要求含点。
  if (kind === 'url' || kind === 'mailto' || kind === 'email') return true;
  // www 形态：spec.txt:9204-9209 要求 `www.` 之后跟一个 valid domain。
  // **这里比上游实现更严**：cmark 的 `check_domain()` 从第 2 个字符开始数点，
  // 把 `www.` 自带的那个点也计入，所以 `www.example` 在 cmark 里照样成链；
  // 本实现先剥掉 `www.` 前缀再数，要求域名自身含点。
  // 两份官方语料都没有 `www.` + 无点主机这一形态的判例（例 #19 只给了 `www.github.com`
  // 与 `www.xxx.yyy._zzz`），所以取保守口径：宁可少链一个，也不把 `www.example`
  // 这种缩写写法变成外链。
  // 同一句规范里的 "no underscores in last two segments" 尚未实现，仍登记在
  // tooling/test-utils/fixtures/gfm-exclusions.json 的 autolink-scheme-and-host-rules 组，
  // 判例是例 #19 的 `www.xxx.yyy._zzz` / `www.xxx._yyy.zzz`（S5 收口）。
  const withoutPrefix = url.slice(4);
  const host = hostPart(withoutPrefix);
  return host.includes('.');
}

function findCandidates(text: string): Found[] {
  const found: Found[] = [];

  const collect = (pattern: RegExp, kind: UrlKind): void => {
    pattern.lastIndex = 0;
    let match = pattern.exec(text);
    while (match !== null) {
      const prefix = match[1] ?? '';
      const raw = match[2] ?? match[0];
      const start = (match.index ?? 0) + prefix.length;
      const end = trimUrl(text, start, start + raw.length);
      const url = text.slice(start, end);
      // 邮箱后面紧跟 `-` 或 `_` 时整条不成链（GFM 例 #631：`a.b-c_d@a.b-`）。
      // 这两个字符属于邮箱字符集，说明扫描停在了一个非法结尾上，而不是"标点该剥掉"。
      // mailto 形态与裸邮箱形态共用这条否决：上游两者都走同一个 scan_email()，
      // 所以 `mailto:a@b.com-` 同样整条留在正文，而不是链到 `mailto:a@b.com` 再补一个减号。
      const emailShape = kind === 'email' || kind === 'mailto';
      const followedByEmailPunct =
        emailShape && (text.charAt(end) === '-' || text.charAt(end) === '_');
      if (url !== '' && !followedByEmailPunct && hostAllowed(url, kind)) {
        found.push({ start, end, url, kind });
      }
      match = pattern.exec(text);
    }
  };

  collect(HTTP_RE, 'url');
  collect(WWW_RE, 'www');
  collect(MAILTO_RE, 'mailto');
  collect(EMAIL_RE, 'email');

  found.sort((a, b) => a.start - b.start || b.end - a.end);
  const kept: Found[] = [];
  let tail = -1;
  for (const item of found) {
    if (item.start < tail) continue;
    kept.push(item);
    tail = item.end;
  }
  return kept;
}

const autolinkPostProcess: InlinePostProcess = (node, ctx) => {
  if (node.type !== 'text') return;

  // 链接与图片标签内部不再二次生成链接；标题、表格单元格里的文本同样可以自动链接
  const ancestors = ctx.ancestors();
  if (ancestors.some((ancestor) => ancestor.type === 'link' || ancestor.type === 'image')) return;
  const parent = ancestors.at(-1);
  if (parent === undefined) return;

  const value = (node as Text).value;
  if (!/[:@]|www\./.test(value)) return;

  const candidates = findCandidates(value);
  if (candidates.length === 0) return;

  const siblings = (parent as ParentNode).children;
  const at = siblings.indexOf(node);
  if (at < 0) return;

  const base = node.position.start.offset;
  const replacements: Node[] = [];
  let cursor = 0;
  for (const item of candidates) {
    if (item.start > cursor)
      replacements.push(makeText(value.slice(cursor, item.start), base + cursor, ctx));
    const label = makeText(item.url, base + item.start, ctx);
    replacements.push(
      ctx.createNode('link', {
        destination: destinationOf(item),
        title: '',
        children: [label],
        position: { start: label.position.start, end: label.position.end },
      }),
    );
    cursor = item.end;
  }
  if (cursor < value.length) replacements.push(makeText(value.slice(cursor), base + cursor, ctx));

  // 不用 splice(at, 1, ...replacements)：大量自动链接展开为参数会爆调用栈
  const tail = siblings.slice(at + 1);
  siblings.length = at;
  for (const item of replacements) siblings.push(item);
  for (const item of tail) siblings.push(item);
};

function makeText(value: string, offset: number, ctx: Parameters<InlinePostProcess>[1]): Node {
  return ctx.createNode('text', {
    value,
    position: { start: ctx.pointAt(offset), end: ctx.pointAt(offset + value.length) },
  });
}

export const gfmAutolink: Plugin = {
  name: 'gfm-autolink-literal',
  inlinePostProcess: [autolinkPostProcess],
};

/** GFM 常用扩展：表格、删除线、任务列表、裸 URL 自动链接 */
export function gfm(options: GfmOptions = {}): Plugin[] {
  const {
    tables = true,
    strikethrough = 'double',
    tasklist = true,
    autolink = true,
    tagfilter = true,
  } = options;
  const plugins: Plugin[] = [];
  if (tables) plugins.push(gfmTables);
  // `strikethrough: true` 与 `'double'` 同义，保持既有调用方不变
  if (strikethrough === 'gfm') plugins.push(gfmStrikeGfm);
  else if (strikethrough) plugins.push(gfmStrike);
  if (tasklist) plugins.push(gfmTasklist);
  if (autolink) plugins.push(gfmAutolink);
  if (tagfilter) plugins.push(gfmTagfilter);
  return plugins;
}
