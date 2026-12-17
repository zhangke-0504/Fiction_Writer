## ADDED Requirements

### Requirement: Coalesce library scans without losing reconciliation

书库 SHALL 合并同一轮尚未开始的等价摘要读取，保留所有尚未满足的编辑时间核对和操作完成后的同步需求。较弱的请求 MUST NOT 抵消聚焦、推送断序或后台重启要求的核对。书库 SHALL 保留个人列表、回收站、复制和清理状态、错误、排序与分页语义。

#### Scenario: Load and focus before the Worker is ready

- **WHEN** 同一 Worker 就绪前先收到启动加载、再收到聚焦和普通刷新，期间书库没有新变化
- **THEN** 个人作品摘要和回收站各只实际扫描一次，仍安排覆盖本次聚焦的编辑时间核对
- **AND** 若核对发现关闭期间的稿件变化，书库最终反映正确时间和排序，允许为这次新发现的变化更新列表

#### Scenario: A later focus requires a new check

- **WHEN** 某书的旧核对开始后作者在外部修改其稿件，切回窗口，紧接着又触发普通列表刷新
- **THEN** 即使没有文件通知，也完成覆盖本次聚焦的核对，显示正确的编辑时间，不因多次刷新重复计时

#### Scenario: Keep a pending focus check across settings

- **WHEN** 外部修改没有触发通知，作者聚焦书库后在摘要完成前进入设置，原扫描被取消，随后返回书库
- **THEN** 即使没有新的聚焦或通知，仍完成该次编辑时间核对，返回的列表反映正确时间和顺序，旧页面结果不能覆盖它

#### Scenario: Return to a library that changed during a scan

- **WHEN** 作者从设置或工作区返回书库，较早的扫描跨过副本发布或失败、移入回收站、恢复或永久清理
- **THEN** 书库取得覆盖操作结果的视图，作品只出现在正确位置，待处理状态和错误如实显示，只有确认永久清理才清除对应本机偏好和阅读位置
- **AND** 旧扫描迟到的成功或失败不覆盖新列表、搜索结果或分页位置

#### Scenario: Transfer progress leaves library search alone

- **WHEN** 作者正按书名或作者搜索，导入任务连续更新进度，作品集合、占位信息和搜索词未变
- **THEN** 只更新相应任务显示，不为进度重读书库、稿件或运行快照，也不重新规范化全部书名和作者
- **AND** 正式发布后按作品身份将占位替换为唯一可打开的作品，排序和搜索结果正确

### Requirement: Share ordinary reads only with proven coverage

应用 SHALL 分别调度书库、目录、当前文档、整书诊断、审阅快照和审阅详情。在同一后台实例、页面与作品位置内，若资源、目标、读取目的相同，且已有读取可证明覆盖本轮所需变化，应用 SHALL 共享该次工作。每组常规读取最多保留一个有效在途请求和一份合并后的待处理需求。不同目标文档的前台读取 MUST NOT 因该调度相互等待。

应用 SHALL 保留全局通知消费、运行快照更新、跨书判断与既有恢复路径。若不能确认覆盖，应用 SHALL 补读受影响的视图。仅凭触发时间接近、读取结束时的全局游标、相同目录元数据或快照中没有本书会话 MUST NOT 判定已经覆盖变化。

#### Scenario: A single scan covers both open and recovery

- **WHEN** 开书读取和快照超前引发的补读都已排队，同一 Worker 在所需变化之后才开始实际读取，期间没有新变化
- **THEN** 每种已覆盖的资源只实际读取一次，作者看到对应磁盘结果，运行快照仍正常更新

#### Scenario: A new demand does not cancel a valid reader

- **WHEN** 一次读取仍有使用者需要其结果，另一使用者先后要求覆盖两个更新的变化
- **THEN** 保留原读取，将两项新需求合为一次后续读取，分别按每位使用者的有效范围交付结果

#### Scenario: The directory changes after enumeration

- **WHEN** 已枚举章节的目录读取尚未完成，同书连续新增、删除或改名，相关通知在下一次扫描开始前到达
- **THEN** 用一次涵盖这些变化的后续读取取得正确列表和章序，即使旧扫描返回时的游标已包含全部通知
- **AND** 迟到的旧结果不能掩盖变化、误报删除或清除草稿

