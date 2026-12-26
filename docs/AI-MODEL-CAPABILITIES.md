# AI 模型思考能力表

思考控件与请求字段分两层处理：

- `apps/editor/src/ai/ai-model-capabilities.ts`：按 provider adapter 选择声明式能力表，描述静态已知型号支持的方言、档位、默认值、关闭方式、预算下限和温度策略。
- `apps/editor/src/ai/ai-reasoning.ts`：把能力描述转换为各服务商协议字段，并处理 OpenRouter `/models` 与 Ollama `/api/show` 的动态能力发现。

动态发现优先于静态表。`providerFromConfig` 根据规范化服务来源选择 adapter；能力表按数组顺序取第一条匹配规则，因此更具体的型号必须放在通用代际规则之前。

## 增加或调整型号

1. 先确认服务商官方协议属于现有方言，避免为名称新增特殊分支。
2. 在对应 provider 的能力表中加入或调整声明式规则，不在 UI 或请求发送代码里追加型号正则。
3. 若出现新协议字段，再扩展 `ReasoningDialect` 与 `buildReasoningRequest`，并为旧方言保持兼容。
4. 在 `apps/editor/test/ai/ai-reasoning.test.ts` 增加档位、默认值、关闭状态和最终字段断言。
5. 运行动态发现测试，确保显式元数据仍覆盖静态回退。

未知型号不猜测参数：已知服务商与自定义来源回退为无思考能力的 `*-unsupported`，不会发送思考字段。OpenRouter 的通用回退与动态发现分别由其 adapter 明确处理。
