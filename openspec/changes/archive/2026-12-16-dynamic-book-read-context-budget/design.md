## Context

在长篇小说跨章精修场景（如《星锋纪元》第 66–68 章剧情纠错）的实测中，我们观察到一个反直觉的现象：即使使用上下文窗口高达 1M token 的高推理模型（`gemini-4-neon` + `xhigh`），模型在跨章核对目标章、人物设定卡与下游章节时仍会发起超过 100 次工具调用且迟迟无法落笔。

排查现有 Harness 上下文装配链路（`electron/agent/tool-context.ts`、`electron/agent/active-context.ts`、`electron/agent/active-book-evidence.ts`、`electron/agent/book-read-tools.ts`、`electron/agent/loop.ts`），发现根因并非模型本身“只读不写”，而是 Harness 沿用了面向小窗口模型设计的静态微缩配额与激进淘汰策略：
1. **静态读预算过小**：`bookReadBudget` 硬编码为 `{ single: 5_120, batch: 16_384, history: 65_536 }`，无论当前模型的 `turnBudget.inputTokens` 是 64K 还是 1M，单次派发与历史保留上限完全锁死。
2. **工具执行期提前截断**：`fitBookPage()` 在工具执行时就按 `bookReadBudget.single`（5,120 token）对 `book_get_context` 返回正文做软截断，导致 5,000–7,000 字的完整章节在进入 `ActiveContext` 前就被腰斩为残页。
3. **并发读均分无保底**：`ActiveContext.select()` 将当前轮 `batch` 配额按 `available / remainingRows` 机械均分；模型一次并发读取 6–10 份文档时，每份仅分得 1,600–2,700 token，迫使模型反复续页重读。
4. **近期原生往返过短且证据池上限固定**：`recentCycleLimit = 4` 导致仅经过 4 轮工具调用，先前完整读过的目标章与设定卡即被移出原生往返；而 `ActiveBookEvidence` 的 `evidenceCap` 写死为 `49_152`、内部缓存上限写死为 `65_536`，大窗口模型跨章比对时出现“读后章丢前章、回头再重读”的抖动死循环。
5. **压缩事件误报噪音**：`loop.ts` 在 `stats.removed + stats.reductions` 变化时就上报 `context.compacted`，导致常规读结果投影触发几十次 `count: 0` 的误报压缩日志。

约束条件：
- 严禁在 Harness 层新增流程控制约束（不增加读次数告警、不拦截合法重复读、不引入读写状态机门禁）。
- 不改变工具参数契约、模型输出预算规划（`outputTokens`）或原生工具调用配对语义。
- 对小窗口模型必须保持原有安全底线与硬溢出淘汰机制。

## Goals / Non-Goals

**Goals:**
- 让小说读取工具的单条、单批、历史与短原文复用预算随模型当前请求的 `inputTokens` 动态弹性缩放，释放大窗口模型长文一次读齐、直接落笔的能力。
- 在工具执行期与 `ActiveContext` 派发期对齐单页上限，避免完整章节在进入上下文装配前被过早截断。
- 为最新一轮并发读提供单条最低保底配额，避免并发读取多份文档时所有结果都被压扁为不可用的残片。
- 将近期原生往返保留深度从 4 轮提升至 20 轮，并使 `ActiveBookEvidence` 容量随动态历史预算缩放，消除跨章取材抖动。
- 让 `context.compacted` 诊断事件仅反映真实轮次压缩（`stats.removed` 增加）。
- 通过 `gemini-4-neon` + `xhigh` 在《星锋纪元——测试》独立副本上的无头 Electron 实测验证效果。

**Non-Goals:**
- 不改变非小说普通目录会话的 `readResultBudget`（`{ single: 2_048, batch: 6_144, history: 8_192 }`）与 `taskReportBudget`。
- 不引入 LLM 驱动的历史摘要压缩（如 `pi` / `codex` 的 summary compaction）或额外模型请求。
- 不修改 `book_apply_chapter_patch` 等写入工具的契约或段落替换规则。
- 不在 Harness 中加入任何针对模型思考/读取步数的工程化拦截或提醒。

