## MODIFIED Requirements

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
