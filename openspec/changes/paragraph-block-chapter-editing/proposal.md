## Why

在长篇小说（如《星锋纪元》）的剧情线修订场景下，主 Agent 即使已通过 `book_get_context` 和 `ActiveBookEvidence` 拿到目标章节全文，仍会陷入长达数十轮的重复读取与检索，迟迟不提交正文修改。根因不在上下文遗忘，而是当前 `book_patch_chapter` 强制要求逐字默写精确 `quote` 锚点并设置了 3 处 / 单段 600 字 / 总计 1200 字 / 不超整章 1/3 的防洗稿硬阈值，同时 `book_search_text` 不返回按章号聚合的命中分布、首次对话也未暴露章节修订工具，导致小范围改写需拆多轮提交、跨段改写易触发 `patch_anchor` / `patch_scope` 失败，且未给章号时 Agent 无法快速锁定主改区间与下游滑动窗口。

## What Changes

- **弃用 `quote` 字数/比例硬限制，引入基于稳定段落号的块替换（`blocks`）**：
  - 在 `book_get_context` 读取章节正文（及 `ActiveBookEvidence` 投影）时提供稳定段落编号 `[P1]..[Pn]`（服务端基于 Markdown 顶层段落解析精确映射 UTF-16 起止偏移与原始分隔符）。
  - 升级 `book_patch_chapter`（兼容或迁移现有调用），支持通过 `{ chapterId, revision, blocks: [{ from, to, replacement }] }` 按闭区间段落号直接替换连续段落（支持单段修改、多段合并/改写、段落删除及从 `[P1]` 到 `[Pn]` 的整章替换），移除 `patchEntryLimit = 3`、`patchFragmentLimit = 600`、`patchTotalLimit = 1200` 及 `oldLength * 3 <= body.length` 限制，保留 `revision` 乐观锁、`DocumentOccupancy` 占用保护与 `EditReviewStore` 审阅 diff。
- **为 `book_search_text` 增加按章号聚合的命中热力分布（`chapterHits`）**：
  - 在扩展搜索（`queries` / `scope`）返回结果中附带全扫描范围内的章节命中计数分布（按 `order` 排序），使作者未指定章号时，Agent 仅凭一次全书检索即可识别高密度核心章区间 `[coreFrom, coreTo]`，并自动推导下游前向核查窗口 `scope: { from: coreTo + 1, to: coreTo + N }`。
- **首屏暴露改稿工具、收紧单页搜索体积并同步 Skill 指引**：
  - 将 `book_patch_chapter` 加入小说会话 `bootstrap` 初始可见工具列表，消除首次写入前的 `tool_search` 冷启动往返。
  - 将 `book_search_text` 单页返回条数收紧为 8 条（保留完整 `chapterHits` 分布），修复 `ActiveBookEvidence` 中搜索摘录挤出已读整章正文与部分命中反向降权的缓存缺陷，并同步更新 `skills/write-chapter/SKILL.md` 与 `skills/story-consistency/SKILL.md`（不在运行时引入状态计数或阻塞式门控）。
- **无窗口 headless 副本验证脚本**：
  - 提供基于《星锋纪元》隔离副本的 live 验证脚本（通过 `electron.launch` 配合 `FW_E2E_SHOW_WINDOW=0` 隐藏窗口及 IPC/RPC 调用驱动，不使用 Computer Use），记录首笔提交延迟、总轮次、重复读取率及预期章节修改结果。

## Capabilities

### New Capabilities
- `paragraph-block-chapter-editing`: 基于服务端确定性段落编号 `[P1]..[Pn]` 与 `revision` 乐观锁的无篇幅上限章节块替换能力，以及支持自动定位主改章与下游窗口的检索命中分布汇总。

### Modified Capabilities
- `novel-writing-workflows`: 放宽已有章节正文修订的片段数量、单段字数与整章占比限制，支持按稳定段落号区间提交单处、多处或整章正文修订；要求搜索结果在适用时提供按章聚合的命中分布以辅助确定局部修订范围。
- `background-agent-harness`: 小说会话初始可见工具集包含章节正文修订工具，`ActiveBookEvidence` 优先保护已读章节正文不被零散搜索摘录驱逐或反向降权，不在主循环中注入只读轮次计数门控或短路拦截。

## Impact

- **核心代码**：
  - `electron/agent/chapter-patch.ts`（段落解析、段落号到 UTF-16 范围映射、多块互不重叠替换逻辑）
  - `electron/agent/book-chapter-tools.ts`（`book_patch_chapter` schema 与执行器更新）
  - `electron/agent/book-read-tools.ts` & `electron/agent/tool-context.ts` & `electron/agent/active-book-evidence.ts`（章节正文段落编号标注、`book_search_text` 章节命中分布统计与预算投影保留）
  - `electron/worker.ts` & `electron/agent/active-context.ts`（`bootstrap` 工具列表调整、工具说明与证据缓存保护）
  - `electron/agent/context-budget.ts`、`electron/agent/loop.ts`、`electron/agent/model.ts`、`electron/diagnostics/contract.ts`（`standard` 输出预算提额至 `32,768`，新增 `output-limit-recovery` `65,536` 档位并保持思考档位不变）
- **测试与验证**：
  - 单元测试：`tests/chapter-patch-body.test.ts`、`tests/book-search.test.ts`、`tests/active-book-evidence.test.ts`
  - Headless 副本实测脚本：`scripts/` 下新增或更新针对《星锋纪元》副本的隐身窗口 RPC 验证脚本（`FW_E2E_SHOW_WINDOW=0`），不触碰生产 `data/` 目录。
