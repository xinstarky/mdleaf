export interface SanitizePolicy {
  /** 标签名 → 允许的属性名；`*` 为所有标签通用的属性 */
  readonly allowedAttributes: ReadonlyMap<string, ReadonlySet<string>>;
  /** 允许的 URL 协议（小写，不含冒号） */
  readonly allowedProtocols: ReadonlySet<string>;
}

/** 插件或调用方对默认策略的**增量放行**（只加不减）。 */
export interface SanitizeContribution {
  attributes?: Record<string, string[]>;
  protocols?: string[];
}

const DEFAULT_ATTRIBUTES: Record<string, string[]> = {
  '*': ['id', 'class', 'title', 'lang', 'dir', 'role'],
};

/**
 * URL 协议白名单。逐条理由，避免被当成"少写了一个"随手补或随手删：
 * - `http` / `https` / `mailto`：GFM 预设的裸链接与邮箱识别会生成，也是文档里最常见的写法；
 * - `ftp`：GFM 自动链接确实会生成 `ftp://…`（spec 例 #628），`presets/gfm.ts` 的
 *   `AUTOLINK_SCHEMES` 与之一一对应，有测试双向钉住；
 * - `tel`：**有意只放行给手写链接**（`[联系](tel:+86…)`），gfm 预设从不生成裸 `tel:`；
 *   要收紧或扩容就改这一行，同时改 `packages/core/test/gfm.test.ts` 里
 *   「预设生成的协议与消毒白名单双向一致」用例中的 `notGenerated` 清单。
 */
const DEFAULT_PROTOCOLS: string[] = ['http', 'https', 'mailto', 'tel', 'ftp'];

export function createPolicy(contributions: readonly SanitizeContribution[]): SanitizePolicy {
  const attributes = new Map<string, Set<string>>();
  const protocols = new Set<string>(DEFAULT_PROTOCOLS);

  const addAttributes = (source: Record<string, string[]>): void => {
    for (const [tag, names] of Object.entries(source)) {
      let set = attributes.get(tag);
      if (!set) {
        set = new Set<string>();
        attributes.set(tag, set);
      }
      for (const name of names) set.add(name.toLowerCase());
    }
  };

  addAttributes(DEFAULT_ATTRIBUTES);
  for (const contribution of contributions) {
    if (contribution.attributes) addAttributes(contribution.attributes);
    if (contribution.protocols) {
      for (const protocol of contribution.protocols) protocols.add(protocol.toLowerCase());
    }
  }

  return { allowedAttributes: attributes, allowedProtocols: protocols };
}

export const DEFAULT_POLICY: SanitizePolicy = createPolicy([]);

export function isAttributeAllowed(policy: SanitizePolicy, tag: string, name: string): boolean {
  const lowerTag = tag.toLowerCase();
  const lowerName = name.toLowerCase();
  return (
    policy.allowedAttributes.get(lowerTag)?.has(lowerName) === true ||
    policy.allowedAttributes.get('*')?.has(lowerName) === true
  );
}
