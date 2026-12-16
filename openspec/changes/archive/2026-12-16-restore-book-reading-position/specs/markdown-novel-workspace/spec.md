## MODIFIED Requirements

### Requirement: Restore and permanently purge novels from the library trash

书库 SHALL 在「个人」旁提供可用键盘切换的「回收站」页签，默认打开「个人」。页签 SHALL 显示各自的作品数量；搜索 SHALL 只匹配当前页签的书名和已有作者。回收站 SHALL 显示作品和移入时间，较新移入的作品排在前面，并提供「恢复」「清理」，不提供打开编辑或打开本地目录。回收站为空时 SHALL 显示相应空状态。首版 MUST NOT 自动清理、提供批量操作或一键清空。本功能 SHALL 在未配置模型时可用。

从个人书库「删除」作品 SHALL 直接移入回收站而不执行硬删除。回收站中的作品 SHALL 保留原作品 ID、已保存的稿件和作品记忆、已保存的关联会话和会话模型偏好，重启不改变这些数据或其回收站状态。回收站状态 SHALL 阻止应用通过作品 ID 打开或修改稿件。点击「恢复」SHALL 将作品移回原位置并重新列入个人书库，不改变 ID、不自动打开作品，也不自动续跑任务。移入或恢复失败时 SHALL 显示错误并按实际状态刷新，不得覆盖已有目录或因为重名而改用另一作品 ID。

在回收站点击「清理」SHALL 显示点名该作品的确认，明确稿件和关联会话将永久删除、且无法恢复。取消 MUST NOT 发起清理请求。后台 SHALL 仅为回收站中的作品受理新的硬删除，不得将清理请求转向个人作品目录。已受理但未完成的清理 SHALL 在回收站显示待清理状态、失败时报告阶段和已完成部分并允许重试；MUST NOT 允许恢复，也不得因稿件目录或 `book.md` 已部分清理而丢失待清理入口。

硬删除 SHALL 在作品目录、关联会话及其持久状态完成清理后才报告成功。收到清理完成结果或重启续删完成的通知后，书库 SHALL 移除回收站条目并清除目标 `bookId` 的会话模型偏好与阅读停留位置记录。移入或清理失败不得清除偏好或停留记录。升级前已受理的硬删除 SHALL 按旧规则完成，不转换为可恢复条目；这不是新受理的个人目录清理请求。

#### Scenario: Move a novel to the trash and restore it after restarting

- **WHEN** 未配置模型的作者从个人书库删除一本小说、重启应用并在回收站恢复它
- **THEN** 作品移入后不出现在个人列表或其搜索结果，回收站显示作品和移入时间，两个页签数量更新
- **AND** 恢复后作品以原 ID 回到个人列表，已保存的稿件和作品记忆完整，应用仍停留在书库

#### Scenario: Do not overwrite an occupied restore destination

- **WHEN** 作者恢复小说时原位置已被同 ID 的目录占用
- **THEN** 书库提示冲突，不覆盖该目录，原作品和数据留在回收站；其他作品可继续使用

#### Scenario: Confirm the permanent purge of one trashed novel

- **WHEN** 作者点击某条作品的「清理」，先取消，再重新点击并确认
- **THEN** 取消不改变稿件、条目或会话；确认后仅清理该作品，清理完成后移除条目及其模型偏好与阅读停留位置记录，不影响另一同名作品

#### Scenario: Reject a purge for a personal novel

- **WHEN** 一个清理请求针对仍在个人书库且没有回收站条目的作品
- **THEN** 后台拒绝该请求，作品目录、会话、模型偏好与阅读停留位置记录均不受影响

#### Scenario: Keep a partially purged novel visible and retryable

- **WHEN** 已受理的清理因磁盘或会话错误未完成，作品信息文件已不可用，应用随后重启
- **THEN** 书库仍按可用标题或作品 ID 显示待清理条目并报告失败；不提供恢复，修复问题后可重试，续删完成后才移除条目

### Requirement: Independent navigation and document loading on workspace open

从书库打开可编辑的作品时，工作区 SHALL 先显示该作品书名和返回入口；若本机存有该作品的有效停留位置记录，工作区 SHALL 直接进入该记录对应的页面并按规则恢复阅读位置，否则默认进入基本信息。章节目录 SHALL 从 Markdown 的文件身份和元数据重建，保持章序、查找和选择。目录与当前文档 SHALL 独立就绪，不以通读普通未选中文档的正文、计算其全文修订或完成整书引用诊断作为前提。不需要模型配置或预先建立索引。

界面 SHALL 区别目录加载中、已确认没有章节、局部错误和读取失败；未确认目录为空时 MUST NOT 显示「暂无章节」。一个文件的读取或解析错误 SHALL 得到局部提示，不妨碍其他正常文档打开。需要全文的整书诊断 SHALL 在工作区可用后完成，不能挡住目录浏览、选章和编辑，也不得改变实际文件。

后台或外部变更引发回读时，工作区 SHALL 按当前文档的真实文件修订刷新或提示草稿冲突，即使目录元数据未变。加载中的、失败的或不完整的目录 MUST NOT 被当作文档已删除；确认删除后仍保护可复制的草稿且不得通过正文保存重建文件。已被切书、切章或较新回读取代的结果 MUST NOT 更新当前视图。

