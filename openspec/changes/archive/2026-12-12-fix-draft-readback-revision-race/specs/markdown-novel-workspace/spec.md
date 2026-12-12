## MODIFIED Requirements

### Requirement: Revision-aware Markdown body drafts

作品简介、章节正文、全书大纲、主体说明和伏笔说明 SHALL 支持在源码及分屏模式显式保存，并通过当前文档的修订检查提交。应用生命周期内切换文档或页面 SHALL 保留每份未保存草稿。收到后台或外部修改后的同一文档时，干净视图 SHALL 刷新。已有草稿时 SHALL 保留草稿并提示冲突，提供复制草稿和重载磁盘版本的操作，阻止以旧修订覆盖文件。打开的文档被删除时，应用 SHALL 保留可复制的草稿，且不得通过正文保存重建已删除文件。

正文保存、属性保存或章节排序完成后，应用 SHALL 只在确认同一文档已由本次操作提交、草稿的基线修订和正文与该项提交所依据的版本一致、且有效读回匹配该项提交修订与预期正文时，清除已保存的正文草稿或更新其基线。属性保存和排序 SHALL 保留未提交的正文草稿。正文保存期间产生的后续输入 SHALL 保留为草稿，确认本次提交后 SHALL 以其提交修订和正文作为新草稿基线。条件无法确认时，应用 SHALL 保留草稿和原基线，并按当前磁盘修订显示保存或冲突状态。应用 MUST NOT 用已被较新结果取代的读回改变草稿或当前视图，也不得自动换用外部修订重试旧输入。

#### Scenario: Switch documents without committing a synopsis, outline, or description

- **WHEN** 作者修改简介、大纲、主体说明或伏笔说明，在显式保存前切到其他文档或返回书库，再重新打开原信息
- **THEN** 该文档仍显示自己的未保存草稿，磁盘保持上一次保存的正文

#### Scenario: Preserve a draft when a document changes or is deleted

- **WHEN** 作者已有任一类 Markdown 正文草稿，后台或外部编辑器更新该文档，或应用收到该文档的删除通知
- **THEN** 更新时保留草稿并提示冲突，作者可复制或重载。删除时提供复制草稿的操作，文件保持删除状态

#### Scenario: Preserve an asset description when external metadata changes before readback

- **WHEN** 作者有未保存的主体或伏笔说明，成功保存属性后，外部编辑器在应用读回前只改同一文件的属性
- **THEN** 磁盘保留外部修订，说明草稿和原基线保留，应用提示冲突，可复制草稿且无法用旧基线保存

#### Scenario: Preserve submitted and continued text when a body save reads back an external revision

- **WHEN** 正文保存已经提交，外部编辑器随后写入同一文件，应用读回外部修订，无论作者在保存期间是否继续输入
- **THEN** 应用保留当前草稿文字及原基线，显示冲突，磁盘保留外部修订

#### Scenario: Reconcile body drafts after confirming the saved revision

- **WHEN** 正文保存完成并确认读回匹配本次提交，作者可能已在保存期间继续输入
- **THEN** 应用清除与已提交正文相同的草稿，或保留后续输入并以确认的修订和正文更新草稿基线，作者可以继续保存

#### Scenario: Preserve a chapter draft without a reorder commit based on that draft

- **WHEN** 作者排序时打开的章节有未保存草稿，批次未写入当前章，或排序所依据的该章版本已经包含草稿基线之后的外部更改
- **THEN** 应用保留草稿和原基线，当前磁盘修订与该基线不同时提示冲突

#### Scenario: Reconcile a chapter draft with a confirmed reorder commit

- **WHEN** 作者排序时打开的章节有未保存草稿，排序基于该草稿的原版本提交该章且有效读回匹配提交
- **THEN** 应用更新草稿基线，保留草稿字句，作者可以另行保存正文

#### Scenario: Preserve a newer read result when a save readback arrives late

- **WHEN** 保存后的读回已读取本次提交的文件，但其响应晚于工作区已接受的同一文档较新外部修订
- **THEN** 应用保留较新的文档视图、原草稿基线和冲突提示，晚到的响应无法清除或迁移草稿
