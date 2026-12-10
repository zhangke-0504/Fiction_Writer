# Inline Writing Completion Specification

## Purpose

规范小说编辑区的行内续写、每部小说使用的模型配置，以及建议的接受与取消。作者可根据光标附近的正文获取短建议，并沿用稿件的撤销与显式保存流程。

## Requirements

### Requirement: Opt-in inline writing completion

Writer SHALL 在「常规」设置中提供开启或关闭自动续写的开关，沿用现有自动续写偏好。缺少可识别的已保存偏好时，Writer SHALL 默认开启自动续写并显示为勾选。已开启续写且当前小说的续写模型配置可用时，全书大纲、已有主体的说明、已有伏笔的说明和章节正文 SHALL 在源码和分屏模式的可编辑区域提供该功能。

#### Scenario: Show the default completion setting

- **WHEN** 用户没有已保存的自动续写偏好，或已保存的值无法识别，并打开「常规」
- **THEN** 自动续写开关显示为勾选

#### Scenario: Restore an existing completion setting

- **WHEN** 用户已有明确保存为开启或关闭的自动续写偏好，并打开「常规」
- **THEN** 自动续写开关恢复已保存的选择，包括关闭

#### Scenario: Edit with completion disabled or unavailable

- **WHEN** 自动续写关闭、当前小说无可用的续写模型配置，或当前仅显示 Markdown 预览或只读正文
- **THEN** Writer 不为该编辑状态发出续写请求，并保留原有的编辑、保存及预览行为

### Requirement: Restore the last session model for each novel

Writer SHALL 按小说 ID 在本机记住作者离开编辑页前最后使用的 Session 所确认的接入及模型行 ID。作者打开具有有效记忆模型的已保存 Session、在其中明确改选模型，或首次发送确认其模型时，Writer SHALL 同步记录该目标。仅打开已有有效选择的 Session 即计入，不要求发送。因原模型失效、切换接入或缺少记忆而显示的默认项 MUST NOT 仅因显示就改写续写记录；作者明确选择该目标或成功启动使用它的 Run 后才可计入。关闭 Harness 侧栏、打开历史、打开未保存的草稿、返回书库、进设置及退出应用 SHALL 保留本书最近的有效记录。旧配置 ID 对应迁移出的原模型行。

每次进入小说编辑页，Writer SHALL 恢复该书最后记录的实际模型作为本次访问的续写目标；模型行仍存在且所属配置当前启用时才可请求。缺少记录时 SHALL 等待作者在本书使用具有已确认模型的 Session，再用其模型初始化本次访问。若进入时记住的目标暂不可用，Writer SHALL 暂停，直到原目标恢复可用，或作者通过在本书已保存会话明确选择模型或接受新的会话 Run 确认当前目标。续写 MUST NOT 使用其他小说的选择、当前接入首项或同名模型自动回退。本次访问已初始化的续写目标在访问内保持不变；作者此后使用其他 Session 或模型更新的是下次访问的记忆。当前目标失效时 SHALL 暂停发请求；原目标恢复可用时 SHALL 恢复使用它。

#### Scenario: Restore the last opened session model without sending

- **WHEN** 同一本小说的两个已有 Session 分别选择同一启用配置里的模型 A 和 B，作者最后打开选择 A 的 Session，未改选或发送，随后关闭侧栏并离开小说编辑页
- **THEN** 重新进入该小说后，自动续写使用 A，即使 Harness 侧栏保持关闭
- **AND** 该次访问打开选择 B 的 Session 时，当前续写仍使用 A，下次进入才恢复 B

#### Scenario: Retain each novel's model after quitting

- **WHEN** 作者在两部小说中分别使用选中不同模型的 Session，在其中一部打开历史或未保存草稿后退出应用，再启动并打开两部小说
- **THEN** 两部小说分别恢复各自最后确认的有效模型

#### Scenario: Initialize completion from the first confirmed session model

