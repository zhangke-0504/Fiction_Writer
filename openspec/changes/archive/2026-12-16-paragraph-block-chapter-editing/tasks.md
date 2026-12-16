## 1. 段落编号解析与块替换核心引擎

- [x] 1.1 在 `electron/agent/chapter-patch.ts` 中实现顶层段落切分与编号映射函数（`indexChapterParagraphs` / `formatNumberedChapter`），按双换行分隔符解析 `[P1]..[Pn]` 及精确 UTF-16 `[start, end)` 偏移，并支持按指定 `range` 切片标注对应段号（确保分页读取与整章读取段号一致）。
- [x] 1.2 在 `electron/agent/chapter-patch.ts` 中实现基于段落号闭区间 `{ from, to, replacement }` 的 `patchBodyByBlocks`，移除 `patchEntryLimit = 3`、`patchFragmentLimit = 600`、`patchTotalLimit = 1200` 与 `oldLength * 3 <= body.length` 限制；校验区间合法性（`1 <= from <= to <= totalParagraphs`）与互不重叠（`prev.to < next.from`），处理整段删除时的分隔符收整，并自动剥离 `replacement` 中意外携带的 `[P\d+]` 前缀。
- [x] 1.3 更新 `electron/agent/book-chapter-tools.ts` 中 `book_patch_chapter` 的 JSON Schema 与执行逻辑，主推 `blocks: [{ from, to, replacement }]`（同时保留无长度限制的 `edits` 向后兼容），并更新工具描述以明确支持单段微调、多段联动修改及 `[1, N]` 整章替换。

## 2. 章节阅读视图标注与全书搜索命中热力分布

- [x] 2.1 更新 `electron/agent/book-read-tools.ts` 与 `electron/agent/active-book-evidence.ts`，在返回章节正文与投影已读原文时展示稳定段落号 `[P1]..[Pn]`，同时确保底层磁盘读取、字数统计与 `revision` 计算不受标注影响。
- [x] 2.2 在 `electron/agent/book-read-tools.ts` 的 `searchBookExcerpts` 中统计完整扫描范围内各命中章节的命中次数，按章号 `order` 升序输出 `chapterHits: [{ id, order, count }]`。
- [x] 2.3 更新 `electron/agent/tool-context.ts` 的 `projectSearchPage`，确保 `chapterHits` 作为轻量化定位元数据在单页结果预算裁剪时优先保留。

## 3. 首屏工具暴露、证据缓存保护与 Skill 同步

- [x] 3.1 更新 `electron/worker.ts`、`skills/write-chapter/SKILL.md` 与 `skills/story-consistency/SKILL.md`，将 `book_patch_chapter` 加入小说会话 `bootstrap` 初始可见工具列表，收紧 `book_search_text` 单页返回条数为 8 条，并同步段落块修订与 `chapterHits` 定位工作流说明（不在运行时引入状态计数门控或拦截）。
- [x] 3.2 修复 `electron/agent/active-book-evidence.ts`、`electron/agent/active-context.ts` 与 `electron/agent/tool-context.ts` 中的缓存淘汰与排序缺陷，使 `book_get_context` 整章正文不被 `book_search_text` 摘录驱逐或反向降权，并适配小说会话历史保留容量。
- [x] 3.3 提升主循环 `standard` 输出目标至 `32,768` 并为 `output_limit` 恢复轮新增 `output-limit-recovery`（`65,536`）预算目标（均受模型 `maxOutputTokens` 上限约束，严格保持所选思考档位不变）。

## 4. 单元测试与《星锋纪元》隐身窗口副本验证

- [x] 4.1 更新并扩充 `tests/chapter-patch-body.test.ts`、`tests/book-search.test.ts` 与 `tests/active-book-evidence.test.ts`，覆盖多段落块替换、全章 `[1, N]` 替换、删除段分隔符收整、交叠/越界拒绝、分页段号一致性及 `chapterHits` 聚合统计。
- [x] 4.2 编写 `scripts/verify-paragraph-block-edit.ts`（通过 `npx tsx` 运行），实现生产《星锋纪元》目录指纹保护、隔离副本复制、隐藏窗口 Electron（`FW_E2E=1`, `FW_E2E_SHOW_WINDOW=0`）RPC 驱动（不使用 Computer Use），分别验证“带章号提示”与“纯剧情描述无章号”两种场景的首笔提交延迟、轮次与修改前后 diff。
- [x] 4.3 运行 `npm run typecheck`、`npm test` 及隐身窗口《星锋纪元》副本实测，验证回归通过并确认源书库零修改。