#### Scenario: Open the default document while the directory is loading

- **WHEN** 未配置模型的作者首次从书库打开一本没有停留记录的已有作品，且章节目录仍在读取
- **THEN** 显示该作品书名、返回入口和目录加载状态，基本信息在自己的文档读取完成后可用，不等待章节目录

#### Scenario: Find and edit a chapter before the full-book diagnostics finish

- **WHEN** 作者打开没有索引的大书，基本信息读取或整书诊断尚未完成，但普通章节的目录元数据已读到
- **THEN** 作者可按原章序浏览和查找章节，并在当前待查看的正文可用后按既有模式读写；目录不依赖通读未选中章节的正文

#### Scenario: Distinguish an empty chapter list from an unreadable one

- **WHEN** 章节目录还在加载或无法确认其内容
- **THEN** 显示相应的加载或错误提示，不报告「暂无章节」；只有成功确认无章节时才显示空状态

#### Scenario: Report a malformed file and a deferred broken reference

- **WHEN** 作品里有一份元数据无法解析的文档，另有一条只能读取正文才发现的断链
- **THEN** 正常条目仍可打开，坏文件得到局部诊断，后台整书诊断完成后可查看断链，原稿保持不变

#### Scenario: Reconcile a body-only external edit

- **WHEN** 外部编辑器只改了当前章的正文，工作区收到变更或通过焦点、通知序号补读
- **THEN** 无草稿时更新正文；有草稿时保留未保存文字、提示真实修订冲突，阻止以旧修订覆盖文件

#### Scenario: Preserve the draft through a partial directory read and a confirmed deletion

- **WHEN** 选中章有未保存草稿，目录临时读不全，随后最新的有效磁盘结果确认该章已被删除
- **THEN** 临时失败不触发删除回退；确认删除后保留可复制的草稿，无法通过保存重建已删除章

#### Scenario: Ignore a superseded workspace or document result

- **WHEN** 作者返回书库后打开另一本书，或在正文返回前改选章节，旧请求随后才完成
- **THEN** 当前书名、目录、选中项、正文和文件诊断不会被已失效的请求覆盖

## ADDED Requirements

### Requirement: Persist and restore per-book reading position

应用 SHALL 按作品（`bookId`）在本机持久化作者离开该作品工作区前的最后停留位置，包括所选工作区页面（基本信息、主体列表或具体主体详情、伏笔列表或具体伏笔详情、全书大纲、具体章节详情）以及 Markdown 文档详情页的视口逻辑源码行号。停留位置记录 SHALL 跨越返回书库、切换其他作品以及关闭并重启应用持续有效，且书库列表不因此增加额外的阅读进度状态文案。

从书库打开存有有效停留记录的作品时，工作区 SHALL 在初始化阶段即定位到已记录的页面，不得先渲染「基本信息」再跳转。当停留页面为包含 Markdown 编辑/预览区的详情页且存在已记录的视口行号时，应用 SHALL 在文档内容就绪后按逻辑源码行号恢复视口滚动位置，适配源码、分屏和纯预览三种模式及窗口或侧栏尺寸变化，且仅恢复视口位置，不自动聚焦编辑器或修改选区。当已记录的文档行数因外部编辑而减少时，视口行号 SHALL 钳制到当前文档有效范围内；当已记录的目标文档已被删除或不可用时，工作区 SHALL 按既有缺失回退规则转入对应列表页或「基本信息」，并更新该作品的停留记录。

#### Scenario: Restore a chapter and viewport line after returning to the library and restarting

- **WHEN** 作者在某部作品中打开第 2 章、将正文滚动到指定行号后返回书库，再关闭并重新启动应用，随后从书库点击该作品
- **THEN** 书库不显示额外阅读位置标记，点击后直接打开第 2 章详情页（不先闪现基本信息），文档就绪后视口恢复到离开前的对应行位置，且编辑器不自动获得焦点

#### Scenario: Restore asset details, list views, and whole-book outline per book

- **WHEN** 作者在作品 A 中停留在某个主体详情页（或伏笔详情页、主体/伏笔列表页、全书大纲页）的指定滚动位置后返回书库，再打开作品 B 并返回，最后重新打开作品 A
- **THEN** 作品 B 独立保持自身的停留状态，重新打开作品 A 时直接回到作品 A 离开前的对应页面与视口行位置

#### Scenario: Restore viewport line across Markdown modes and window widths

- **WHEN** 作者在分屏模式下将长章节滚动到某一行并离开该书，随后切换为纯预览模式或调整窗口/侧栏宽度，再重新打开该书
- **THEN** 工作区进入该章节并按逻辑源码行号将视图对齐到对应的段落位置

#### Scenario: Clamp out-of-range line numbers and fall back when the saved document is missing

- **WHEN** 离开作品后，外部编辑缩短了已记录章节的行数，或直接删除了已记录的章节或主体文件，作者随后重新打开该作品
- **THEN** 行数缩短时视口平滑定位到该章末尾而不报错；目标文件已删除时工作区回退到「基本信息」或对应资产列表页并更新停留记录
