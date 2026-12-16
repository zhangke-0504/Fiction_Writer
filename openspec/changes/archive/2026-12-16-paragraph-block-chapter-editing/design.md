## Context

在长篇小说（如《星锋纪元》）的剧情线修订任务中，当前 `dev` 主干（基线 `0a9de55`）存在显著的“读多写少 / 首笔写入延迟”瓶颈：
1. **写操作门槛过高**：`electron/agent/chapter-patch.ts` 对 `book_patch_chapter` 施加了 4 道硬限制（`patchEntryLimit = 3`、`patchFragmentLimit = 600`、`patchTotalLimit = 1200`、`oldLength * 3 <= body.length`），并要求模型逐字默写 UTF-16 `quote` 锚点。涉及同章 4+ 处关联改动或大段改写时，单次调用必触发 `patch_scope` 失败；而 `book_generate_chapter(mode='replace')` 触发后台二次流式写章且提示词限制其仅用于明确重写。
2. **无章号输入时缺乏全局命中分布**：`electron/agent/book-read-tools.ts` 的 `book_search_text` 仅返回单页最多 20 条局部切片，不返回按章号聚合的命中热力分布。当作者仅描述事件（如“瓦坎达决战后无限手套留在地球”）而不给章号时，模型无法一眼识别高密度主改章区间 `[coreFrom, coreTo]`，导致向后检索无边界扩散至 180+ 章。
3. **首屏工具冷启动与缓存淘汰反噬**：`electron/worker.ts` 中 `bootstrap` 未包含 `book_patch_chapter`；同时 `ActiveBookEvidence` 将大量搜索摘录与整章正文混在同一缓存池并按“最大文档优先淘汰”，且对原生窗口中仅出现单条搜索命中的章节反向降权，导致读完目标章后只要再搜下游就会把刚读完的整章踢出缓存，迫使模型反复重读。

## Goals / Non-Goals

- **Goals**：
  1. 彻底移除 `book_patch_chapter` 的 hunk 数量（3 处）、单段字符（600）、总字符（1200）及整章 1/3 占比限制。
  2. 建立确定性的**顶层段落编号 `[P1]..[Pn]`** 映射机制：读章时服务端标注段号，改稿时模型传 `{ from, to, replacement }` 段落闭区间，服务端精确定位 UTF-16 起止边界并保留未动段落字节与换行风格。
  3. 为 `book_search_text` 增加全扫描 `chapterHits`（按章聚合命中次数），使 Agent 无需作者提供章号即可自动算出主改章 `[coreFrom, coreTo]` 与下游滑动核查窗口 `scope: { from: coreTo + 1, to: coreTo + W }`。
  4. 将 `book_patch_chapter` 纳入小说会话 `bootstrap` 首屏工具集，收紧 `book_search_text` 单页返回条数为 8 条，修复 `ActiveBookEvidence` 的缓存淘汰与排序缺陷，并同步更新 `skills/write-chapter/SKILL.md` 与 `skills/story-consistency/SKILL.md`（不引入运行时状态计数或流程门控）。
  5. 提供基于《星锋纪元》隔离副本的隐身窗口（`FW_E2E_SHOW_WINDOW=0`）RPC 自动化验证脚本，验证不依赖 Computer Use。
- **Non-Goals**：
  - 不引入阻塞式状态机门控、强制审批流或额外语义审校 LLM 调用（严格遵守 `novel-writing-workflows` 规范）。
  - 不改动磁盘 Markdown 文件格式，不在落盘文件中写入 `[P1]` 等临时标注。
  - 不修改生产 `data/library/` 下的原始《星锋纪元》数据。

## Decisions

### Decision 1: 顶层段落切分与 `[P1]..[Pn]` 映射规则（`electron/agent/chapter-patch.ts`）
- **做法**：复用项目已有的 `@lezer/markdown`（或确定性双换行块边界扫描），将章内 `body` 解析为有序的顶层块列表 `ParagraphBlock[]`（含 `index`（1-based）、`start`、`end` UTF-16 偏移）。
  - 块与块之间的分隔符（如 `\n\n` 或 `\r\n\r\n`）保留在块间隙中；替换 `[from, to]` 时，替换范围覆盖 `blocks[from - 1].start` 到 `blocks[to - 1].end`。
  - 若 `replacement.trim()` 为空（整段删除），同时吞并一侧冗余分隔符，避免留下连续 4 个换行；若替换多个区间，按 `from` 升序校验互不重叠（`prev.to < next.from`）并从单份快照一次拼接。
  - 保留原有 `quote` 字段作为可选向后兼容路径（同样移除长度与条数限制），优先使用 `blocks`。
- **为什么选段落号而非字符下标 `range`**：LLM 无法可靠心算数千字的 UTF-16 偏移，偏 1 个字符即会劈断句子；而段落号由服务端在 `book_get_context` 和 `ActiveBookEvidence` 输出时直接贴在每段开头（例如 `[P1] 瓦坎达的硝烟尚未散尽……`），模型只需读编号即可 100% 精确命中。
- **分页一致性**：当 `book_get_context` 带 `offset > 0` 读取章节局部时，依然基于完整 `doc.body` 计算段落号，确保分页片段中的 `[P14]` 与整章 `[P14]` 完全一致。

