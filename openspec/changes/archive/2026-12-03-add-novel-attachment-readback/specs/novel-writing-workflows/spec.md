## ADDED Requirements

### Requirement: Use attachment excerpts optionally in whole-novel writing

`generate-novel` SHALL 指导 Agent 按当前卷章和作者目标定向回读所选附件，并将适用的已采用设定按需维护到现有主体、大纲或伏笔。附件原作、本书采用的设定、计划和已发生正文 SHALL 分开理解，遵循作者当前指令与现有披露边界。是否回读、读哪段及何时保存由 Agent 依据当前任务决定；不要求先取材、先保存设定卡或先登记任务才执行其它写作操作。

写章工具 SHALL 接受可选的原文选段引用。取得且纳入预算的选段 SHALL 作为独立参考数据实际出现在适用的写章模型请求中，不能仅携带 ID、文件名或转述，不挤掉已有必需写作材料。引用缺失、变化或因预算未携带 SHALL 与实际已派发区分；不新增拒绝写章、提交或普通资料编辑的规则，不自动附带历史选段，不改动现有写入和回执语义。对作者明确依赖而未取得的证据，Agent SHALL 说明缺口，不声称已依据原文完成。

#### Scenario: Deliver the original excerpt to the later chapter after context projection

- **WHEN** 以附件为参考的整书任务继续到后卷，旧附件结果已被投影或移除，Agent 选用了适用于当前章的原文选段
- **THEN** 选段仍可按原引用取得；适用的真实写章请求带入原文而不仅是目录、文件名或上一轮转述，且不把附件后续情节当成当前章已经发生的事实

#### Scenario: Keep missing or over-budget excerpts from becoming a write gate

- **WHEN** 本次写章调用中的一个可选选段不可读或超过可用预算，但原有写作请求仍可以正常执行
- **THEN** 如实说明该选段未携带，写章与保存仍按现有规则执行，不为附件新增复核、批准或写入门槛

#### Scenario: Draft or save an independent artifact without selecting an attachment

- **WHEN** 会话存在旧附件，但本次写当前章、保存目录或主体时没有选用其原文，历史附件也可能已不可用
- **THEN** 此操作沿现有路径执行，不读附件、不新增登记或验证，也不让其失效影响提交

## MODIFIED Requirements

### Requirement: Durable progress and explicit continuation

整书和长章 SHALL 维护当前作者目标、可定位的剩余工作、实际提交及可用完整片段。可恢复输出触限按有界规则继续；失败、取消或退出保留已经提交内容和可用私有进度。仅打开会话、启动应用或重启 worker 不派发。停止或重启后，作者可在同一会话自然语言明确续写，无需重述或重新激活目标。

续写 SHALL 对照最新 Markdown、当前指令、可用断点及实际提交，跳过仍有效产物。目标或必要依赖已变化时，按当前修订重新取材或报告可定位冲突，不按旧计划覆盖。正式提交与进度更新之间中断时，以现稿和回执（如有）对账，不重复写入。沿用未改变的原始创作方向；新的作者指令优先。附件正文不随续写笔记复制；明确接续同一任务且仍适用时，Agent SHALL 能按原作者消息的持久引用定向回读，不要求重新上传、预登记或在重开时自动读取。

#### Scenario: Resume after chapter three fails and the application restarts

- **WHEN** 前两章已保存且第三章有私有完整片段，随后应用退出，再由作者在同一会话请求继续
- **THEN** 重开本身无派发；续写复用仍有效的片段和准备稿，前两章和目录稳定身份不变，第三章只有完整后才正式提交

#### Scenario: Avoid rewriting a commit made before its checkpoint

- **WHEN** 第三章 Markdown 已提交但在记录进度之前退出
- **THEN** 下一 Run 对账识别第三章已保存且仍有效，从后续缺项推进，而非重放生成或目录创建

#### Scenario: Preserve current author direction and revisions

- **WHEN** 停止后原目标文档变更，作者继续时又明确改变部分创作方向
- **THEN** 按新方向与当前修订处理剩余工作，不覆盖人工改动或把已失效片段当成可续写证据，不因旧任务记录自动回读附件；有新指定来源时以新指令为准

#### Scenario: An application restart preserves a complete fragment without restarting the job

- **WHEN** 第三章某个完整片段已保存到私有断点，随后作者停止任务或应用／worker 退出，且第三章尚未正式提交
- **THEN** 重新启动和打开会话时没有自动模型请求或稿件写入。作者在同一 Session 要求继续后，系统核对目标及来源，复用仍有效的片段，补写剩余部分并提交一份完整第三章。

#### Scenario: Reread the original generation reference after an explicit restart continuation

- **WHEN** 一项以附件为取材依据的整书任务已落盘部分章节，应用重启后作者在同一会话明确继续该项任务，没有重新附加文件
- **THEN** 重开不自动读取旧附件；续接后可按原作者消息所指的 ID 找回适用于剩余工作的原文，不要求注册目标或保证工作笔记存在，仍有效的章节和目录不重做
