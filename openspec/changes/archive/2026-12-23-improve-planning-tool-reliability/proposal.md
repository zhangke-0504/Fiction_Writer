## Why

显式规划取材工具的离线复现发现，可选归因元数据能使包含有效写入的整批调用在执行前失败，规划答案还可能继承不适用的旧候选，独立事实与重复证据也会被混淆。较长的单条发现因读取工具的参数上限而无法读回，提交后的归因观察器还可能跨 Markdown 块误记。需要修复工具自身的数据契约与 Skill 指引，同时保留 Agent 自主选择调查和写作步骤的能力。

## What Changes

- 放宽写入工具中可选 `taskFindings` 元数据的输入容错。无效归因不影响其他有效操作的保存，正文、操作和 revision 约束保持不变。
- 修正规划报告工具对本次答案资格、已存发现和重复证据的区分，保留同一来源段落支持的独立事实，并让每个发现 ID 带回自己的来源分类。
- 提高 `read_task_report` 自身的发现读取上限，使单条已接受发现能够在既有上下文预算内读回。保留现有发现和 citation 内容结构，不调整全局模型预算。
- 让提交后的可选归因观察按 Markdown 块判断短句和来源链接的对应关系。
- 调整 `generate-novel` Skill 对先交可用事实、核对相邻来源片段及合并成熟写入的建议。所有建议均保留 Agent 对派工、调查、等待和写入节奏的判断权。
- 不改通用 Agent 循环、模型请求、任务调度、共享预算、超时、交接策略或写入审批流程。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `background-agent-harness`：明确规划报告与发现工具的逐点资格、证据区分和可读回行为，并确保可选成稿归因不阻断有效写入。

## Impact

涉及 `electron/agent/book-write-tools.ts`、`task-findings.ts`、`task-planning.ts`、`task-tools.ts`、`skills/generate-novel/SKILL.md` 和对应工具测试。无需新增依赖或模型调用。诊断事件继续只记录现有安全关联字段，不增加作品正文、引用或来源 URL。