### Decision 2: `book_search_text` 增加 `chapterHits` 全扫描分布（`electron/agent/book-read-tools.ts`）
- **做法**：在 `searchBookExcerpts` 遍历 `candidates` 时，对每份命中文档记录 `{ id, order, count }`（按 `order` 升序排列），挂载到 `BookSearchPage.chapterHits`（上限如前 60 个命中章，足够覆盖任何剧情簇）。
- **预算投影保护（`electron/agent/tool-context.ts`）**：`projectSearchPage` 在裁剪单页结果时，将 `chapterHits` 视作轻量元数据优先保留（与 `search` 元数据同级），避免因 20 条 `matches` 占满 `readResultBudget.single`（2048 tokens）而被裁掉。
- **工作流引导（`electron/worker.ts`）**：更新工具提示词，明确指导：当作者未给章号时，先用组合关键词全书搜索，根据 `chapterHits` 峰值簇锁定 `[coreFrom, coreTo]`，**立即提交核心章修订**，再用 `scope: { from: coreTo + 1, to: coreTo + 10 }` 向后滑动核查；若连续数章无实质状态依赖则收敛停止。

### Decision 3: 首屏工具暴露、证据缓存保护与 Skill 同步（`electron/worker.ts`、`electron/agent/active-book-evidence.ts`、`skills/`）
- **做法**：
  1. `electron/worker.ts` 的 `bootstrap` 数组中加入 `'book_patch_chapter'`。
  2. `ActiveBookEvidence` 区分 `book_get_context` 正文读取与 `book_search_text` 搜索摘录：缓存超限时优先淘汰较旧的搜索摘录而非整章正文，投影排序也优先保留正文读取而不因单条搜索预览命中将其降权；不加入只读轮次计数提示或重复读短路拦截，避免工程化手段约束 Harness 自主决策。
  3. 收紧 `book_search_text` 单页返回条数（`searchPageSize = 8`），完整保留 `chapterHits` 全扫描章节分布；同步更新 `skills/write-chapter/SKILL.md` 与 `skills/story-consistency/SKILL.md`。

### Decision 4: 无 Computer Use 的隐身窗口副本验证方案
- **做法**：参考 `tests/e2e/parallel-novel-research-live.spec.ts` 中已有的 `prepareBook` + `FW_E2E_SHOW_WINDOW: '0'` 架构，在 `scripts/verify-paragraph-block-edit.ts`（`npx tsx` 运行）中：
  1. 校验 `data/library/` 中《星锋纪元》源目录 SHA-256 指纹。
  2. 复制一份独立 `bookId` 副本到 `data/state/paragraph-block-edit-live/<run>/library/`，配置 `profiles.json` 与 `Local State`。
  3. 启动隐藏窗口 Electron（`FW_E2E=1`, `FW_E2E_SHOW_WINDOW=0`, `FW_TEST_ROOT=<isolated>`），通过 Playwright `page.evaluate` 调用 `window.desktop` IPC/RPC（`session.create` → `session.start` → 轮询 `runtime.snapshot`），全程零桌面截图/鼠标键盘模拟。
  4. 分别覆盖两类测试 Prompt：① 带章号提示的 66–68 章剧情调整；② **不带任何章号**的纯剧情描述调整，验证 Agent 自动通过 `chapterHits` 定位 66–68 章并快速完成首笔提交。
  5. 断言源《星锋纪元》指纹完全未变，输出首笔提交耗时、总轮次、重复读取率及修改前后章节 diff。

### Decision 5: 主循环输出预算提额与 `output_limit` 恢复（`context-budget.ts`、`loop.ts`、`model.ts`）
- **做法**：将主 Agent 常规轮次（`standard`）输出目标从 `8,192` 提升至 `32,768`，并在 `model.ts` 与 `context-budget.ts` 中新增 `output-limit-recovery`（`65,536`）目标供 `loop.ts` 在 `output_limit` 恢复重放时使用（均受模型 `maxOutputTokens` 上限约束），同时严格保持用户所选思考档位（如 `high` / `max`）不变，不静默降档或关闭思考。

## Risks / Trade-offs

- **风险 1：段落编号标注干扰模型理解原格式（如误把 `[P1]` 写进 `replacement`）**
  - **缓解**：在 `book_patch_chapter` 参数说明和服务端校验中明确 `replacement` 只需写纯正文；若模型在 `replacement` 行首意外带入 `[P\d+]\s*` 前缀，服务端在写入前自动剥离或提示，避免污染正文字节。
- **风险 2：非标准空行（如单换行分段或 Markdown 标题/分割线）导致段号划分歧义**
  - **缓解**：按双换行（`/\r?\n[ \t]*\r?\n/`）切分顶层连续非空块作为 `[P1]..[Pn]`，每个块均精确记录原始 `[start, end)` 偏移；单换行内部折行属于同一段落块，替换时天然保持完整语义单元。
- **风险 3：放宽整章替换后，模型在只需微调 downstream 章节时输出整章导致耗时增加**
  - **缓解**：在 `book_patch_chapter` 描述中明确推荐“局部改动仅传受影响的最小 `[from, to]` 段落区间，仅当整章结构重写时才传 `[1, N]`”。

## Migration Plan

1. 保持 `book_patch_chapter` 对旧版 `edits: [{ quote, replacement }]` 的兼容解析（同样去除字数与条数限制），新增主推荐字段 `blocks: [{ from, to, replacement }]`，确保现有单元测试平滑过渡并逐步补充新用例。
2. 全量运行 `npm run typecheck`、`npm test` 及隐身窗口《星锋纪元》副本 live 回归验证。
