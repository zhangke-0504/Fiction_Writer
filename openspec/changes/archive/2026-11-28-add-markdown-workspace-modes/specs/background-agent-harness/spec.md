## MODIFIED Requirements

### Requirement: Committed change notifications and live chapter previews

应用 SHALL 将确认落盘的小说变更及时投影到资产列表及相关文档，并将写章的未提交增量正文明确标为生成预览。预览只出现在目标章的无冲突视图，成功校验并落盘后才成为原稿；失败、停止或提交前提不匹配 SHALL 不以预览覆盖磁盘。未保存的人工输入 SHALL 不被后台更新覆盖，也不会无提示保存到已经变更的文件上。

符合条件的章节 SHALL 在当前 Markdown 模式显示实时生成正文。源码模式显示只读的 Markdown 源码，分屏显示同一份只读源码和对应渲染，预览模式显示其渲染内容。生成状态下 SHALL 禁止手动保存生成中的正文，切换模式 SHALL 保持生成状态与文档修订。生成预览的适用条件消失时 SHALL 按当前草稿及实际磁盘版本恢复正文显示。

#### Scenario: Committed updates refresh an open asset view

- **WHEN** 运行中的 Agent 新增、修改或删除正在查看的主体、伏笔、章节或大纲中的一项
- **THEN** 成功落盘后，对应列表或干净的文档视图更新，无需手动刷新，也不会把未提交的工具输入当成文档

#### Scenario: A selected chapter receives actual streamed prose

- **WHEN** 写章工具为当前选中且无未保存编辑的章生成两段可独立观察的文本
- **THEN** 章节视图在本轮结束前逐次显示标记为未保存的生成预览，磁盘保持旧稿；成功提交后生成预览由已保存正文替代

#### Scenario: Preserve a human draft when a committed change arrives

- **WHEN** 作者有未保存的章节编辑，后台对同一章提交了一次变更
- **THEN** 界面保留未保存文本并提示冲突，可复制草稿或重载磁盘原稿；旧编辑缓冲不会静默覆盖新文件

#### Scenario: Reject an obsolete generation base

- **WHEN** 写章任务生成预览期间，原稿已被其他已确认的写入更改
- **THEN** 写章任务不提交基于旧稿的预览，显示冲突并保留已经更改的磁盘正文

#### Scenario: A workspace file is changed outside the managed write path

- **WHEN** 用户使用外部编辑器保存了有效的 Markdown，或通用 Shell 命令在当前工作目录修改文档
- **THEN** 应用重读受影响的文档，重新聚焦时能核对磁盘源，重复通知不会产生重复列表项

#### Scenario: Switch Markdown modes during chapter generation

- **WHEN** 作者在符合生成预览条件的章节中切换源码、分屏和预览，随后生成成功提交、失败或被停止
- **THEN** 各模式使用当前生成正文并明确标记为生成中且未保存，源码不可编辑，切换期间磁盘正文保持不变。生成结束后按实际文件及人工草稿显示，只有成功提交的生成正文成为已保存内容

### Requirement: Independent Harness viewport scrolling

Harness SHALL fit in its column below the application top bar. The message feed and the session list SHALL each provide native vertical scrolling when their content overflows. The composer and its send action SHALL remain reachable in the minimum supported window with a conversation open. Wheel input and scrollbar dragging in the feed or session list SHALL leave the workspace and the Writer root document at their current positions.

The AI sidebar SHALL retain reachable header controls and, when a conversation is open, the composer and send action throughout the permitted width range. Resizing the sidebar SHALL preserve the current novel's selected session or history view. The sidebar SHALL keep any unsent composer input and attachments through a resize or close and reopen within the current application lifecycle. Reopening follows the existing session and empty-history behavior.

#### Scenario: Read a long conversation in a short window

- **WHEN** Harness displays a long conversation next to an open workspace and the window is resized to its minimum supported size
- **THEN** the user can scroll the feed to older and newer messages without moving the workspace, and can still reach the message input and send action, including with multiple attachments

#### Scenario: Browse a long session list

- **WHEN** the user opens the session list and it exceeds the panel height
- **THEN** the user can scroll the list to the last session while the Harness header controls remain visible

#### Scenario: Receive messages while reviewing older history

- **WHEN** new messages arrive while the user is reading above the message feed's follow threshold
- **THEN** the feed preserves the user's reading position, and it continues following new messages when the user returns to the end

#### Scenario: Resize and reopen AI while composing a message

- **WHEN** the author types an unsent message in the AI sidebar, attaches a file, adjusts the width, and closes and reopens the sidebar at the minimum supported window size
- **THEN** the same session, draft and attachment are available, with the sidebar header, composer and send action reachable. Scrolling the feed leaves the workspace and root document fixed
