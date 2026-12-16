## 1. Dynamic Book Read Budget & Tool Page Ceiling

- [x] 1.1 在 `electron/agent/tool-context.ts` 新增 `BookReadBudget` 类型与 `planBookReadBudget(inputTokens?: number)`，按模型输入预算弹性计算 `single`（5,120–16,384）、`batch`（16,384–131,072）、`history`（65,536–262,144）与 `evidenceCap`（`Math.floor(history * 0.75)`），保持小窗口下限向后兼容。
- [x] 1.2 为 `fitBookPage()` 增加可选的 `limit` 参数（默认 `bookReadBudget.single`），并在 `electron/agent/book-read-tools.ts` 及 Harness 工具创建链路中传入基于当前模型输入预算规划的单页上限，避免大窗口下完整章节在进入 `ActiveContext` 前被提前截断。

## 2. ActiveContext Parallel Floor, Retention & ActiveBookEvidence Scaling

- [x] 2.1 在 `electron/agent/active-context.ts` 将 `recentCycleLimit` 从 `4` 提升至 `20`，并在 `ActiveContext.fit()` 中根据当前请求的 `limit` 调用 `planBookReadBudget(limit)` 驱动 `select()` 和 `ActiveBookEvidence` 的预算上限。
- [x] 2.2 在 `electron/agent/active-context.ts` 的 `ActiveContext.select()` 中为最新一轮并发读结果加入单次最低保底配额（`minPerCall = Math.min(12_288, readBudget.single)`），避免并发读取多章时单条被均分压成碎片，同时保证总计不超过 `readBudget.batch` 与剩余 `allowance`。
- [x] 2.3 在 `electron/agent/active-book-evidence.ts` 支持动态历史容量上限（同步 `readBudget.history`），更新 `remember()` 的合并阈值与 LRU 淘汰上限，确保大窗口下多章正文与设定卡不会在 65K 处频繁抖动淘汰。
- [x] 2.4 在 `electron/agent/loop.ts` 修正 `context.compacted` 诊断触发条件，仅在 `stats.removed` 实际增加时上报压缩事件，消除常规读结果投影导致的 `count: 0` 伪压缩日志。

## 3. Unit Tests & Build Validation

- [x] 3.1 更新并扩充 `tests/active-book-evidence.test.ts` 与相关 Harness 单测：覆盖 `planBookReadBudget` 在小窗口/中窗口/1M 窗口下的档位计算、并发读取 `minPerCall` 保底、超过 4 轮保留近期原生往返、`ActiveBookEvidence` 动态容量与 `context.compacted` 不因普通投影误报。
- [x] 3.2 运行 `npm run typecheck`、`npm test`、`npm run build`、`npx prettier --check`（针对改动文件）与 `openspec validate --all --strict`，确认全部通过。

## 4. Headless Live Verification on 《星锋纪元——测试》

- [x] 4.1 基于《星锋纪元——测试》创建隔离测试副本并启动无头 Electron（`FW_E2E=1`、`FW_E2E_SHOW_WINDOW=0`，不使用 Computer Use），新建 Session 并配置模型 `gemini-4-neon` + 思考强度 `xhigh`，输入目标剧情纠错提示词执行实测。
- [x] 4.2 核验实测日志与改稿结果：确认工具调用轮次与首次写入轮次显著收敛、无 >100 轮只读不写死循环、`context.compacted` 无 `count: 0` 刷屏；确认第 66–68 章改动满足“无限手套留在地球、灭霸侥幸逃走、第 68 章仍追杀灭霸”且零 `[Pn]` 标记残留。
