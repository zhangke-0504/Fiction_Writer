## ADDED Requirements

### Requirement: Workspace refresh is scoped to the current book when notification scope is known

查看某部作品时，若受管提交或文件监听的作品变更通知可明确归属另一部作品，且是已建立序号基线的同一 Worker 的下一条连续事件，应用 MUST NOT 仅因该通知重读当前作品的目录、所选文档、整书诊断或审阅数据。Windows 上仅大小写不同的合法作品 ID MUST NOT 被据此判为另一作品。应用 SHALL 照常记录通知收据、消费全局序号并维持运行快照更新，不取消任何其他刷新触发。

若作品归属、Worker 身份或序号连续性不能确认，应用 SHALL 沿用既有回读与恢复机制，包括推送断档及快照游标追过已消费推送的情形。应用 SHALL 保留同书变更、书库页、后台重启、窗口聚焦、配置变更、本地保存和独立审阅通知的既有行为。

#### Scenario: An unrelated commit and watcher notification do not refresh the open book

- **WHEN** B 已打开并稳定，A 的真实落盘产生连续且可归属 A 的受管提交通知或文件监听通知，期间没有其他刷新原因
- **THEN** 应用仍接收并消费 A 的通知，不因此请求 B 的目录、所选文档、整书诊断、审阅快照或详情

#### Scenario: A later same-book event still refreshes the open document

- **WHEN** 连续消费 A 的通知后，下一条连续通知报告当前作品 B 的所选文档确已变化
- **THEN** 不把 A 的序号误判为丢失；干净文档显示新修订，有未保存草稿时保留草稿并提示修订冲突

#### Scenario: A notification for another book reveals a missing event

- **WHEN** 当前查看 B，B 的一次变更通知未送达，下一条收到的通知来自同一 Worker 的 A 且显露全局序号断档
- **THEN** 仍执行 B 的回读并反映落盘版本，不依赖窗口重新聚焦

#### Scenario: A snapshot overtakes an undelivered notification

- **WHEN** 运行快照的全局游标领先渲染端已消费序号，且其中可能包含 B 的文件变更
- **THEN** 应用沿用快照超前的补读路径，不从快照按书返回的会话推断被越过事件的作品归属

#### Scenario: An ambiguous notification remains eligible to refresh

- **WHEN** 查看 B 时收到无法可靠归属作品或 Worker 序列的变更通知，或在 Windows 上通知的合法作品 ID 与 B 仅大小写不同
- **THEN** 不以跨书为由跳过既有的回读判断

#### Scenario: Book-list updates remain visible

- **WHEN** 作者查看书库，新建、改名、移入回收站或恢复一部作品
- **THEN** 书库仍沿用现有刷新路径反映作品变化，不因通知带有作品 ID 而跳过
