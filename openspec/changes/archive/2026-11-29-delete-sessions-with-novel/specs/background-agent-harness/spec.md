## MODIFIED Requirements

### Requirement: Global panel, directory-bound sessions and run options

应用 SHALL 只在小说编辑页提供「AI」侧栏入口和 `Ctrl+Alt+I`。侧栏顶部 SHALL 将历史、新建 `+` 和关闭控件放在右侧，并移除「本地协作」「Harness」标题及历史页内的重复新建按钮。侧栏及关闭控件 SHALL 提供使用「AI」命名的无障碍名称。

侧栏 SHALL 只查询、创建、切换和删除当前 `bookId` 对应的 Session，小说同名时按 ID 区分。打开侧栏时，SHALL 基于当前小说成功加载的完整会话列表判断是否为空。空历史 SHALL 直接显示「新会话」和输入区。已有历史且尚未选择视图时 SHALL 显示会话历史。关闭侧栏前正在查看的当前小说会话 SHALL 可在重新打开时恢复。历史搜索 SHALL 只按会话名称做归一化子串匹配，搜索框 SHALL 显示「按会话名称查找」。零匹配 SHALL 留在历史视图并显示「没有匹配的会话」。

打开空历史的侧栏和点击顶部 `+` SHALL 使用同一个新会话输入界面。提交首条消息时 SHALL 创建持久化 Session 并用其 ID 启动本轮。创建成功但启动被拒绝时 SHALL 保留输入、参考文件和已取得的会话 ID，允许向同一会话重试。小说 Session SHALL 固定绑定创建时的作品 ID，后台 SHALL 从当前书库解析该作品的实际工作目录。运行、工具和删书时的运行清理 SHALL 使用同一个实际目录。普通目录 Session SHALL 固定绑定创建时的绝对目录。待删恢复和旧会话清理由会话生命周期规则处理。其余作品不可用的小说 Session SHALL 保留可读历史和既有缺失标记，并在发起运行时报告作品不可用。书库完成小说硬删除后 SHALL 移除该小说的会话。离开编辑页 SHALL 关闭侧栏，已开始的运行由后台继续持有。旧普通目录 Session SHALL 保留后端存储。标题 SHALL 源于该 Session 第一条已保存的非空作者消息，规整并限定显示长度，后续消息不改名。

发送前 SHALL 支持选择已配置模型、`low`／`medium`／`high` 思考等级及参考文件，默认 `high`。不能映射等级时 SHALL 明确显示采用模型默认值。本轮发送后模型、思考等级、目录及附件不因修改界面选项而改变。Harness SHALL 以同一个自然语言发送入口处理讨论和任务。界面及发送请求 MUST NOT 要求对话、单章、整书或继续工作流的模式参数。选中章节如传入，只作为该绑定作品的当前上下文。

#### Scenario: Open the Harness only for the current editor

- **WHEN** 用户在书库或设置页按快捷键，或从一本书的编辑页切到另一本同名小说的编辑页再打开侧栏
- **THEN** 书库和设置页都不打开侧栏，新侧栏仅使用当前小说的 Session，旧书的运行继续

#### Scenario: Open the sidebar while session history is loading

- **WHEN** 用户打开侧栏时，当前小说的首份会话快照尚未返回
- **THEN** 侧栏在等待时显示加载状态，收到快照后按完整会话列表打开历史或新会话，读取失败时显示错误

#### Scenario: Start typing in a novel with empty history

- **WHEN** 用户用「AI」或快捷键打开没有已保存会话的小说侧栏
- **THEN** 可直接看到「新会话」的输入区。作者可以主动浏览空历史。未发送便关闭和重新打开时，历史仍为空，重新打开后可直接输入。未配置模型时，输入区提供模型设置入口

#### Scenario: Create a session on its first send

- **WHEN** 用户在已有历史的小说中点击顶部 `+`，完成输入并发送首条消息
- **THEN** 显示与空历史默认打开时相同的新会话界面。发送前历史保持原条目，发送时为当前小说创建一条会话并用该会话启动本轮

#### Scenario: Retry a rejected first send

- **WHEN** 首次发送已创建会话并取得 ID，但启动被拒绝，作者修正问题后再次发送
- **THEN** 侧栏保留输入及参考文件、显示启动错误，并使用已取得的会话 ID 重试

#### Scenario: Search current novel history by session name

- **WHEN** 当前小说有会话，用户先输入匹配会话名称的片段，再输入仅出现在会话目录中的片段
- **THEN** 第一次显示名称匹配的会话，第二次在历史页显示「没有匹配的会话」

#### Scenario: Name sessions from the first author input

- **WHEN** 用户在同一本书开启两个 Session，发送不同的首条消息，随后继续对话或重启应用
- **THEN** 两者显示可区分的首条作者输入标题，不使用共同的书名或之后的消息重命名，旧 Session 也能按历史推导标题

#### Scenario: Select a provider, effort and referenced file

- **WHEN** 用户在侧栏中用某条模型配置开始一轮，附加一份有效的本地文件，再在运行中切换页面和配置选择
- **THEN** 本轮只按发起时所选配置和工作目录运行，使用所附文件。后一轮才应用新选择，附件若缺失或超限应在发送前报告

#### Scenario: Discuss a book without writing any files

- **WHEN** 用户在绑定小说的侧栏发送「先聊聊怎么把《奥德赛》改编成十章小说，别写文件」
- **THEN** 不需要选择对话模式。Agent 提供建议，不执行写入，不启动整书生成

