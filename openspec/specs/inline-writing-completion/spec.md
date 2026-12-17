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

Writer SHALL 在本机按小说 ID 保存该书最后确认的接入和模型行 ID，供自动续写使用。作者在已保存的 Session 中明确选择模型，或从 Composer 成功启动使用该模型的 Run 且该模型没有被较新的选择取代时，SHALL 确认该目标。单纯打开 Session、显示回退模型、在未发送的新会话草稿中选择、或仅调整思考等级 MUST NOT 确认新的续写模型。关闭侧栏、返回书库、进入设置及退出应用 SHALL 保留已确认的作品模型；不按 Session 保存续写模型，不因删除某条 Session 清除作品记录。旧配置 ID 对应迁移出的原模型行。

每次进入小说编辑页，Writer SHALL 恢复该书最后记录的实际模型作为本次访问的续写目标；模型行仍存在且所属配置当前启用时才可请求。缺少记录时 SHALL 等待作者确认本书的模型，再初始化本次访问。若进入时记住的目标暂不可用，Writer SHALL 暂停，直到原目标恢复可用，或作者在本书确认新的模型。续写 MUST NOT 使用其他小说的选择、当前接入首项或同名模型自动回退。本次访问已初始化的续写目标在访问内保持不变；作者此后确认模型更新的是下次访问的记忆。当前目标失效时 SHALL 暂停发请求；原目标恢复可用时 SHALL 恢复使用它。

#### Scenario: Remember a confirmed book model without switching with history

- **WHEN** 作者以模型 A 进入小说编辑页，在已有 Session 中明确选中模型 B，之后切换同书会话或关闭侧栏并离开
- **THEN** 当前访问的续写仍使用可用的 A；下次进入该小说时续写使用 B，即使侧栏保持关闭。打开同书已有 Session 不恢复会话旧模型，也不改写此记录

#### Scenario: Retain each novel's model after quitting

- **WHEN** 作者在两部小说中分别确认不同模型，在其中一部打开历史或仅在新会话草稿中选择其他模型后退出应用，再启动并打开两部小说
- **THEN** 两部小说分别恢复各自最后确认的有效续写模型，未发送草稿只更新当前作品的 Composer 选择

#### Scenario: Initialize completion from the first confirmed model

- **WHEN** 作者进入一部无续写记录的小说，侧栏只显示首项回退，然后作者在已保存的会话中明确改选模型或成功使用当前模型启动 Run
- **THEN** 首项回退不触发续写；确认后的模型初始化本次访问。该目标在本次访问中失效时暂停续写，不自动切到其他模型

#### Scenario: Pause completion when the remembered connection is inactive

- **WHEN** 已初始化的续写模型属于接入 A，作者启用有同名模型的接入 B，打开只显示 B 回退项的既有会话，再启用 A
- **THEN** A 停用时不发续写请求、也不覆盖原记录；A 重新启用且原行还在时恢复原目标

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

在有效建议仍对应当前文档、编辑缓冲及光标时，作者 SHALL 能按 Tab 接受建议。接受 SHALL 将建议插入光标位置，保留现有后文，并形成一次可独立撤销的普通草稿改动。接受后的文字 SHALL 随普通作者输入参与已开启的自动保存或显式保存；显示或取消建议本身 MUST NOT 触发保存。无有效建议时，Tab SHALL 保持原有行为。用于键盘焦点遍历的 Tab 操作及编辑器的 Tab 焦点模式 SHALL 优先保留其焦点行为。

Writer SHALL 支持按 Esc 忽略当前建议或取消当前请求。继续输入、开始输入法组合、移动光标或改变选区、失焦、切换文档或 Markdown 模式、进入只读状态、后台替换正文，以及关闭功能或当前续写配置变更、失效时，Writer SHALL 清除已失效建议、取消尚未完成的相关工作，并拒绝显示晚到的旧建议。取消 SHALL 从编辑器传递到后台模型请求。续写失败或超时 SHALL 静默结束该次续写，作者可照常编辑。

#### Scenario: Accept, undo and save a suggestion

- **WHEN** 作者在普通编辑模式下按 Tab 接受仍有效的建议
- **THEN** Writer 将建议插入当前光标，更新草稿和分屏预览，且普通撤销可单独移除该次插入
- **AND** 建议的插入按当前正文保存规则提交，不产生 Harness 待审改动

#### Scenario: Preserve keyboard focus navigation

- **WHEN** 没有有效建议，作者处于编辑器 Tab 焦点模式，或者作者使用向后遍历焦点的 Shift+Tab
- **THEN** Writer 保留对应的原有键盘行为

#### Scenario: Discard a late or unavailable suggestion

- **WHEN** 请求未完成时，作者按 Esc、继续写作、跳转至其他位置或文档，或者对应正文从后台重新加载
- **THEN** Writer 取消已失效的请求并丢弃其晚到结果，作者可照常继续编辑
- **AND** 模型超时或请求失败时，Writer 继续接受输入且不显示续写建议

#### Scenario: Autosave only the text the author accepted

- **WHEN** 作者停笔，编辑器仍显示未接受的续写建议，此时自动保存完成，作者随后按 Tab 接受仍然有效的建议并再次停笔
- **THEN** 首次文件只包含作者输入；仅保存状态或相同正文的确认回读不清除仍有效的建议，第二次保存才包含接受的文字，不产生待审改动
- **AND** 若在第二次保存触发前撤销这次插入并回到已保存正文，则不发生额外写入
