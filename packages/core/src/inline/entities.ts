// biome-ignore-all format: 实体表按语义分组，保持紧凑更易读
import { isAsciiAlpha, isAsciiAlphanumeric } from '../source/chars.js';

const CODE_AMP = 38;
const CODE_HASH = 35;
const CODE_SEMICOLON = 59;
const CODE_LOWER_X = 120;
const CODE_UPPER_X = 88;

/**
 * 常用 HTML5 命名实体。
 * 完整实体表体积可观（两千多个），不在内核里内置；
 * 需要时用插件的 `sanitize` 之外的 `entities` 扩展点补齐。
 */
const NAMED: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0',
  iexcl: '¡', cent: '¢', pound: '£', curren: '¤', yen: '¥', brvbar: '¦',
  sect: '§', uml: '¨', copy: '©', ordf: 'ª', laquo: '«', not: '¬',
  shy: '\u00ad', reg: '®', macr: '¯', deg: '°', plusmn: '±', sup2: '²',
  sup3: '³', acute: '´', micro: 'µ', para: '¶', middot: '·', cedil: '¸',
  sup1: '¹', ordm: 'º', raquo: '»', frac14: '¼', frac12: '½', frac34: '¾',
  iquest: '¿', times: '×', divide: '÷',
  Agrave: 'À', Aacute: 'Á', Acirc: 'Â', Atilde: 'Ã', Auml: 'Ä', Aring: 'Å',
  AElig: 'Æ', Ccedil: 'Ç', Egrave: 'È', Eacute: 'É', Ecirc: 'Ê', Euml: 'Ë',
  Igrave: 'Ì', Iacute: 'Í', Icirc: 'Î', Iuml: 'Ï', ETH: 'Ð', Ntilde: 'Ñ',
  Ograve: 'Ò', Oacute: 'Ó', Ocirc: 'Ô', Otilde: 'Õ', Ouml: 'Ö', Oslash: 'Ø',
  Ugrave: 'Ù', Uacute: 'Ú', Ucirc: 'Û', Uuml: 'Ü', Yacute: 'Ý', THORN: 'Þ',
  szlig: 'ß', agrave: 'à', aacute: 'á', acirc: 'â', atilde: 'ã', auml: 'ä',
  aring: 'å', aelig: 'æ', ccedil: 'ç', egrave: 'è', eacute: 'é', ecirc: 'ê',
  euml: 'ë', igrave: 'ì', iacute: 'í', icirc: 'î', iuml: 'ï', eth: 'ð',
  ntilde: 'ñ', ograve: 'ò', oacute: 'ó', ocirc: 'ô', otilde: 'õ', ouml: 'ö',
  oslash: 'ø', ugrave: 'ù', uacute: 'ú', ucirc: 'û', uuml: 'ü', yacute: 'ý',
  thorn: 'þ', yuml: 'ÿ', OElig: 'Œ', oelig: 'œ', Scaron: 'Š', scaron: 'š',
  Yuml: 'Ÿ', fnof: 'ƒ', circ: 'ˆ', tilde: '˜',
  Alpha: 'Α', Beta: 'Β', Gamma: 'Γ', Delta: 'Δ', Epsilon: 'Ε', Zeta: 'Ζ',
  Eta: 'Η', Theta: 'Θ', Iota: 'Ι', Kappa: 'Κ', Lambda: 'Λ', Mu: 'Μ',
  Nu: 'Ν', Xi: 'Ξ', Omicron: 'Ο', Pi: 'Π', Rho: 'Ρ', Sigma: 'Σ', Tau: 'Τ',
  Upsilon: 'Υ', Phi: 'Φ', Chi: 'Χ', Psi: 'Ψ', Omega: 'Ω',
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', zeta: 'ζ',
  eta: 'η', theta: 'θ', iota: 'ι', kappa: 'κ', lambda: 'λ', mu: 'μ',
  nu: 'ν', xi: 'ξ', omicron: 'ο', pi: 'π', rho: 'ρ', sigmaf: 'ς',
  sigma: 'σ', tau: 'τ', upsilon: 'υ', phi: 'φ', chi: 'χ', psi: 'ψ',
  omega: 'ω', thetasym: 'ϑ', upsih: 'ϒ', piv: 'ϖ',
  ensp: '\u2002', emsp: '\u2003', thinsp: '\u2009', zwnj: '\u200c',
  zwj: '\u200d', lrm: '\u200e', rlm: '\u200f',
  ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', sbquo: '‚',
  ldquo: '“', rdquo: '”', bdquo: '„', dagger: '†', Dagger: '‡',
  bull: '•', hellip: '…', permil: '‰', prime: '′', Prime: '″',
  lsaquo: '‹', rsaquo: '›', oline: '‾', frasl: '⁄', euro: '€',
  trade: '™', larr: '←', uarr: '↑', rarr: '→', darr: '↓', harr: '↔',
  crarr: '↵', lArr: '⇐', uArr: '⇑', rArr: '⇒', dArr: '⇓', hArr: '⇔',
  forall: '∀', part: '∂', exist: '∃', empty: '∅', nabla: '∇', isin: '∈',
  notin: '∉', ni: '∋', prod: '∏', sum: '∑', minus: '−', lowast: '∗',
  radic: '√', prop: '∝', infin: '∞', ang: '∠', and: '∧', or: '∨',
  cap: '∩', cup: '∪', int: '∫', there4: '∴', sim: '∼', cong: '≅',
  asymp: '≈', ne: '≠', equiv: '≡', le: '≤', ge: '≥', sub: '⊂',
  sup: '⊃', nsub: '⊄', sube: '⊆', supe: '⊇', oplus: '⊕', otimes: '⊗',
  perp: '⊥', sdot: '⋅', lceil: '⌈', rceil: '⌉', lfloor: '⌊',
  rfloor: '⌋', lang: '〈', rang: '〉', loz: '◊', spades: '♠',
  clubs: '♣', hearts: '♥', diams: '♦',
  Dcaron: 'Ď', dcaron: 'ď', ngE: '≧̸', ClockwiseContourIntegral: '∲',
  DifferentialD: 'ⅆ', HilbertSpace: 'ℋ',
};

