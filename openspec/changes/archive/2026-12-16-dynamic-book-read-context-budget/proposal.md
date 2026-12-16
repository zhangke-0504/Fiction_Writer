## Why

在长篇小说跨章精修与剧情纠错场景中（例如在《星锋纪元》上使用 `gemini-4-neon` + `xhigh` 思考强度执行跨章修订），模型经常需要一次性或分多轮对照目标章节、设定/角色卡以及下游受影响章节。当前 Harness 对小说读取工具的出站预算被静态硬编码为固定小常数（`bookReadBudget = { single: 5_120, batch: 16_384, history: 65_536 }`），且 `ActiveContext` 仅保留最近 4 轮工具往返（`recentCycleLimit = 4`）、单批并发读取按总配额均分无下限、`ActiveBookEvidence` 上限写死为 `49_152`。

即使在 1M 上下文窗口的大模型上，这种静态微缩预算也会导致：
1. 模型并发读取多章时，每次结果被均分压扁到不足 2,000 token 的残片，被迫翻页重读。
2. 仅经过 4 轮工具调用，刚读过的目标章与设定就被移出近期原生往返，历史证据池在 49K 上限内剧烈抖动淘汰，模型出现“刚看完就忘、边看边丢”的取材死循环，超过 100 轮工具调用仍迟迟无法落笔。
3. 常规读结果投影被混计进 `context.compacted` 事件，导致诊断日志中出现大量 `count: 0` 的误报压缩记录。

我们需要在不引入工程化流程限制（不限制模型读取次数、不拦阻合法重复读取、不增加状态机门禁）的前提下，让小说读取预算与保留窗口按模型实际输入预算动态弹性缩放，释放大窗口模型本身的长文理解与一次取材即落笔的能力。

## What Changes

- **按模型输入窗口动态规划小说读取预算**：新增 `planBookReadBudget(inputTokens)`，根据当前请求的 `turnBudget.inputTokens` 按比例弹性缩放 `single`、`batch`、`history` 及 `ActiveBookEvidence` 的 `evidenceCap`，同时对小窗口或未指定窗口保持原有下限兼容。
- **抬高工具执行期单页软截断上限**：将 `book_get_context` 等小说读取工具在 `fitBookPage` 中的默认单页上限与动态 `single` 上限对齐（或按单页上限传入），避免 5,000–7,000 字的完整章节在进入 `ActiveContext` 之前就被提前腰斩。
- **并发读取单次最低保底配额**：在 `ActiveContext.select()` 为最新一轮并发读结果分配 `batch` 预算时，引入单次最低保底值（`minPerCall = Math.min(12_288, readBudget.single)`），避免模型一次并发读 6–10 篇文档时每篇被平分成无法直接修改的残片。
- **扩大近期原生工具往返与历史证据保留能力**：将 `ActiveContext` 的 `recentCycleLimit` 从 `4` 提升至 `20`，并将动态 `readBudget.history` 传入 `ActiveBookEvidence` 的淘汰上限与投影容量，使大窗口模型在多轮取材中能够稳定同时持有目标章、设定卡与下游关联章。
- **修正 `context.compacted` 诊断触发条件**：仅当发生真实轮次移出（`stats.removed` 增加）时上报 `context.compacted`，避免常规读结果投影造成大量 `count: 0` 的干扰事件。

## Capabilities

### New Capabilities

无（本变更不新增独立能力，全部属于既有 Harness 上下文与读取预算能力的演进）。

### Modified Capabilities

- `background-agent-harness`: 修改“在模型派发前约束可重读工具结果”与“在常规整书请求中主动缩减已结算历史”的预算规划行为，使小说可重读预算（单条、单批、历史与短原文复用容量）随模型实际输入预算动态弹性缩放，并在并发读取时保证单条最小可读保底与更合理的近期往返保留深度。

## Impact

- **核心代码**：`electron/agent/tool-context.ts`、`electron/agent/book-read-tools.ts`、`electron/agent/active-context.ts`、`electron/agent/active-book-evidence.ts`、`electron/agent/loop.ts`。
- **行为兼容性**：不修改工具契约、不新增写入前置校验或流程状态机、不改变模型输出预算计划；对小输入窗口模型保持既有硬下限与溢出安全淘汰机制。
- **测试与验证**：更新/新增 `tests/active-book-evidence.test.ts` 与 `tests/providers.test.ts` 回归测试，并使用 `gemini-4-neon`（`xhigh`）在《星锋纪元——测试》独立副本上执行无头 Electron 实测验证。