- **WHEN** 作者进入一部无续写记录的小说，其他小说已有模型记录，当前书会话中只显示首项回退，然后作者使用当前书一个有有效记忆的已保存 Session 或明确选择模型
- **THEN** 首项回退不触发续写；后一次操作可以初始化本次访问，使用该 Session 确认的模型
- **AND** 该目标在本次访问中失效时，续写暂停，不会自动改用其他已保存模型

#### Scenario: Pause completion when the remembered connection is inactive

- **WHEN** 已初始化的续写模型属于接入 A，作者启用有同名模型的接入 B，打开只显示回退项的既有会话，再启用 A
- **THEN** A 停用时不为该小说发送续写请求，不覆盖原记录；A 重新启用且原行还在时恢复原目标

### Requirement: Cursor-local transient suggestions

Writer SHALL 在实际输入结束并短暂停顿后，于聚焦、可编辑且仅有一个折叠光标的正文中请求短续写。中文等输入法处于组合或候选确认期间，Writer SHALL 等待组合完成后再请求。发给续写模型的稿件上下文 SHALL 限于当前编辑缓冲中光标两侧的有界正文，包含已输入但尚未保存的文字。该请求 SHALL 以单次文本生成为限，不携带其他文档、作品记忆、Harness 对话或工具。

有效建议 SHALL 以淡色文字显示在光标位置。接受前，建议 SHALL 仅出现在编辑侧的行内提示中，正文缓冲、字数、复制内容、Markdown 预览及保存内容均以实际输入为准。

#### Scenario: Continue from unsaved text in the middle of a document

- **WHEN** 作者在正文中间输入文字并停顿，所选模型返回短建议
- **THEN** 请求使用当时光标前后有界的正文，包括未保存文字，建议在光标处淡色显示，原有后文保持原样
- **AND** 编辑草稿、字数、复制文本、分屏预览和磁盘正文均不包含该建议

#### Scenario: Wait for the input method

- **WHEN** 作者以输入法组合文字，并使用键盘操作候选字
- **THEN** Writer 让输入法处理候选操作，并从组合提交后的实际文字安排续写请求

### Requirement: Accept or dismiss the current suggestion

在有效建议仍对应当前文档、编辑缓冲及光标时，作者 SHALL 能按 Tab 接受建议。接受 SHALL 将建议插入光标位置，保留现有后文，并形成一次可独立撤销的普通草稿改动，由作者显式保存。该改动 SHALL 随普通作者草稿处理。无有效建议时，Tab SHALL 保持原有行为。用于键盘焦点遍历的 Tab 操作及编辑器的 Tab 焦点模式 SHALL 优先保留其焦点行为。

Writer SHALL 支持按 Esc 忽略当前建议或取消当前请求。继续输入、开始输入法组合、移动光标或改变选区、失焦、切换文档或 Markdown 模式、进入只读状态、后台替换正文，以及关闭功能或当前续写配置变更、失效时，Writer SHALL 清除已失效建议、取消尚未完成的相关工作，并拒绝显示晚到的旧建议。取消 SHALL 从编辑器传递到后台模型请求。续写失败或超时 SHALL 静默结束该次续写，作者可照常编辑。

#### Scenario: Accept, undo and save a suggestion

- **WHEN** 作者在普通编辑模式下按 Tab 接受仍有效的建议
- **THEN** Writer 将建议插入当前光标，更新草稿和分屏预览，且普通撤销可单独移除该次插入
- **AND** 建议的插入按现有显式保存流程提交，不产生 Harness 待审改动

#### Scenario: Preserve keyboard focus navigation

- **WHEN** 没有有效建议，作者处于编辑器 Tab 焦点模式，或者作者使用向后遍历焦点的 Shift+Tab
- **THEN** Writer 保留对应的原有键盘行为

#### Scenario: Discard a late or unavailable suggestion

- **WHEN** 请求未完成时，作者按 Esc、继续写作、跳转至其他位置或文档，或者对应正文从后台重新加载
- **THEN** Writer 取消已失效的请求并丢弃其晚到结果，作者可照常继续编辑
- **AND** 模型超时或请求失败时，Writer 继续接受输入且不显示续写建议
