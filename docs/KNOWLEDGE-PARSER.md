# 文档知识解析契约

Mdleaf 的标题、frontmatter 标签、正文内联标签和双链目标由两套运行时代码提取：

- **规范实现**：`packages/core/src/knowledge.ts`，通过 `@mdleaf/core` 供编辑器、浏览器版和 CLI 共用。
- **性能执行器**：`apps/desktop/src-tauri/src/knowledge.rs`，只用于桌面端一次性扫描大量工作区文件。

Rust 版本不是第二套产品语义。两端必须共同满足
`packages/core/test/fixtures/knowledge-conformance.json`，并通过
`KNOWLEDGE_CONTRACT_VERSION` 标记当前契约版本。

## 修改流程

任何会改变标题、标签或双链结果的修改都按以下顺序进行：

1. 先在共享一致性语料中加入最小复现用例，写明规范期望结果。
2. 递增 `packages/core/src/knowledge.ts` 与
   `apps/desktop/src-tauri/src/knowledge.rs` 中的契约版本。
3. 修改规范的 TypeScript 实现，并确认 `parseDocumentKnowledge` 通过全部语料。
4. 再同步 Rust 性能执行器，只追求结果一致和批量扫描性能。
5. 运行：

   ```bash
   pnpm exec vitest run packages/core/test/knowledge.test.ts
   cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml knowledge_parser_matches_shared_frontend_corpus
   ```

没有加入共享语料的新语义不得直接进入任一端实现。后续若核心 AST 能稳定输出知识元数据，
再评估移除 Rust 的独立扫描器，而不是继续扩展第二套正则解析逻辑。