interface DecodedEntity {
  readonly value: string;
  /** 实体在文本中的结束下标（不含） */
  readonly end: number;
}

/**
 * 解析 `&name;` / `&#123;` / `&#x1F;`。
 * 不合法或未知的实体返回 null，由调用方按字面输出。
 */
export function decodeEntity(text: string, pos: number): DecodedEntity | null {
  if (text.charCodeAt(pos) !== CODE_AMP) return null;
  let cursor = pos + 1;

  if (text.charCodeAt(cursor) === CODE_HASH) {
    cursor += 1;
    const hex = text.charCodeAt(cursor) === CODE_LOWER_X || text.charCodeAt(cursor) === CODE_UPPER_X;
    if (hex) cursor += 1;
    const start = cursor;
    // CommonMark §2.5：十进制引用是 1–7 位数字、十六进制是 1–6 位数字。
    // 位数上限属于文法本身，超过上限就不是字符引用（规范例 #28 把 &#87654321; 判为字面），
    // 而不是「先按任意位数取值再判值域」。带前导零的 8 位数因此也按字面输出。
    const maxDigits = hex ? 6 : 7;
    let value = 0;
    while (cursor < text.length && cursor - start < maxDigits) {
      const code = text.charCodeAt(cursor);
      const digit = hex ? hexDigit(code) : code >= 48 && code <= 57 ? code - 48 : -1;
      if (digit < 0) break;
      value = value * (hex ? 16 : 10) + digit;
      cursor += 1;
    }
    if (cursor === start || text.charCodeAt(cursor) !== CODE_SEMICOLON) return null;
    // 位数合法但码点非法（0、代理区、超过 U+10FFFF）时替换为 U+FFFD（CommonMark §2.5）
    const invalid = value === 0 || value > 0x10ffff || (value >= 0xd800 && value <= 0xdfff);
    return {
      value: invalid ? '\uFFFD' : String.fromCodePoint(value),
      end: cursor + 1,
    };
  }

  const start = cursor;
  if (!isAsciiAlpha(text.charCodeAt(cursor))) return null;
  while (cursor < text.length && isAsciiAlphanumeric(text.charCodeAt(cursor))) cursor += 1;
  if (text.charCodeAt(cursor) !== CODE_SEMICOLON) return null;

  // 必须用 hasOwn 判断：`&constructor;` / `&toString;` 这类名字会命中 Object.prototype，
  // 直接把函数值当实体文本返回并在后续处理中崩溃
  const name = text.slice(start, cursor);
  if (!Object.hasOwn(NAMED, name)) return null;
  const mapped = NAMED[name];
  if (mapped === undefined) return null;
  return { value: mapped, end: cursor + 1 };
}

function hexDigit(code: number): number {
  if (code >= 48 && code <= 57) return code - 48;
  if (code >= 97 && code <= 102) return code - 87;
  if (code >= 65 && code <= 70) return code - 55;
  return -1;
}
