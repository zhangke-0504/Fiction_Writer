## ADDED Requirements

### Requirement: Personal book creation and last edit times

个人书库 SHALL 在每本已就绪作品的作者和题材下方独立显示一行本地时间，没有作者和题材时紧跟简介。自新建或复制后尚无稿件变更时显示「创建于」，有变更时显示「最近编辑于」，简体中文和英文均显示日期和精确到秒的时间。个人列表和搜索结果 SHALL 按最近编辑时间从新到旧排列，无编辑记录时以创建时间参与同一排序。显示时间相同的作品仍按原始时间精度排序，原始时间也相同时依次按创建时间降序和作品 ID 升序稳定排列。回收站 SHALL 继续显示移入时间并按移入时间降序排列。

编辑时间 SHALL 反映已实际改变稿件的保存，包括基本信息、全书大纲、主体、伏笔、章节目录顺序和正文的增删改，以及 AI 已写入的改动和已提交的撤回。批次部分成功时 SHALL 只依据实际变化。只读访问、未保存草稿、无变化保存、完全失败的写入、聊天、记忆整理、复制原书、移入回收站和恢复操作自身 MUST NOT 更新原书的编辑时间。

#### Scenario: Distinguish a new book from an edited book

- **WHEN** 作者先创建甲，再创建乙，随后修改并保存甲的章节正文
- **THEN** 甲显示该次保存的「最近编辑于」并排在乙之前，乙显示自己的「创建于」
- **AND** 重启应用后两书的时间及相对顺序保留，未填题材和作者的书也显示时间

#### Scenario: Count only committed changes

- **WHEN** 一批 AI 写入仅成功修改一条伏笔，其余写入失败，随后作者撤回一项已落盘的正文改动
- **THEN** 成功修改和实际撤回分别更新该书编辑时间
- **AND** 随后的失败写入、同内容保存、只生成预览、未保存的输入和后台记忆整理均不推进时间

#### Scenario: Preserve the original time through reading and recycling

- **WHEN** 作者打开一本书阅读、聊天、返回书库，随后复制该书、移入回收站并恢复原书
- **THEN** 回收站只按移入时间排列，恢复后原书沿用此前的创建或编辑时间定位，副本时间独立

#### Scenario: Keep equal timestamps stable

- **WHEN** 同名作品的排序时间相同，作者重新查询或翻页
- **THEN** 创建时间较新的作品优先，创建时间也相同时按作品 ID 升序排列，重复刷新不颠倒顺序

### Requirement: Reconcile file changes and legacy library times

书库 SHALL 在没有可用时间记录的旧书上利用现存作品和稿件的文件时间尽力推算，区分可识别的后续编辑和仅创建状态。不得以安装、升级或读取时刻充当旧书的创建或编辑时间。时间记录缺失或损坏 MUST NOT 阻止打开可读的作品或改写其稿件。

应用 SHALL 在发现外部稿件内容或文件集合变化时更新对应作品的时间和排序，包括应用关闭期间发生、重启后能检测到的变化。重复通知、仅触碰文件时间以及非稿件文件变化 MUST NOT 造成新的编辑记录。

#### Scenario: Open an existing library without timing records

- **WHEN** 一部旧书只有初建的基本信息和空大纲，另一部旧书有创建后修改过的章节，两书均无时间记录
- **THEN** 在文件时间可用时，前者显示推算的创建时间，后者显示最近的稿件修改时间
- **AND** 再次打开书库不将两者时间改成当前时间，两书可照常打开

#### Scenario: Reconcile external manuscript changes

- **WHEN** 作者通过外部编辑器修改一本书的大纲，随后在应用关闭时删除该书的一章并重新打开应用
- **THEN** 应用识别每次可检测的变化后更新该书的编辑时间并重排，其他书的时间保持不变
- **AND** 对同一变化的再次通知或仅修改作品记忆文件不会重复计时

### Requirement: Duplicate only the saved Markdown manuscript

