## ADDED Requirements

### Requirement: Apply complete Chinese prose references to chapter generation

Writer SHALL 随包提供试写采用的五份中文章节写作指南全文及许可。在从单章、多章或整书调用写章工具时，起草、续写、插入和明确重写 SHALL 共用同一套可进入实际章稿请求的完整指南。作者当前指令、章节范围、真实前后文、已存风格和正文格式 SHALL 优先。参考不适用时不得为了模仿示例而添加正文外的引子、解释、评分或不获授权的改稿。指南 SHALL 非阻塞；资源不可用或完整文本不适配已有预算时使用短 Skill，不能挤出原请求已纳入的事实资料或降低原输出预算。不增加模型往返、Harness 策略、审批或写入条件，不改 Humanizer。

#### Scenario: Draft or rewrite a chapter with full prose guidance

- **WHEN** 作者要求起草、续写、插入或重写当前章，写章请求有预算容纳五份指南
- **THEN** 实际章稿请求包含完整指南、适用说明和当前写作边界；既有提交方式与修改范围不变

#### Scenario: A small writing budget keeps author context intact

- **WHEN** 原写章请求可派发，但五份指南全文放不下
- **THEN** 用短 Skill 正常派发，原先带入的写作上下文和输出预算不变；派发证据不把短指令当作全文

### Requirement: Guide authored chapter edits without additional model requests

Writer 的写章 Skill 与精确补丁工具 SHALL 指导主 Agent 在作者明确要求文句修改时参考同章原文、保留叙述声音和前后衔接，只在指定片段写替换文本。词句、事实、格式或段间空白的精确修正不能顺带改写其它正文。精确补丁 SHALL 保持现有参数、修订保护和直接提交，不增加后续改稿、审校或润色调用。

#### Scenario: Improve only the author-selected passage

- **WHEN** 作者要求把现有章节一个片段写得更自然，Agent 用当前修订和唯一原文提交替换
- **THEN** 只修改指定片段，保存与回执直接返回；不因应用写法建议改动其余文字或调用其它模型

### Requirement: Verify full prose delivery for the author-approved trial

本次文笔改造的两条正式验收 SHALL 使用同一份作者原附件、原始提示与 `AuKeys_DeepSeek`，保留既有 Harness。第一条路径 SHALL 先独立得到非空大纲、主体、伏笔、至少 50 条目录且零正文，再在同一书和会话按第二条作者指令写完准备范围内的全部章节。第二条路径 SHALL 在另一本空书从一次整书请求生成恰好 50 条目录和 50 篇正文。不得把样本、计划、追加催写或回归夹具替代本次完整流程。

#### Scenario: Inspect real saves, not just a completion message

- **WHEN** 两条验收使用真实供应商和官方取材要求运行
- **THEN** 核对非空保存件、最终修订和写入回执，区分实际指南派发、官方页面派发、已存引用和第三方页面；任一阻塞或未写完须如实记录，不改 Harness 修复
