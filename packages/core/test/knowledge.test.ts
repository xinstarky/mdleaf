import { describe, expect, it } from 'vitest';
import { KNOWLEDGE_CONTRACT_VERSION, parseDocumentKnowledge } from '../src/index.js';
import knowledgeConformance from './fixtures/knowledge-conformance.json' with { type: 'json' };

describe('canonical document knowledge parser', () => {
  it('遵循同一契约版本的共享一致性语料', () => {
    expect(knowledgeConformance.contractVersion).toBe(KNOWLEDGE_CONTRACT_VERSION);
    for (const testCase of knowledgeConformance.cases) {
      expect(parseDocumentKnowledge(testCase.markdown, testCase.path), testCase.name).toEqual({
        title: testCase.title,
        tags: testCase.tags,
        links: testCase.links,
      });
    }
  });
});