#### Scenario: A gap or an advanced snapshot crosses an unseen edit

- **WHEN** 当前书的正文变化未推送到界面，随后另一书的事件揭示断序，或运行快照游标超前，原读取无法证明已覆盖该变化
- **THEN** 即使当前书没有会话也补读磁盘与所需视图，无草稿时显示新正文，有草稿时保留文字并报告冲突，无需再聚焦

#### Scenario: A previous scope cannot satisfy a new one

- **WHEN** 后台重启、作品移动后恢复，或作者离开后重开同一作品，上一作用域的结果此时才返回
- **THEN** 新作用域独立取得所需视图，旧序号、旧结果和旧错误均不能满足或覆盖本轮读取，其他书中同 ID 的文档也保持隔离

### Requirement: Release obsolete readers independently of commits

应用 SHALL 分别核对每个使用者的当前页面、选择和读取代次。最后一个使用者退出后，应用 SHALL 撤销尚未启动的普通读取，在可中断处停止已失效的后台扫描并释放资源。已取消或过期的结果和错误 MUST NOT 改变有效数据、草稿基线、阅读位置或错误提示。仍有效的实际读取失败 SHALL 按原规则反馈。

写入、保存确认、审阅决定和提交后的核对 SHALL 独立于普通界面读取。共享或取消读取 MUST NOT 中断这些操作，MUST NOT 用普通回读替代提交修订、提交时的草稿代次与磁盘内容的核对。

#### Scenario: Release one reader and then the last

- **WHEN** 两个使用者共享一次目录扫描，第一个退出，随后最后一个也在扫描批次之间退出
- **THEN** 第一个退出不打断另一个，Worker 在批次间收到最后一位使用者的取消后不再开始后续批次，已打开的文件得到关闭
- **AND** 新请求仍可完成，迟到的旧取消不影响它，也不产生取消错误弹窗

#### Scenario: Cancel before execution and retry a real failure

- **WHEN** 原页面的最后一位使用者在 Worker 等待初始化时取消读取，重开页面后的新请求发生真实读取错误
- **THEN** Worker 在开始前收到取消的旧请求不执行扫描，新错误可见，后续有效刷新仍可成功

#### Scenario: Switch from A to B to C while A is saving

- **WHEN** 作者快速从 A 切到 B 再到 C，明确只改 A 正文的自动保存尚在进行，C 与此次写入无关，普通回读按 C、B、A 的顺序结束，其中包含过期失败
- **THEN** C 不等待前两章即可编辑，仅应用 C 的有效结果，切章本身不重拉目录或重启整书诊断
- **AND** A 的提交和实际读回继续，只更新 A 对应的保存状态，不丢失后续输入或改变 C 的选区和撤销记录

#### Scenario: An external edit follows a matched autosave

- **WHEN** 同一次自动保存有可匹配的连续受管通知，紧接着独立文件监听或窗口聚焦揭示仅正文发生的外部变化
- **THEN** 同次提交不重复触发整套加载，保存确认仍读取实际文件，后一次变化仍被核对
- **AND** 干净文档显示新修订，未解决的草稿保留并提示冲突，不能误报已保存

### Requirement: Refresh diagnostics and review details at their own scope

整书诊断 SHALL 在目录和当前页面就绪后延后执行，失效扫描不得覆盖新结果。审阅 SHALL 分别按作品和所需的会话、Run、审阅与稿件变化复用快照或详情。独立审阅事件、占用变化和决定后的更新 MUST NOT 因普通读取共享而丢失。

#### Scenario: A new file change supersedes deferred diagnostics

- **WHEN** 作者切章时已有整书诊断在执行，随后独立稿件变化引入断链
- **THEN** 切章本身不新增诊断，失效扫描停止，下一次有效诊断包含该变化，目录和正文在诊断期间仍可操作

#### Scenario: The editor and panel share one current review

- **WHEN** 当前文档和侧栏需要同一版本的同一 Run 详情，随后只有侧栏换到另一 Run
- **THEN** 原详情只读取一次，编辑区仍可使用有效详情，侧栏独立取得新目标

#### Scenario: Review publication supersedes shared details

- **WHEN** 旧详情尚未返回时，同书发布新审阅或完成保留、撤回决定
- **THEN** 更新相关快照、详情和占用，过期详情不能恢复旧决定入口，仅审阅状态变化不重建正文编辑器
- **AND** 若决定改变稿件，仍按提交回执与实际文件更新相应文档

