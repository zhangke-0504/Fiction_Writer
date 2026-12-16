# Paragraph Block Chapter Editing Specification

## Purpose

规范基于稳定段落编号的章节块替换编辑、无篇幅上限修订校验，以及支持自动锚定核心章节与下游滑动窗口的按章检索命中分布。

## Requirements

### Requirement: Deterministic paragraph numbering for chapter prose reads

当只读工具返回章节正文（包括完整读取与分页读取）时，系统 SHALL 为该章 Markdown 正文中的顶层段落块提供从 `1` 开始连续递增的稳定段落编号（如 `[P1]`、`[P2]`），并将该编号与精确 UTF-16 起止偏移及当前 `revision` 绑定。编号仅作为读取视图与投影展示的定位标注，MUST NOT 写入磁盘 Markdown 文件或改变正文 `revision` 哈希。

#### Scenario: Present numbered paragraphs when reading a chapter

- **WHEN** Agent 调用 `book_get_context` 读取某章正文，且该章包含 5 个由空行分隔的段落
- **THEN** 返回的正文阅读视图与 `ActiveBookEvidence` 投影按出现顺序标注 `[P1]` 至 `[P5]`，磁盘原文与 `revision` 保持原样

#### Scenario: Preserve consistent paragraph indices across paginated chapter reads

- **WHEN** 某章正文较长并按 `offset` 分页读取第二页
- **THEN** 第二页中的段落编号延续整章顶层段落序（而非从 `[P1]` 重新计数），使段落号与整章快照一一对应

### Requirement: Paragraph-block replacement without hunk count or character-length caps

章节定点修订工具 `book_patch_chapter` SHALL 支持通过 `{ chapterId, revision, blocks }` 提交基于段落号闭区间 `[from, to]` 的块替换，且不再施加旧版 `patchEntryLimit = 3`、`patchFragmentLimit = 600`、`patchTotalLimit = 1200` 或 `oldLength * 3 <= body.length` 等片段数量与字数占比上限。同一批次中的多个替换块必须按段落区间互不重叠（`prev.to < next.from`），`1 <= from <= to <= totalParagraphs`。`replacement` 为空字符串或仅空白时删除对应段落区间并自动收整相邻分隔符；`from = 1` 且 `to = totalParagraphs` 时允许替换整章正文。

#### Scenario: Replace multiple non-contiguous paragraph blocks in one commit

- **WHEN** Agent 在同一章一次提交 5 个互不重叠的段落区间替换（总改动字数超过 2,500 字）并提供正确的当前 `revision`
- **THEN** 工具在同一次调用中完成验证并原子写入新正文，返回新的 `revision` 与提交回执，未选中的段落与原有换行风格保持原样

#### Scenario: Replace an entire chapter via `[1, totalParagraphs]`

- **WHEN** 作者要求大改某章情节，Agent 提交 `blocks: [{ from: 1, to: N, replacement }]`（其中 `N` 为该章总段落数）且 `revision` 匹配
- **THEN** 工具不再因超出整章 1/3 占比或单段 600 字而拒绝，正常提交新正文并进入 `EditReviewStore` 审阅 diff

#### Scenario: Reject overlapping or out-of-range paragraph blocks atomically

- **WHEN** 同一批 `blocks` 中存在区间交叠（如 `[3, 5]` 与 `[5, 7]`）、`from > to`、`to > totalParagraphs` 或 `revision` 已过期
- **THEN** 工具拒绝整批提交并保留原稿零改动，返回明确的结构化失败原因（`patch_anchor`、`patch_scope` 或 `conflict`）

### Requirement: Chapter-aggregated hit distribution in full-book search

当 `book_search_text` 执行扩展搜索时，返回结果 SHALL 包含扫描范围内的按章号聚合命中分布 `chapterHits`（列出有命中的章节 `id`、章号 `order` 及命中次数 `count`），即使匹配总数超过单页 `matches` 上限（8 条）也应完整统计已扫描文档的分布。Agent 在作者未提供明确章号时 SHALL 能依据 `chapterHits` 锁定核心主改章区间 `[coreFrom, coreTo]`，并在提交核心章修订后自动构造下游前向核查窗口 `scope: { from: coreTo + 1, to: coreTo + W }`。

#### Scenario: Locate core chapters without explicit chapter numbers from the author

- **WHEN** 作者仅描述剧情事件而未给出章号，Agent 调用 `book_search_text`（不传 `scope`）搜索多个关键词且全书总命中超过 20 条
- **THEN** 返回结果除首屏 `matches` 外还包含完整的 `chapterHits` 分布，Agent 可直接识别高密度命中章区间并优先修改核心章
