## ADDED Requirements

### Requirement: Reject cross-session writes to an occupied manuscript document

小说 Session 的 Writer 受管写入 SHALL 以实际文档为占用单位，同一文件的正文、属性及删除共享占用。明确目标的生成或润色 SHALL 在请求正文前占用该目标；直接修改 SHALL 在开始写入操作时尝试占用。不以启动 Run、选中章节、读取稿件或只读分析作为占用。异会话占用存在时，后到的写入 SHALL 立即收到可区分的占用结果，报告目标文档、占用会话及写入中或待审等原因。系统 MUST NOT 等待释放后自动执行、自动重试、用其他工具绕过或把该项记为已保存。主 Agent 正常回报时 SHALL 告知作者哪些目标因占用未改及实际完成了哪些独立目标。

系统 SHALL 在实际写入前核对整个联动写集合，包含自动更新的引用文件；一个不可拆的联动组遇到占用时不得部分提交。批量操作 SHALL 允许不依赖受阻项的其余目标继续，并保留对受阻项的明确结果。占用不替代现有文档修订及引用核对，也不新增对作者手动保存的限制。没有实际待审改动时，成功结束、失败或停止的写入 SHALL 在有关操作真正收口后释放临时占用；仍有待审改动时遵循审阅占用规则。

#### Scenario: Read a chapter while its writes are occupied

- **WHEN** Session 1 开始为章节甲生成或润色正文，但尚未落盘；Session 2 读取该章，并随后尝试改正文、改属性或删除同一个文件
- **THEN** Session 2 可以读取保存稿，写入即时返回指向章节甲和 Session 1 的占用结果，不派发重复的正文生成，不改变该章文件，也不阻断 Session 2 处理其他章

#### Scenario: A read-only run does not reserve its source documents

- **WHEN** Session 1 正在只读核对同一本小说的资料，Session 2 请求更新其中一份没有占用的文档
- **THEN** Session 2 可核对修订并写入，不因只读任务而被拒绝

#### Scenario: Reject only occupied independent items and inseparable writes

- **WHEN** 一个批量任务包含一个被占用文档及其他独立文档，另一个联动写入需要同时修改该占用文档的引用
- **THEN** 批量任务分别报告占用和独立项实际写入结果；联动写入在任何关联成员落盘前整体被拒绝

#### Scenario: Release a cancelled write without a pending review

- **WHEN** Session 1 取得文档占用后失败或被停止，且该文档没有未结清审阅改动
- **THEN** 相关操作收口后该文档立即可由另一 Session 修改，无旧内容迟到落盘

## MODIFIED Requirements

### Requirement: Background ownership and recoverable sessions

后台 SHALL 独立持有活跃运行与 Session，支持消息和运行状态流、历史持久化、在仍运行的应用内接回任务，以及重启后阅读历史。关闭面板、切换页面、切换 Session 或重载渲染界面 SHALL 不取消运行。同一本小说的不同 Session SHALL 可以同时拥有活跃 Agent Run，每个 Session 最多一个活跃 Run；普通目录会话 SHALL 保持现有的按绑定目录互斥。整书任务使用同一运行和停止机制；应用完全退出或后台终止导致的未完成运行 SHALL 标为中断，不自动执行未确认完成的命令或文件写入。

#### Scenario: Navigate away while a novel task is running

- **WHEN** Agent 在小说 A 新增主体并开始续写一章，用户关闭 Harness、回书库新建小说 B，再返回小说 A
- **THEN** A 的 Session 是同一次运行，新主体在列表中，正在生成的章节可重新接上当下预览，并在完成后读取已保存正文

#### Scenario: Reconnect after missing events

- **WHEN** 渲染界面重载或事件游标落后于保留窗口
- **THEN** 界面从后台取得最新文档、消息、状态和活跃预览快照，再接后续更新，不重复应用旧事件或启动第二次任务

#### Scenario: Recover a missed file notification while the current view stays open

- **WHEN** 当前作品的文件变更通知未到达界面，而后续 Run 状态的事件序号显示有缺口
- **THEN** 系统重新读取当前作品和运行快照，不需要切页或重新聚焦即可看到落盘的变更

#### Scenario: Run two sessions in the same novel

- **WHEN** 小说 A 的 Session 1 正在执行任务，作者从同一本书的 Session 2 发送任务
- **THEN** 两个 Run 同时推进，各自保持消息、工具结果和运行状态；切换会话不取消任一 Run，停止 Session 1 不停止 Session 2

#### Scenario: Reject a second run in the same session

- **WHEN** 同一个小说 Session 已有活跃 Run，又收到一次发送请求
- **THEN** 系统明确报告该会话正在运行，不启动第二个 Run，也不影响同书其他 Session

#### Scenario: Keep ordinary work directories exclusive

- **WHEN** 一个普通目录会话的绑定目录已有活跃 Run，另一个普通目录会话向同一目录发送任务
- **THEN** 后到的会话收到目录忙提示；绑定其他目录的任务仍可运行

#### Scenario: App restarts after interruption

- **WHEN** 应用在一次运行未完成时完全退出，随后重新启动
- **THEN** 可以重开已保存的 Session，运行显示中断，已提交的文件保留，未完成的工具操作不自行重放

### Requirement: Committed change notifications and live chapter previews

应用 SHALL 将确认落盘的小说变更及时投影到资产列表及相关文档，并将写章的未提交增量正文明确标为生成预览。存在多个活跃 Run 时 SHALL 按当前作品、章节及可用的基线修订匹配生成预览，不使用书级第一个 Run 作为选择依据。预览只出现在目标章的无冲突视图，成功校验并落盘后才成为原稿；失败、停止或提交前提不匹配 SHALL 不以预览覆盖磁盘。未保存的人工输入 SHALL 不被后台更新覆盖，也不会无提示保存到已经变更的文件上。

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

#### Scenario: Show the selected chapter preview from concurrent runs

- **WHEN** 同一小说的两个 Session 分别生成章节甲和乙，同时都有可观察的预览，作者在章节之间切换或重载界面
- **THEN** 无冲突的当前章只显示自身生成预览及状态，不受另一个 Run 或侧栏选中会话影响；其中一章生成结束不会清除另一章的预览