作者 SHALL 能在未配置模型时一键复制个人作品。副本 SHALL 使用全新的作品 ID 和独立目录，原样保留书名、完整简介、已有作者、题材、文风和其余基本信息，以及所有已保存的主体、伏笔、全书大纲、章节目录、章序和正文。除作品本身的身份外，书内各文档和情节点的 ID 及其引用 SHALL 保持一致。书名 MUST NOT 自动附加后缀。副本 SHALL 以受理复制的时间作为创建时间，首次独立编辑前无编辑时间。

复制 MUST NOT 携带源书的长期记忆、会话、附件引用、审阅记录、任务、写作检查点或恢复进度、模型偏好、阅读停留位置、未保存草稿及无关文件。复制操作 MUST NOT 发起模型请求、自动续跑任务或修改源书的稿件和状态。两书的后续修改、删除、恢复和清理 SHALL 按作品 ID 隔离。

#### Scenario: Preserve complete content and internal references

- **WHEN** 作者复制一本包含多段简介、同名章节、自定义章序、空章节、主体引用、伏笔和大纲情节点关联的作品
- **THEN** 副本与原书同名但作品 ID 和实际目录不同，完整简介及全部已保存稿件一致，目录顺序和各项引用在副本内仍有效
- **AND** 副本显示自己的创建时间，编辑副本的一章只改变副本的内容和时间

#### Scenario: Start an independent experiment from saved text

- **WHEN** 源书同时有 AI 已写入的待审正文、作者未保存的后续输入、记忆、历史会话、写作进度、模型偏好和停留位置，作者复制并打开副本
- **THEN** 副本保留已落盘的正文，不带待审标记或未保存输入，首次打开采用新书默认位置和偏好
- **AND** 副本没有原书的记忆、会话、附件引用或可恢复任务，源书的草稿和关联状态仍可用
- **AND** 永久清理任一作品后另一部仍可独立打开和编辑，保留其自身数据

### Requirement: Asynchronous manuscript duplication in the library

作者点击「复制」后，书库 SHALL 无需二次确认或填写书名，在受理后立即显示同名副本占位，保留当前搜索并定位到新行所在页。占位 SHALL 使用新作品 ID、原书摘要和新创建时间参与个人列表排序、计数、搜索和分页。复制中 SHALL 在行尾原按钮位置显示旋转指示并提供本地化的「正在复制」状态。完成前 MUST NOT 允许通过书名、菜单或作品 ID 打开或修改副本。其他已就绪作品 SHALL 仍可操作，回收站不提供复制。

只有在整份已保存稿件复制完成后，书库 SHALL 将同一占位替换为可操作的作品，恢复书名入口和 `…`，不自动打开或抢回作者已离开的页面。失败时 SHALL 移除占位并给出提示。后台重启后 SHALL 按实际发布结果恢复列表，不显示半成品、重复条目或持续转圈。

#### Scenario: Follow a copy across navigation

- **WHEN** 作者从搜索结果的后续页复制一本书，复制尚未完成
- **THEN** 查询保持不变，副本按新时间出现在匹配结果中，数量增加一次，行尾转圈且无法打开副本
- **AND** 作者可以打开另一本书，复制期间返回仍可看到相同占位
- **AND** 完成后只存在一个对应新 ID 的可用副本，行尾恢复四项菜单，数量不重复增加

#### Scenario: Fail without publishing a partial book

- **WHEN** 复制时有必要稿件无法读取、复制期间发现源稿版本冲突、目标已存在或写入失败
- **THEN** 书库移除本次占位并显示错误，不发布不完整副本，不覆盖已有目录，也不回滚原书的其他修改
- **AND** 问题解除后作者可从原书重新发起复制

#### Scenario: Recover on either side of publication

- **WHEN** 后台在副本正式发布前中断，或在发布完成后、书库尚未收到通知时中断
- **THEN** 重启后前一种情况下没有可见副本或遗留占位，后一种情况下只显示一部完整可用的副本
- **AND** 两种情况下原书均保持独立可用

## MODIFIED Requirements

### Requirement: Personal library and novel creation

书库 SHALL 展示个人作品，提供新建、打开编辑、复制、移入回收站和打开作品本地目录。新建弹窗 SHALL 要求小说名与简介，允许选填题材和文风，不显示作者、语言、一句话前提、目标读者或独立语调字段。V1 SHALL 省略「其他」书库分类入口、导入和归档。