#### Scenario: Resume a novel session after relocating its book

- **WHEN** 原小说和旧会话历史复制到新数据目录，且旧会话记录仍指向旧书库
- **THEN** 继续同一 Session 时保留原作品 ID、会话 ID 和消息，运行与工具使用当前书库的作品目录作为工作目录，即使旧目录依然存在

#### Scenario: Preserve ordinary and unavailable session bindings

- **WHEN** 新目录加载无作品 ID 的普通目录会话，或加载作品暂不可用且不满足启动清理条件的小说会话
- **THEN** 普通目录会话仍使用原绝对路径。小说会话的历史可读，企图继续运行时报告作品不可用，即使旧路径依然存在

#### Scenario: Delete a relocated book with an active session

- **WHEN** 一个已搬迁的小说 Session 正在运行，用户从当前书库删除对应作品
- **THEN** 停止该作品的活跃运行后硬删除全部关联会话，再删除当前作品目录。删除作用域按作品 ID 确定，仍记录搬迁前工作目录的会话也随作品清理

### Requirement: Stop runs and hard-delete sessions without resurrection

面板 SHALL 支持停止一轮运行并等待被管理的流、工具和写入退出。主动停止保留已提交改动，丢弃未提交生成预览。删除 Session SHALL 不要求删除确认、不归档。活跃 Session 先停止再实际移除历史。书库开始删除小说后，后台 SHALL 协调该书的会话创建和运行，等待已受理的创建及活跃任务收尾，并阻止删除期间的新创建和运行。后台 SHALL 按 `bookId` 移除全部关联会话的持久历史和运行时状态，再硬删除作品目录。碰到会话清理失败时，后台 SHALL 保留作品目录供重试。普通目录和其他作品的会话历史 SHALL 保留。

接受明确的删书请求后，后台 SHALL 在硬删除任何文件前持久化该 `bookId` 的待删状态。应用或后台重启后 SHALL 继续清理该作品的剩余会话和作品目录。已确认不存在的文件或目录 SHALL 计为该项已完成。全部清理完成后 SHALL 移除待删记录。暂时无法清理的作品 SHALL 保留待删记录并报告失败，以便下次启动或用户重试。恢复 SHALL 沿用原有按作品的并发保护，单个作品受阻不得阻断其他作品的正常使用。

启动时，后台 SHALL 复用旧会话日志解析，只硬删除最后一条有效 Session 记录具有有效 `bookId`、明确为 `missing: true` 且能确认当前书库下对应作品目录不存在的旧会话。普通目录会话、标记不符以及存在或无法确定状态的作品所关联的会话 SHALL 保留。

#### Scenario: Delete a Session while writing

- **WHEN** 用户直接删除一个有在途工具或未提交预览的 Session
- **THEN** 系统阻止新任务、停止并等待写操作结束，移除持久化历史；迟到事件不会把会话或历史重新建回来

#### Scenario: Delete an active novel

- **WHEN** 用户硬删除当前被 Agent 使用的小说
- **THEN** 该作品的受管理任务停止后，全部关联会话及其历史文件被删除，随后删除作品目录。重启加载和迟到写入均不会恢复已删会话

#### Scenario: Concurrent workspace deletion cannot restore a deleted session

- **WHEN** 作品正在被删除，而用户同时硬删除该作品关联的 Session
- **THEN** 两个删除流程协调该会话的在途清理，删除已完成的会话可直接继续。已删除的会话文件和条目在重启后也不复活

#### Scenario: Serialize session creation with novel deletion

- **WHEN** 新小说会话的创建与该小说删除交错
- **THEN** 已受理的创建在停止流程前纳入删除范围，后续创建和运行请求得到作品不可用的结果。删除完成后没有该作品的会话文件

#### Scenario: Preserve history outside the deleted novel

- **WHEN** 用户删除一本有多个会话的小说，同时存在同名小说或路径相同的普通目录会话
- **THEN** 只硬删除目标 `bookId` 关联的会话。同目录普通会话的运行按现有规则停止，历史记录保留

#### Scenario: Retry a novel deletion after a session removal error

- **WHEN** 删书时一个关联会话的历史文件因权限或占用无法删除
- **THEN** 作品目录和待删记录保留，失败文件和对应会话仍可定位。消除错误后，下次启动或用户重试会继续清理，已清理的会话文件不会恢复

#### Scenario: Complete a novel deletion interrupted while removing sessions

- **WHEN** 待删记录已持久化，应用或后台在删除一部分会话后退出，作品目录仍存在
- **THEN** 重启后仅清理该 `bookId` 的剩余会话和作品目录，完成后移除待删记录。处理期间该作品无法创建会话或启动运行，其他作品可继续使用

#### Scenario: Reconcile a deletion whose files are already gone

- **WHEN** 应用在所有关联会话及作品目录已移除、待删记录尚未清除时退出
- **THEN** 重启核对磁盘后移除该记录，再次重启时已删作品和会话仍不存在

#### Scenario: Clean confirmed legacy missing sessions at startup

- **WHEN** 启动加载旧会话日志，其中混有明确标记缺失且作品目录确实不存在的记录、同一标记但目录仍存在或不可访问的记录、无标记的缺失目录会话及普通目录会话
- **THEN** 只硬删除具有明确缺失标记且确认作品目录不存在的小说会话。作品目录仍在但只有 `book.md` 缺失、权限错误或挂载暂不可用时保留相应历史
