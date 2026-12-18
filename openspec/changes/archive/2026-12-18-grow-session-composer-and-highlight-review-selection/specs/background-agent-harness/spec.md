## ADDED Requirements

### Requirement: Grow the novel session composer within a bounded height

小说会话的消息输入区 SHALL 从约三行的默认高度开始，按当前宽度下的实际显示行数向上伸缩，包含自动折行、显式换行和粘贴的内容。空间充足时 SHALL 最多显示约六至七行，矮窗口或侧栏空间不足时 SHALL 提前停止扩展。到达上限后 SHALL 允许在输入区内纵向滚动，底部工具栏 MUST NOT 随文本滚动。

输入区高度变化 SHALL 保留消息区原有的底部跟随或历史阅读状态，MUST NOT 改变草稿内容、附件、键盘提交或输入法合成行为。

#### Scenario: Grow on wrapped text and shrink on deletion

- **WHEN** 作者在高度充足的窗口中输入一两行短消息，继续输入不含换行符的中文使其折为四行，再按 `Shift+Enter` 换行
- **THEN** 短消息时输入区保持默认高度，超过三行时随内容向上增高，新行可见，工具栏位置不变且消息未发送
- **AND** 将草稿删回一行时，输入区恢复默认高度

#### Scenario: Scroll a long paste without moving other areas

- **WHEN** 作者粘贴远超上限的长文，继续追加内容，再用滚轮查看输入区开头和末尾
- **THEN** 输入区不再增高，全文可滚动查看，滚到边界后继续滚动也不带动对话、稿件或根页面

#### Scenario: Reflow an unsent draft with the sidebar

- **WHEN** 作者给草稿附加文件，缩窄侧栏使正文折出更多行，再调宽、关闭并重新打开侧栏
- **THEN** 输入区在上下限内随折行增高或收缩，重新打开时按当前宽度显示同一草稿和附件

#### Scenario: Keep the minimum window usable during review

- **WHEN** 最小支持窗口中同时显示长对话、待审清单、多个附件和超长草稿
- **THEN** 消息仍可滚动，待审操作和附件移除仍可到达，输入区及发送或停止按钮可见可用，工作区不出现页面级滚动

#### Scenario: Follow the end only when already following

- **WHEN** 作者在长对话底部输入并删除多行草稿，然后上翻到跟随阈值之外重复操作
- **THEN** 第一次伸缩时最新消息的末尾保持可见，第二次伸缩时原先正在阅读的消息保持原位，不跳回最新消息

#### Scenario: Reset height only after successful submission

- **WHEN** 作者提交已扩展的草稿，启动请求被拒绝，随后在相同窗口重试并获接受
- **THEN** 首次失败后保留草稿、附件及内容所需的高度；重试成功后清空草稿和附件，输入区立即恢复默认高度，无需等待回复完成