### Requirement: Keep first-open resources independent of manuscript loading

从书库打开作品时，应用 SHALL 独立启动目录与已知目标文档读取，按既有规则恢复页面与阅读位置，不自动聚焦编辑器。后台诊断、AI 历史或编辑器模块加载 MUST NOT 成为发起这些读取或使用已就绪目录的前置条件。若采用资源预热，预热自身 MUST NOT 读取稿件、创建编辑器、发起模型调用或使后续正常加载无法重试。

#### Scenario: Open a remembered chapter before navigation completes

- **WHEN** 作者未配置模型，以源码或分屏模式打开无索引的千章作品，记住的章节可编辑，目录很慢，整书诊断也未完成
- **THEN** 直接读取该章，无需先读基本信息正文，文档和编辑器就绪即可编辑。若章节已缩短，恢复行号限制在有效范围内，不抢焦点或改变选区
- **AND** 目录未确认时不显示伪空，局部不可读不触发删除，确认缺失后按原规则回退并保护可复制的草稿

#### Scenario: Navigate before the editor is ready

- **WHEN** 编辑器模块尚未就绪，目录已返回，作者搜索并改选章节
- **THEN** 搜索与选章可用，正文就绪后只显示当前目标，不允许把上一章作为新章编辑

#### Scenario: Recover from failed speculative loading

- **WHEN** 启用预热后模块首次预取失败，作者随后正常打开作品且资源已可用
- **THEN** 正常加载能重试并打开编辑器，预热没有引发额外稿件读取、提前挂载或模型请求，主题和本地字体的首次显示保护保持生效

## MODIFIED Requirements

### Requirement: Chapter navigation is independent of body editing

当章节目录数据快照、目录状态、搜索词、选中章和界面语言均保持不变时，正文内容、草稿、生成预览或编辑模式的单独更新 SHALL 不重新从目录筛选章节、不重新执行逐章搜索匹配，也不重新生成章节列表行。同次打开作品期间，连续有效回读的章节身份、顺序和行数据等价，且搜索词、选中章和界面语言未变时，应用 SHALL 复用章节行和筛选结果。目录完整性、不可读条目、诊断和操作可用性 SHALL 独立采用最新有效结果。

章节导航 SHALL 响应搜索、选中项、界面语言及有效目录状态和数据变化。搜索 SHALL 沿用标题回退与全半角、大小写及首尾空白的处理方式，匹配后保留原目录章号与总章数。修改搜索词 SHALL 将列表滚动到顶部；同次打开作品期间切章或切到非章节区块 SHALL 保留搜索词，打开另一本作品 SHALL 不沿用上一作品的搜索词。

#### Scenario: Edit, undo, or switch modes without recalculating the list

- **WHEN** 大作品的章节导航输入不变，作者编辑正文、撤销或切换 Markdown 模式
- **THEN** 草稿和编辑、预览模式按既有规则更新，不重新筛选目录或重新生成章节列表行；即使搜索只匹配一章也如此

#### Scenario: Find and select a chapter while preserving the unsaved draft

- **WHEN** 关闭自动保存后，作者更改搜索词，用带首尾空白的全角或不同大小写词语只匹配原第 3 章，再用键盘选中该章、编辑正文并切章返回
- **THEN** 搜索时列表滚回顶部，匹配章仍显示原章号和原总章数；恢复完整列表后章序不变，返回原章时草稿仍在且未被自动保存

#### Scenario: Refresh the chapter list when the navigation changes

- **WHEN** 有效目录结果反映章节新建、改名、换序或删除，或目录读取状态发生变化
- **THEN** 列表按最新有效目录更新，搜索词继续生效，并保留加载、局部错误、读取失败和已确认无章节的区分；切换界面语言时章节区文案也随之更新

#### Scenario: Reuse equivalent chapter rows while updating file status

- **WHEN** 作者在千章目录中搜索，回读后可读章节的身份、顺序和行数据未变，但多了一份不可读文件
- **THEN** 不重复逐章匹配标题或生成列表行，搜索结果及原章号保留，局部错误和可执行的目录操作按最新结果更新
- **AND** 随后该文件修复并成为可读章节时，列表、计数、搜索结果和错误提示随之更新
