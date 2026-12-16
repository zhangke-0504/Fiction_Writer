## ADDED Requirements

### Requirement: Expose chapter prose editing in novel session bootstrap without runtime loop gating

绑定小说的会话启动时，初始可见工具集（`bootstrap`）SHALL 直接包含章节正文修订工具 `book_patch_chapter`（与 `book_get_context`、`book_apply_changes`、`book_generate_chapter`、`web_fetch` 同级），使 Agent 读完目标章节后无需额外执行 `tool_search` 即可直接提交正文修订。同时，`ActiveBookEvidence` SHALL 优先保留已通过 `book_get_context` 读取的完整章节正文（不被 `book_search_text` 零散搜索摘录淘汰，也不因单条搜索预览命中而降权），不在主循环中注入只读轮次计数门控或短路拦截。

#### Scenario: Edit a chapter immediately after reading without tool discovery round-trip

- **WHEN** 作者在绑定小说的会话中要求修改已有章节剧情，Agent 在首轮读取目标章节后准备动笔
- **THEN** `book_patch_chapter` 已在初始工具列表中直接可用，Agent 可在紧接着的下一轮直接调用该工具提交修改，无需先调用 `tool_search`

#### Scenario: Retain full chapter reads across subsequent scoped searches

- **WHEN** Agent 已通过 `book_get_context` 读完目标章节全文，随后调用 `book_search_text` 检索邻近章节关联线索
- **THEN** `ActiveBookEvidence` 优先保留完整章节段落编号正文，不被零散搜索摘录驱逐或反向降权，且不施加阻塞式阶段锁定

### Requirement: Scale main-agent output budget for high-effort paragraph-block edits without mutating thinking level

主 Agent 常规轮次（`standard`）的输出预算目标 SHALL 提升至 `32,768`（仍受模型实际 `maxOutputTokens` 与配置上限取较小值约束）；当绑定小说主循环触发 `output_limit` 恢复重放时，恢复轮 SHALL 使用 `output-limit-recovery` 预算目标（`65,536`，同样受模型上限约束）并严格保持启动时固定的思考档位，不静默降档或关闭思考。

#### Scenario: Main-agent turn and output-limit recovery expand output allowance while preserving thinking effort

- **WHEN** 绑定小说会话使用高思考档位（如 `high` 或 `max`）在支持 `maxOutputTokens >= 65,536` 的模型上执行多段落改稿，若常规轮次仍触发 `output_limit`
- **THEN** 常规轮次按 `32,768` 分配输出上限，`model.output_limit_recovery` 恢复轮按 `65,536` 分配输出上限，且两次请求的思考档位与映射保持不变
