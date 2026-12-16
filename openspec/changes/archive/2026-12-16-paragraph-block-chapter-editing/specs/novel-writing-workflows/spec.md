## MODIFIED Requirements

### Requirement: Apply explicitly scoped local edits to chapter prose

绑定作品的主 Agent SHALL 能按当前作者的直接或同会话明确承接指令修改已有章节正文；仅讨论、只生成新文或禁止修改旧稿的请求不得扩大成旧文修订。工具接受目标章、当前修订和基于当前快照唯一定位且互不重叠的替换项（支持基于服务端标注段落号的块区间 `blocks` 替换，并兼容显式精确文本替换）；不再限制单次修改块数量、单块字符数或整章修改占比上限。失败时本次同章修改不部分提交；成功使用共享写入、取消、版本保护、审阅 diff 和通知规则。无需登记 `part`、单独已读证明、额外模型裁决或人工确认。含歧义、旧版本或范围不适用时不修改原稿；通用资料写入不替代正文修订。

#### Scenario: Save a precise edit without an approval model

- **WHEN** 当前作者请求改某一处正文，修订工具提交正确当前修订及唯一段落区间或唯一锚点
- **THEN** 只修改该片段，返回实际新修订及回执，不再通过语义模型同意才能写入

#### Scenario: Move two non-overlapping parts in one chapter

- **WHEN** 明确的段落调整通过一次同章提交两处确定、非重叠修改
- **THEN** 验证均成立时一次保存；任一目标含糊、越界、冲突或取消时本次同章修改零提交，两处不可部分修改

#### Scenario: Save multi-block or full-chapter prose revisions in one call

- **WHEN** 当前作者请求调整某章多处关联情节或重写该章，修订工具提交正确当前 `revision` 及合法互不重叠的段落区间 `blocks`
- **THEN** 工具一次验证并保存全部改动，返回实际新 `revision` 及回执，不再因超过 3 处、600/1200 字符或整章 1/3 占比而拒绝

#### Scenario: An old quote is not permission to overwrite

- **WHEN** 作者只讨论插入方案，或改稿指令中的修订已被新保存替代
- **THEN** 不修改旧稿，分别体现只读结果或确定性冲突；不存在审校否决事件或旁路覆盖
