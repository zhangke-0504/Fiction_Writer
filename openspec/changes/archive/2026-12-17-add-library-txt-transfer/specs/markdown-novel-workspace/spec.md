## MODIFIED Requirements

### Requirement: Personal library and novel creation

书库 SHALL 展示个人作品，提供新建、导入、打开编辑、复制、移入回收站、打开作品本地目录和导出。新建弹窗 SHALL 要求小说名与简介，允许选填题材和文风，不显示作者、语言、一句话前提、目标读者或独立语调字段。V1 SHALL 省略「其他」书库分类入口和归档。

个人书库每本已就绪的小说 SHALL 在行尾显示一个 `…` 操作按钮，展开的菜单在简体中文下依次显示「编辑」「复制」「删除」「打开本地目录」「导出」。操作按钮和菜单项 SHALL 可用键盘操作。点击菜单外部 SHALL 关闭整组菜单。按 `Esc` SHALL 先关闭当前子菜单并将焦点还给「导出」，在主菜单按 `Esc` 则关闭主菜单并将焦点还给该行的操作按钮。点击书名 SHALL 直接进入该作品的编辑工作区。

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
- **THEN** 五项操作均按上述顺序完整显示在窗口内，可通过键盘选择，且只作用于该作品
- **AND** 点击菜单外部或按 `Esc` 能关闭菜单

#### Scenario: Open a renamed novel's Markdown directory

- **WHEN** 作者改名并保存后，从书库选择该作品的「打开本地目录」
- **THEN** 系统文件管理器打开此前保存该作品 Markdown 的同一实际目录，即使尚未配置任何模型

#### Scenario: Report an unavailable novel directory

- **WHEN** 作者选择「打开本地目录」时作品目录已不可用，或系统文件管理器打开失败
- **THEN** 作者在书库看到打开失败的提示

### Requirement: Asynchronous manuscript duplication in the library

作者点击「复制」后，书库 SHALL 无需二次确认或填写书名，在受理后立即显示同名副本占位，保留当前搜索并定位到新行所在页。占位 SHALL 使用新作品 ID、原书摘要和新创建时间参与个人列表排序、计数、搜索和分页。复制中 SHALL 在行尾原按钮位置显示旋转指示并提供本地化的「正在复制」状态。完成前 MUST NOT 允许通过书名、菜单或作品 ID 打开或修改副本。其他已就绪作品 SHALL 仍可操作，回收站不提供复制。

只有在整份已保存稿件复制完成后，书库 SHALL 将同一占位替换为可操作的作品，恢复书名入口和 `…`，不自动打开或抢回作者已离开的页面。失败时 SHALL 移除占位并给出提示。后台重启后 SHALL 按实际发布结果恢复列表，不显示半成品、重复条目或持续转圈。

#### Scenario: Follow a copy across navigation

- **WHEN** 作者从搜索结果的后续页复制一本书，复制尚未完成
- **THEN** 查询保持不变，副本按新时间出现在匹配结果中，数量增加一次，行尾转圈且无法打开副本
- **AND** 作者可以打开另一本书，复制期间返回仍可看到相同占位
- **AND** 完成后只存在一个对应新 ID 的可用副本，行尾恢复含「导出」的完整作品菜单，数量不重复增加

#### Scenario: Fail without publishing a partial book

- **WHEN** 复制时有必要稿件无法读取、复制期间发现源稿版本冲突、目标已存在或写入失败
- **THEN** 书库移除本次占位并显示错误，不发布不完整副本，不覆盖已有目录，也不回滚原书的其他修改
- **AND** 问题解除后作者可从原书重新发起复制

#### Scenario: Recover on either side of publication

- **WHEN** 后台在副本正式发布前中断，或在发布完成后、书库尚未收到通知时中断
- **THEN** 重启后前一种情况下没有可见副本或遗留占位，后一种情况下只显示一部完整可用的副本
- **AND** 两种情况下原书均保持独立可用

### Requirement: Library pagination within the viewport

The library SHALL search the full collection using the existing title and author matching rules, preserve newest-first order by last edit or creation time for personal books and by time moved for the trash, and paginate the matching results by the number of complete rows that fit in the available list area. Page navigation SHALL display the current and total page counts whenever there are multiple pages and SHALL keep its controls reachable without scrolling the library or the root document. Boundary controls SHALL be disabled at their respective ends.

#### Scenario: Browse more books than fit in one page

- **WHEN** the collection exceeds the number of books that fit in the window
- **THEN** the user can visit every book in the active tab’s newest-first order through previous and next controls, and every visible row fits entirely in the list area including its time, applicable copying or transfer status, and available actions or progress indicator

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

#### Scenario: Paginate active imports and keep exports usable

