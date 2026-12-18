## ADDED Requirements

### Requirement: Show the author's text selection inside pending green lines

在日间和夜间主题的源码模式及分屏源码侧，作者选中待审绿框内的可编辑正文时，编辑器 SHALL 用主题令牌提供的蓝色选区标出实际选中的文字。选区 SHALL 在当前与非当前绿框、行内 AI 变更片段及同一绿框行的其余正文上均清晰可辨。选区底色与同一位置未选中时的绿底对比度 SHALL 不低于 2.5:1，选中文字与实际选区底色的对比度 SHALL 不低于 4.5:1。

选区 MUST NOT 扩大到未选中的文字、替代当前审阅块的强调或改变框外普通正文的选区样式。仅改变文字选择 MUST NOT 修改正文、待审范围、保留／撤回目标或撤销历史。红框旧文保持只读，审阅标记 MUST NOT 进入复制结果。

#### Scenario: Select part of a wrapped green line in either theme

- **WHEN** 作者分别在日间和夜间主题的源码及分屏源码侧，从当前绿框内一个视觉行的中部拖选到后续折行的中部
- **THEN** 首尾两行上选区的起止位置均可辨认，中间被选中的文字连续高亮，两端未选中的文字仍显示原底色，当前块边框仍可见

#### Scenario: Select across an inline change in a different green block

- **WHEN** 作者在非当前绿框的一行中，用键盘从 AI 改过的词之前扩选到该词之后
- **THEN** 改动词和两侧实际选中的正文都使用选区配色，不能只标出 AI 改过的词或改成整行高亮
- **AND** 收起选区后，原有整行绿色和行内差异标记恢复，保留／撤回仍指向原目标

#### Scenario: Cross the boundary between green and ordinary text

- **WHEN** 作者从普通正文跨段选入绿框，或从绿框反向选回普通正文，然后复制
- **THEN** 框内选中的文字使用审阅选区色，框外选中的文字沿用普通选区色，跨行范围没有遗漏或扩大
- **AND** 复制结果只有实际选中的当前正文，不含增删符号或红框旧文，稿件和待审状态不变