## Decisions

### 1. 动态预算规划函数 `planBookReadBudget(inputTokens)`

在 `electron/agent/tool-context.ts` 中保留 `bookReadBudget` 常量作为默认下限，同时新增：

```ts
export type BookReadBudget = {
  single: number;
  batch: number;
  history: number;
  evidenceCap: number;
};

export function planBookReadBudget(inputTokens?: number): BookReadBudget {
  const input = typeof inputTokens === 'number' && Number.isFinite(inputTokens) && inputTokens > 0 ? inputTokens : 0;
  const single = Math.min(16_384, Math.max(bookReadBudget.single, Math.floor(input * 0.02)));
  const batch = Math.min(131_072, Math.max(bookReadBudget.batch, Math.floor(input * 0.15)));
  const history = Math.min(262_144, Math.max(bookReadBudget.history, Math.floor(input * 0.30)));
  const evidenceCap = Math.min(Math.floor(history * 0.75), history);
  return { single, batch, history, evidenceCap };
}
```

- **数值验证**：
  - 小窗口（如 64K–128K `inputTokens`）：`single` 5,120、`batch` 16,384–19,200、`history` 65,536、`evidenceCap` 49,152，与既有行为几乎完全一致，保持向后兼容。
  - 中窗口（如 256K `inputTokens`）：`single` 5,120、`batch` 38,400、`history` 76,800、`evidenceCap` 57,600。
  - 1M 大窗口（如 `gemini-4-neon` 约 800K–950K `inputTokens`）：`single` 16,384（可一次装入万字长章）、`batch` 120K–131,072（可同轮装入 8–10 个完整章节）、`history` 240K–262,144、`evidenceCap` 180K–196,608（可稳定保留约 20–25 章与全部人物设定卡）。
- **备选方案与取舍**：
  - 方案 B（仅静态调大常量）在 64K/128K 小窗口模型上会导致历史读配额与总窗口不成比例；方案 C（完全取消读预算上限）违背既有 OpenSpec 中“大窗口仍应有界约束可重读资料”的设计原则。动态按比例缩放并设定上下界（clamp）兼顾了两类窗口。

### 2. 工具执行期 `fitBookPage` 与动态 `single` 上限对齐

`book-read-tools.ts` 在返回单文档/搜索结果时调用 `fitBookPage(name, value, limit?)`。若继续写死 `bookReadBudget.single`（5,120），即使 `ActiveContext` 放宽到 16,384，完整章节仍会在工具返回前被截断。

决策：
- `fitBookPage` 增加可选参数 `limit = bookReadBudget.single`，保持对直接调用该函数的单元测试向后兼容。
- `createBookReadTools`（或工具执行上下文）接收当前模型单页上限（来自 `planBookReadBudget(modelInputLimit).single`，未提供时回退到 `bookReadBudget.single`），在调用 `fitBookPage` 时显式传入。
- 进入 `ActiveContext.fit(limit, ...)` 后，仍会按本次请求实际 `limit` 做二次精确投影，确保绝对不越界。

### 3. 并发读取单次最低保底配额

在 `ActiveContext.select()` 为最新一轮（`!historical`）多个并发读结果分配 `batch` 预算时，当前公式为 `Math.floor(available / Math.max(1, remainingRows))`。

决策：
- 引入 `minPerCall = Math.min(12_288, readBudget.single)`。
- 当 `!historical` 时：
  - 计算均分值 `evenShare = Math.floor(available / Math.max(1, remainingRows))`。
  - 若 `available >= minPerCall`，则 `share = Math.max(evenShare, minPerCall)`；否则 `share = available`。
  - 最终单条配额仍受 `Math.min(cap, share, available)` 约束。
- 效果：在 1M 窗口并发读 12 篇长文时，优先保证前若干篇拿到完整或高完整度正文（至少 12K token），剩余超出单批配额的结果优雅降级为带精确 `rereadRange` 的可回读引用，而不是把 12 篇全部切碎成无法编辑的残片。