- **WHEN** 个人书库同时有复制、导入、导出任务，作者搜索、翻页或缩至 760 × 540
- **THEN** 导入占位按新 ID、受理时间、当前书名及已知作者参与个人列表计数、排序、搜索和分页，导出不增加行、不改变原书排序时间
- **AND** 行内状态及可用操作不越界，任务进度本身不重置搜索和页码；正式作品替换对应占位而不重复计数，取消或失败移除占位并在必要时收回越界页码

## ADDED Requirements

### Requirement: Import one TXT into the selected library

书库 SHALL 在个人页「新建小说」左侧提供次级按钮「导入」。悬停或键盘聚焦 SHALL 能获知「支持导入格式：TXT」。激活后 SHALL 直接打开系统单文件选择窗口并筛选 TXT，不显示应用内格式、分类或新建信息二次弹窗。只有明确支持导入的当前分类才可发起操作，目标 SHALL 在点击时确定并随任务保留。目前只允许个人，回收站不得导入，未知分类不得默认写入个人。取消选取 MUST NOT 产生任务、作品或失败提示。

#### Scenario: Start an import without a model or extra choices

- **WHEN** 未配置模型的作者在空的个人书库查看按钮提示，按键激活「导入」并选择一个 `.TXT` 文件
- **THEN** 只出现一次系统单选对话框，确认后后台受理个人书库导入，作者不必输入书名、简介或分章参数
- **AND** 作者转到回收站、设置或另一作品时任务继续，完成后作品只出现在个人书库，不自动打开、抢焦点或切换页面

#### Scenario: Cancel the picker or encounter a non-import destination

- **WHEN** 作者取消打开文件，或当前页是回收站
- **THEN** 前者保持原查询、页面和计数，后者没有导入入口；界面不出现「其他」页签
- **AND** 请求中缺失或不支持的分类不能创建任务或写入书库

### Requirement: Export format submenu and native save dialog

已就绪个人作品的「导出」菜单项 SHALL 仅显示左侧导出图标和文字，不显示右侧箭头。激活后 SHALL 展开当前仅含 `TXT` 的格式子菜单，选择 TXT 后才打开系统另存为窗口，默认建议 `书名.txt`。文件名 SHALL 适配 Windows 非法字符、保留名及长度限制，不更改书内原名；用户可修改位置和文件名，缺少扩展名时补 `.txt`，只提交 TXT 文件。已有文件的替换 SHALL 经用户对最终路径的确认。回收站、导入和复制占位 MUST NOT 提供导出。取消选择或放弃覆盖 MUST NOT 发起任务或改变已有文件。

#### Scenario: Export the intended book using the keyboard

- **WHEN** 两本书同名，作者在最小窗口以键盘打开最后一行的菜单，激活「导出」
- **THEN** 主菜单和 TXT 选项在视口内可用，`Esc` 能逐层关闭并恢复焦点，点外部可关闭整组菜单
- **AND** 选择 TXT 后出现预填文件名的另存为窗口，确认后只提交所选作品 ID 的导出，未配置模型也可执行

#### Scenario: Save under a legal name or cancel

- **WHEN** 含 Windows 不允许字符的书名需要另存为，作者修改建议文件名后取消或拒绝替换
- **THEN** 建议名合法且没有重复扩展名，原书名不变，书库、目标文件和任务列表都不变

### Requirement: Non-blocking library transfer feedback

书库 SHALL 分任务展示排队、处理阶段、可确定的进度和可取消时的操作；不能确定总量时不显示虚假百分比。导入占位不可打开或修改，导出期间原书 SHALL 仍可正常打开和编辑。离开书库后顶栏 SHALL 轻量显示活动任务数。导入完成、任务取消或失败 SHALL 非模态提示，错误在书库可回看。导出成功 MUST NOT 显示成功通知或提供定位导出文件的入口。提示 MUST NOT 抢焦点、改变选区或跳转。文案及无障碍名称 SHALL 随界面语言切换。

#### Scenario: Follow a transfer while writing

- **WHEN** 作者在导入时切换到另一书写作、回到书库又打开正在导出的原书
- **THEN** 任务没有重启，顶栏数量和书库行反映同一状态，未完成的新书没有书名入口或作品菜单，已就绪的原书仍有编辑入口
- **AND** 导入完成通知不打断输入，说明章节数及是否自动分段

#### Scenario: Finish an export silently

- **WHEN** 作者在书库或其他页面时，后台已完成 TXT 导出
- **THEN** 活动任务数和行内进度更新，原书可再次导出，不显示导出成功提示或「打开所在目录」按钮，也不替换同时显示的导入通知
- **AND** 原有「打开本地目录」仍指向作品的 Markdown 目录，导出失败仍会提示

#### Scenario: Review a failure after navigation

- **WHEN** 作者在设置页切换语言期间一个任务失败，随后回到书库
- **THEN** 失败任务的原因以当前语言可见，其他任务的进度和正常编辑不受影响，没有永久转圈的失败行