个人书库每本已就绪的小说 SHALL 在行尾显示一个 `…` 操作按钮，展开的菜单在简体中文下依次显示「编辑」「复制」「删除」「打开本地目录」。操作按钮和菜单项 SHALL 可用键盘操作。点击菜单外部或按 `Esc` SHALL 关闭菜单，按 `Esc` 后焦点回到该行的操作按钮。点击书名 SHALL 直接进入该作品的编辑工作区。

书库 SHALL 移除底部「作品以 Markdown 保存在本机」提示。需要显示分页或书库读取提示时，书库 SHALL 提供相应控件。两者均无需显示时，列表 SHALL 使用原本用于页脚的空间。

「打开本地目录」SHALL 在系统文件管理器中打开当前作品保存 Markdown 文件的实际目录，根据作品身份定位，并且在未配置模型时也可用。目录不可用或系统无法打开时，书库 SHALL 显示失败提示。

#### Scenario: Create a novel with required fields only

- **WHEN** 用户填写非空小说名和简介，留空题材与文风并创建
- **THEN** 作品出现在个人书库，点击「编辑」能打开该作品，即使尚未配置任何模型

#### Scenario: Reject incomplete creation

- **WHEN** 用户未填写小说名或简介，或仅填写空白字符
- **THEN** 弹窗显示对应校验信息，书库和磁盘上不产生该作品

#### Scenario: Use the last visible book's actions

- **WHEN** 作者在最小受支持的窗口中打开书库最后一个可见作品的操作菜单
- **THEN** 四项操作均按上述顺序完整显示在窗口内，可通过键盘选择，且只作用于该作品
- **AND** 点击菜单外部或按 `Esc` 能关闭菜单

#### Scenario: Open a renamed novel's Markdown directory

- **WHEN** 作者改名并保存后，从书库选择该作品的「打开本地目录」
- **THEN** 系统文件管理器打开此前保存该作品 Markdown 的同一实际目录，即使尚未配置任何模型

#### Scenario: Report an unavailable novel directory

- **WHEN** 作者选择「打开本地目录」时作品目录已不可用，或系统文件管理器打开失败
- **THEN** 作者在书库看到打开失败的提示

### Requirement: Library pagination within the viewport

The library SHALL search the full collection using the existing title and author matching rules, preserve newest-first order by last edit or creation time for personal books and by time moved for the trash, and paginate the matching results by the number of complete rows that fit in the available list area. Page navigation SHALL display the current and total page counts whenever there are multiple pages and SHALL keep its controls reachable without scrolling the library or the root document. Boundary controls SHALL be disabled at their respective ends.

#### Scenario: Browse more books than fit in one page

- **WHEN** the collection exceeds the number of books that fit in the window
- **THEN** the user can visit every book in the active tab’s newest-first order through previous and next controls, and every visible row fits entirely in the list area including its time or copying status and its action button or spinner

#### Scenario: Search a book from another page

- **WHEN** the user changes the query from a later page to match books outside that page
- **THEN** the library shows the first page of matches from the complete collection in the same newest-first order and shows the existing empty-results state if nothing matches

#### Scenario: Resize or delete from the last page

- **WHEN** the user resizes the library window
- **THEN** the library recalculates the number of rows and shows the page containing the first previously displayed book if it still matches
- **AND** when deleting or refreshing leaves a page beyond the end of the results, the library shows the last valid page or the empty state

#### Scenario: Create a book and return from its editor

- **WHEN** the user creates a book from the library
- **THEN** the library clears the query and shows the page containing the created book
- **AND** when the user returns to the library from an opened book, the prior query and page are restored within the current bounds

#### Scenario: Use the list space when the footer is unnecessary

- **WHEN** 当前匹配结果能完整显示在一页且书库没有读取提示
- **THEN** 书库底部没有本机存储提示，列表使用原页脚空间显示作品
- **AND** 当匹配结果超过单页容量或出现读取提示时，相应控件可用