### 4. 扩大 `recentCycleLimit` 与动态 `ActiveBookEvidence` 容量

- 将 `electron/agent/active-context.ts` 中的 `recentCycleLimit` 从 `4` 提升为 `20`。由于 `ActiveContext.fit()` 在 `floor.size > limit` 时仍会按完整往返从最旧的 cycle 依次弹出并摘要，小窗口模型不会因此触发上下文溢出。
- `ActiveBookEvidence` 增加动态容量配置（默认 `bookReadBudget.history`，在 `ActiveContext.fit()` 或初始化时更新为 `readBudget.history`），使 `remember()` 的合并判定与 LRU 淘汰阈值均跟随动态 `history` 配额，避免刚存入的章节证据在 65K 处过早淘汰。
- `ActiveContext.fit()` 中 `evidenceCap` 改为使用 `readBudget.evidenceCap`，历史通道剩余额度改为 `readBudget.history - selection.historicalReadEstimate`。

### 5. `context.compacted` 诊断事件去噪

在 `electron/agent/loop.ts` 中，仅在 `stats.removed !== previousRemoved`（即确实发生旧轮次移出压缩）时上报 `context.compacted`（继续携带 `{ count: stats.removed, omittedCount: stats.reductions }` 以保持事件字段结构兼容）。常规读结果投影仍由 `context.projected` 事件完整记录，不再制造 `count: 0` 的伪压缩日志。

### 6. 实测验证方案

在实现与单测通过后，采用无头 Electron 脚本（`FW_E2E=1`、`FW_E2E_SHOW_WINDOW=0`，不启动 Computer Use、不污染生产书库原书）对《星锋纪元——测试》的隔离副本新建 Session，配置模型 `gemini-4-neon` 与思考强度 `xhigh`，输入以下真实作者指令：
> “有个不合理的地方需要纠正，66章必须要把无限手套也留在地球，不然按照灭霸的刚烈性格，哪怕身体状态不好，回到花园也会以生命为代价打出那个响指的。所以这一点需要纠正。 让手套于第66章被留在地球，灭霸侥幸逃走，68依旧会追杀灭霸。这样改动相对较小”

重点核验指标：
1. 工具调用总次数与首次实际写入（`book_apply_chapter_patch` / `book_upsert_document`）出现的轮次，显著消除 >100 轮只读不写死循环。
2. 后台日志中 `model.budget_dispatched`、`context.projected` 与 `context.compacted` 行为符合动态配额预期，无 `count: 0` 伪压缩刷屏。
3. 副本第 66–68 章提交内容严格满足“无限手套留在地球、灭霸侥幸逃走、第 68 章仍追杀灭霸”，且正文零 `[P1]` 段落号标记残留。

## Risks / Trade-offs

- **[Token 消耗适度上升]** → 大窗口模型每轮可携带更多完整章节与历史证据，单次请求输入 token 会高于原先的 65K 上限。缓解：通过上界 clamp（`batch <= 131K`、`history <= 262K`、`evidenceCap <= 196K`）防止无限制膨胀，同时因大幅减少重复取材轮次，整次任务的总 token 消耗与总耗时预期反而下降。
- **[单批超大并发时尾部结果退为引用]** → 引入 `minPerCall` 保底后，当模型在单轮内并发读取极多长章导致总需求超过 `batch` 上限时，尾部调用会更快退为 `deferred` 引用而非每条都分得一小段。缓解：保留准确的 `rereadRange` 与 `nextOffset`，模型拿到前序完整章后可直接推进写作或按需续读尾部章。
- **[既有单测依赖旧静态预算常量]** → 如 `tests/active-book-evidence.test.ts` 中直接断言 `newReadEstimate <= bookReadBudget.batch` 与 `historicalReadEstimate <= bookReadBudget.history`。缓解：根据测试夹具传入的 `limit` 改为对照 `planBookReadBudget(limit)`，同时新增小窗口与大窗口（1M）对照单测覆盖边界行为。
