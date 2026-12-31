# Markdown Novel Workspace Specification

## Purpose

规范个人书库及小说基本信息、主体、伏笔、全书大纲与章节的编辑体验。Markdown 是可重建的唯一稿件来源，不依赖模型或数据库。

## Requirements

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

### Requirement: Adaptive format menus for library transfers

个人书库 SHALL 在鼠标悬停「导入」按钮或已打开的作品菜单内「导出」项时直接展开按 `TXT`、`ZIP` 排列的格式菜单，保留点击和键盘激活。行尾 `…` 仍由点击或键盘打开。仅展开菜单 MUST NOT 触发对话框或创建任务。格式菜单优先向左，空间不足时 SHALL 换侧或调整方向及对齐，保持所有选项在窗口内可见、可达。悬停 MUST NOT 抢走输入焦点或改变选区。

#### Scenario: Move from a trigger into either format menu

- **WHEN** 作者正在搜索，鼠标经过「导入」并移动到 ZIP，或者从「导出」跨过按钮与子菜单的间隙再移到 TXT
- **THEN** 两项无需点击触发器即可选，跨越间隙时格式菜单保持展开，导出时父菜单仍在，悬停后点击触发器不会意外收起菜单
- **AND** 指针离开触发器和格式菜单后短暂延迟收起悬停子菜单，返回可取消收起。选择格式只触发一次相应操作，点击外部关闭整组菜单

#### Scenario: Fit menus near window edges

- **WHEN** 窗口缩至 760 × 540，作者在个人页打开导入菜单、在最后一行打开导出菜单，或在打开时调整窗口使首选方向空间不足
- **THEN** 两种格式完整显示，不被列表、页脚或窗口边缘截断，不遮挡触发项，导出父菜单与子菜单之间可用鼠标往返

#### Scenario: Navigate and dismiss without a pointer

- **WHEN** 作者用 Enter 或空格激活「导入」或「导出」，或从「导出」按右方向键
- **THEN** 焦点进入首项，支持上下方向键、Home、End 及键盘确认，鼠标离开不会关闭正在键盘操作的菜单。触发器与菜单具备本地化无障碍名称和可感知的展开状态
- **AND** Esc 关闭当前格式菜单并还焦对应触发器，导出子菜单也可按左方向键返回。再按 Esc 关闭作品菜单并还焦行尾按钮。关闭后指针未离开前不自动重开，Tab 可退出整组菜单

### Requirement: Import one TXT into the selected library

书库 SHALL 在个人页「新建小说」左侧提供次级按钮「导入」。悬停或激活按钮 SHALL 先展开格式菜单。选择 `TXT` 或 `ZIP` 后 SHALL 只打开一次系统单文件选择窗口，按选定格式筛选并核对扩展名，忽略扩展名大小写。无需额外的分类、新建信息或分章弹窗。只有明确支持导入的当前分类才可发起操作，目标 SHALL 在选定格式时确定并随任务保留。目前只允许个人，回收站不得导入，未知分类不得默认写入个人。取消选取 MUST NOT 产生任务、作品或失败提示。

#### Scenario: Start an import without a model or extra choices

- **WHEN** 未配置模型的作者在空的个人书库用键盘激活「导入」，选择 `TXT` 并打开一个 `.TXT` 文件
- **THEN** 只出现一次系统单选对话框，确认后后台受理个人书库导入，作者不必输入书名、简介或分章参数
- **AND** 作者转到回收站、设置或另一作品时任务继续，完成后作品只出现在个人书库，不自动打开、抢焦点或切换页面

#### Scenario: Cancel the picker or encounter a non-import destination

- **WHEN** 作者取消打开文件，或当前页是回收站
- **THEN** 前者保持原查询、页面和计数，后者没有导入入口，界面不出现「其他」页签
- **AND** 请求中缺失或不支持的分类不能创建任务或写入书库

#### Scenario: Pick a ZIP without starting a TXT import

- **WHEN** 作者悬停「导入」后选择 `ZIP`，系统返回一个 `.ZIP` 文件
- **THEN** 对话框仅筛选 ZIP，任务按所选格式和原目标分类受理，切换页面不改变去向
- **AND** 若系统返回其他后缀或多个文件，拒绝本次选择，不启动错误的解析器

### Requirement: Export format submenu and native save dialog

已就绪个人作品的「导出」菜单项 SHALL 仅显示左侧导出图标和文字，不显示右侧箭头。悬停或激活「导出」 SHALL 展开格式子菜单。选择 `TXT` 或 `ZIP` 后才打开系统另存为窗口，分别筛选并建议 `书名.txt` 或 `书名.zip`。文件名 SHALL 适配 Windows 非法字符、保留名及长度限制，不更改书内原名。用户可修改位置和文件名，缺少扩展名时补所选后缀，只提交扩展名与所选格式匹配的文件。已有文件的替换 SHALL 经用户对最终路径的确认。回收站、导入和复制占位 MUST NOT 提供导出。取消选择或放弃覆盖 MUST NOT 发起任务或改变已有文件。

#### Scenario: Export the intended book using the keyboard

- **WHEN** 两本书同名，作者在最小窗口以键盘打开最后一行的菜单，激活「导出」
- **THEN** 主菜单和 TXT、ZIP 选项在视口内可用，`Esc` 能逐层关闭并恢复焦点，点外部可关闭整组菜单
- **AND** 选择 TXT 后出现预填文件名的另存为窗口，确认后只提交所选作品 ID 的导出，未配置模型也可执行

#### Scenario: Save under a legal name or cancel

- **WHEN** 含 Windows 不允许字符的书名需要另存为，作者修改建议文件名后取消或拒绝替换
- **THEN** 建议名合法且没有重复扩展名，原书名不变，书库、目标文件和任务列表都不变

#### Scenario: Confirm the final ZIP path for the selected book

- **WHEN** 作者在两本同名书中选择第二本的「导出」和 `ZIP`，输入无后缀文件名，补齐 `.zip` 后目标已存在
- **THEN** 仅在确认最终路径后受理第二本书的 ZIP 导出，拒绝替换或选择其他后缀均不写文件
- **AND** 该书导出活动期间无法重复发起 TXT 或 ZIP 导出，编辑及其他书的操作仍可用

### Requirement: Non-blocking library transfer feedback

书库 SHALL 分任务展示格式、排队、处理阶段、可确定的进度和可取消时的操作，不能确定总量时不显示虚假百分比。导入占位不可打开或修改，导出期间原书 SHALL 仍可正常打开和编辑。离开书库后顶栏 SHALL 轻量显示活动任务数。导入完成、任务取消或失败 SHALL 非模态提示，错误在书库可回看。导出成功 MUST NOT 显示成功通知或提供定位导出文件的入口。提示 MUST NOT 抢焦点、改变选区或跳转。文案及无障碍名称 SHALL 随界面语言切换。

#### Scenario: Follow a transfer while writing

- **WHEN** 作者在导入时切换到另一书写作、回到书库又打开正在导出的原书
- **THEN** 任务没有重启，顶栏数量和书库行反映同一状态，未完成的新书没有书名入口或作品菜单，已就绪的原书仍有编辑入口
- **AND** 导入完成通知不打断输入。TXT 说明章节数及是否自动分段，ZIP 分别报告章节、主体和伏笔数量，不把文件进度当作章数

#### Scenario: Finish an export silently

- **WHEN** 作者在书库或其他页面时，后台已完成 TXT 或 ZIP 导出
- **THEN** 活动任务数和行内进度更新，原书可再次导出，不显示导出成功提示或「打开所在目录」按钮，也不替换同时显示的导入通知
- **AND** 原有「打开本地目录」仍指向作品的 Markdown 目录，导出失败仍会提示

#### Scenario: Import a project with no chapters

- **WHEN** ZIP 含基本信息、全书大纲、两个人物和一条伏笔，正文目录为空
- **THEN** 完成提示报告 0 章、2 个主体、1 条伏笔，作品可正常打开，不出现 TXT 自动分段提示

#### Scenario: Review a failure after navigation

- **WHEN** 作者在设置页切换语言期间一个任务失败，随后回到书库
- **THEN** 失败任务的原因以当前语言可见，其他任务的进度和正常编辑不受影响，没有永久转圈的失败行。ZIP 结构、文档或解压错误不会显示为 TXT 分章或编码问题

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

### Requirement: Reuse verified file facts for library time reconciliation

书库 SHALL 在确认文件清单、修订和核对范围有效时复用相同的读取结果，并沿用实际稿件变化的时间规则。目录枚举失败、局部解析失败或尚未检查的文件 MUST NOT 被当作已删除。时间记录缺失、损坏或写入失败不得阻止可读作品打开或改变已完成的提交结果。

#### Scenario: Avoid counting a managed save twice

- **WHEN** 一次保存改变了正文，随后收到重复通知，文件仅被触碰时间戳，又发生同内容保存及非稿件文件变化
- **THEN** 只为实际变化更新一次编辑时间，已核实且适用的清单和修订可复用，其他作品的时间保持不变

#### Scenario: Recover a missing or damaged history

- **WHEN** 旧书缺少有效历史记录，或稿件提交后历史文件写入失败
- **THEN** 旧书仍可打开，历史恢复时按已有文件和已确认的变更核对时间，不把读取时刻当成编辑时间，也不重放稿件写入

#### Scenario: Reconcile an external change after a failed scan

- **WHEN** 已有有效历史记录的作品在应用关闭期间被外部删除一章，重启后首次枚举失败，随后完整核对成功
- **THEN** 失败扫描不产生虚假删除或编辑时间，成功核对后识别实际删除并更新排序，后续重复通知不再次计时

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
- **AND** 完成后只存在一个对应新 ID 的可用副本，行尾恢复含「导出」的完整作品菜单，数量不重复增加

#### Scenario: Fail without publishing a partial book

- **WHEN** 复制时有必要稿件无法读取、复制期间发现源稿版本冲突、目标已存在或写入失败
- **THEN** 书库移除本次占位并显示错误，不发布不完整副本，不覆盖已有目录，也不回滚原书的其他修改
- **AND** 问题解除后作者可从原书重新发起复制

#### Scenario: Recover on either side of publication

- **WHEN** 后台在副本正式发布前中断，或在发布完成后、书库尚未收到通知时中断
- **THEN** 重启后前一种情况下没有可见副本或遗留占位，后一种情况下只显示一部完整可用的副本
- **AND** 两种情况下原书均保持独立可用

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

### Requirement: Library search and editable basic information

书库 SHALL 按小说名和文件中已有的作者元数据做部分匹配，不匹配题材，不为无作者作品捏造作者信息。小说工作区 SHALL 提供「基本信息」详情页，在文档区编辑简介，在「编辑基本信息」弹窗中只编辑小说名、题材和文风。小说名与简介 SHALL 分别在各自的保存操作中校验非空白；题材和文风 SHALL 可留空。

属性保存 SHALL 保留已保存的简介及其他元数据，不提交简介草稿；简介保存 SHALL 保留已保存的属性，并保存 Markdown 原文，不因校验而裁剪正文。弹窗取消或关闭 SHALL 只舍弃未提交的弹窗输入，简介草稿不受影响。弹窗打开时 `Ctrl+S` SHALL 只提交弹窗；弹窗关闭时 `Ctrl+S` SHALL 遵循 Markdown 正文的模式限制。

两条保存路径 SHALL 使用同一个 `book.md` 的预期修订防止覆盖。应用 SHALL 仅在确认属性提交的预期修订与简介草稿基线一致、读回的是本次提交的修订、已保存的简介与草稿基线一致时，更新简介草稿的修订基线，且继续显示未保存状态。当检测到外部更新或无法证明读回的是本次提交时，应用 SHALL 保留草稿及原基线，不将它视为已保存或自动移到外部修订。弹窗提交发生冲突时 SHALL 保持打开、保留输入并显示冲突，不得自动按新修订重试旧输入。

#### Scenario: Search title or existing author but not genre

- **WHEN** 用户用一个词的片段查询，且该词分别出现在三个作品的书名、已有作者和题材中
- **THEN** 对应词片段可以匹配书名或已有作者，仅在题材中出现的匹配词不使作品命中

#### Scenario: Save and reopen basic information without a model

- **WHEN** 未配置模型的作者修改小说名、题材和文风并保存，再修改并保存简介，然后关闭并重新打开应用和作品
- **THEN** 导航和书库使用新书名，详情展示已保存的简介，弹窗显示已保存的属性，作品身份和引用未改变

#### Scenario: Rename a novel while its synopsis has unsaved changes

- **WHEN** 关闭自动保存后，作者编辑简介但未保存，切到预览，用「编辑基本信息」弹窗和 `Ctrl+S` 保存新书名
- **THEN** 新书名生效，磁盘上的简介不变，预览仍显示未保存的简介草稿
- **AND** 作者切回源码或分屏后可以保存该草稿，且新书名及其他属性不变

#### Scenario: Cancel or submit invalid basic information independently

- **WHEN** 作者取消修改过属性的弹窗，或尝试保存空白小说名、空白简介
- **THEN** 取消不改写磁盘也不改动简介草稿；空白小说名或空白简介只在各自的保存入口报错，不提交不合格内容，也不丢弃输入

#### Scenario: Preserve both unsaved inputs on a background update

- **WHEN** 作者有未保存的简介草稿和属性弹窗输入，后台或外部编辑器更新 `book.md` 后，作者尝试保存旧弹窗
- **THEN** 应用报告冲突并保留弹窗输入和简介草稿，磁盘保留外部版本；关闭弹窗后，作者仍可复制简介草稿或选择重载磁盘版本

#### Scenario: Do not mistake a later metadata write for the local commit

- **WHEN** 作者在有简介草稿时保存属性，随后外部只修改 `book.md` 的属性，并且该修改先于应用读回本次保存结果
- **THEN** 应用不把简介草稿移到外部更新的修订，继续保留草稿并提示冲突，不能用旧简介草稿覆盖外部版本

### Requirement: Story assets and whole-book outline

工作区 SHALL 提供「基本信息」「主体」「伏笔」「大纲」「章节」，并将 Session 历史留在 Harness。用户 SHALL 能在主体区列出、查看、新建、更新、硬删除有名字和说明的人物、物品或场景；能在伏笔区管理多条伏笔，并关联主体及埋设和回收章节；能读写一份全书大纲。

已有主体和伏笔的说明 SHALL 在详情页的 Markdown 工作区编辑和保存。主体属性弹窗 SHALL 只编辑名称和主体类型。伏笔属性弹窗 SHALL 只编辑名称、关联主体、埋设章节和回收章节。新建弹窗 SHALL 继续允许填写说明。伏笔详情中的当前关联关系 SHALL 在三种 Markdown 模式均可查看。

属性保存 SHALL 修改可编辑的属性字段并保留已保存说明，说明保存 SHALL 保留已保存的属性。若应用确认一次成功的属性提交与草稿源自同一修订，且磁盘说明仍与草稿基线一致，应用 SHALL 将未保存说明保留为草稿并更新其修订基线。未能确认这些条件或发现文档存在冲突时 SHALL 保留草稿和已有的修订保护。

#### Scenario: Edit asset types and linked foreshadowing

- **WHEN** 用户建立人物、物品、场景和两条伏笔，将其中一条关联物品与现有章节，再编辑组内主体和全书大纲
- **THEN** 列表按类别显示主体，两个伏笔分别可见且关系可查，重新打开仍可读取保存后的名称、说明、关系和大纲

#### Scenario: Save asset attributes and a description independently

- **WHEN** 作者在主体或伏笔详情页编辑说明，暂不保存，打开铅笔弹窗更改属性并保存
- **THEN** 弹窗只提供该类资产的属性字段，磁盘仍保有之前保存的说明。未保存说明保留在详情页且可在关闭弹窗后显式保存，保存说明后保留新属性

#### Scenario: Preserve a description on a conflicting attribute save

- **WHEN** 作者有未保存说明并打开属性弹窗，另一写入在弹窗保存前修改同一文档的磁盘说明
- **THEN** 应用提示冲突，保留说明草稿，磁盘保留新版本，过期弹窗数据无法覆盖它

### Requirement: Chapter list and Markdown body editor

用户 SHALL 能在章节列表新建、查找、打开、改名和排序章节，并在明确确认后硬删除所选章节。选中章节 SHALL 直接进入章节正文的 Markdown 工作区。作者 SHALL 能在源码和分屏模式中直接编辑并显式保存正文，无需在修订、定稿或名为「章节正文」的独立表单中操作。切换章节或页面时，开启自动保存 SHALL 立即安排原章可保存的作者修改。无论开关状态，应用 SHALL 在当前生命周期内保留尚未确认的正文缓冲。

#### Scenario: Persist chapter text, name and order

- **WHEN** 用户新建两章，编辑正文并保存，按标题片段查找，改名并调换顺序，再重新打开作品
- **THEN** 列表保留修改后的标题和顺序，选中的章节仍有原 Markdown 正文，章节身份不因改名或排序改变

#### Scenario: Switch away with unsaved text

- **WHEN** 关闭自动保存后，用户输入正文但未保存，查看另一资产或返回书库后再回到原章
- **THEN** 编辑器保留未保存文本，磁盘未把未保存输入当作已提交正文

#### Scenario: Delete the selected chapter

- **WHEN** 作者从目录选中一章，发起删除并明确确认
- **THEN** 一次确认同时涵盖目录项和正文；提交成功后章节文件实际移除，列表和选中状态更新，不因编辑器曾打开该章而自动重建

### Requirement: Confirm manual removal of a manuscript document

作者在工作区手动删除主体、伏笔或章节时，应用 SHALL 先显示确认对话框，指明类型、名称、将永久删除的内容、解除相关引用的影响及操作不可撤销。章节 SHALL 明示目录项和已保存正文会一并移除，显示已保存版本的正文字符数，并在章序已知时显示章序。有未保存修改时 SHALL 单独提示，不能把草稿或生成预览计作已保存正文。确认删除后，现有草稿仍 SHALL 按文档缺失规则可供复制。

删除和清空大纲的确认对话框 SHALL 使用当前界面语言，默认聚焦「取消」，危险操作须明确命名。取消、关闭、按 `Esc` 或点击遮罩 SHALL 退出确认并在入口仍可用时恢复原操作焦点，不提交、不丢弃草稿。确认前 MUST NOT 发出本次写入，弹窗中的保存快捷键不得触发后台保存，重复操作最多提交一次。此确认仅适用于桌面工作区的手动操作，MUST NOT 拦截普通文本编辑、外部变更、Harness 或 Writer MCP 工具操作。

确认 SHALL 绑定发起操作时的作品、文档身份及所示修订。若目标、修订或相关草稿已变化，旧确认 MUST NOT 用于新的目标或版本。冲突、失败或部分提交时 SHALL 提示并按实际结果刷新，不能静默重试或宣称全部成功。

#### Scenario: Cancel removing a subject or clue with edits

- **WHEN** 作者在有未保存说明的主体或伏笔详情点击删除
- **THEN** 弹窗显示该条目的名称、删除后果和未保存提示，初始焦点为取消；此时按 `Ctrl+S` 不保存说明，直接按回车只取消
- **AND** 分别通过关闭、`Esc` 或点击遮罩退出时，文件、关联、选中条目及草稿均保持原状

#### Scenario: Remove only the named item once

- **WHEN** 作者明确确认删除某主体或伏笔，并在提交返回前重复激活确认
- **THEN** 只提交一次；成功后移除目标并解除对它的明确引用，保留其他条目和无关正文

#### Scenario: Confirm a chapter deletion without losing the unsaved draft

- **WHEN** 作者选中第 12 章，修改正文但未保存，点击删除章节
- **THEN** 弹窗显示章序、标题、已保存正文字符数、未保存提示及目录和正文将同时移除的后果，确认前章节和关联仍存在
- **AND** 确认成功后，章节不再出现在目录，关联的伏笔保留且不再指向该章，作者仍能复制未保存草稿但不能用保存操作重建该章

#### Scenario: Reject a stale confirmation even before a refresh arrives

- **WHEN** 弹窗打开后，外部编辑器或后台写入了目标的新修订，作者在界面收到更新前确认删除
- **THEN** 新修订不会被删除，应用提示变化并刷新，不自动按新修订重试；换到另一文档后原确认也不能删除新目标

#### Scenario: Report partial failure during reference cleanup

- **WHEN** 已确认的删除在部分引用变更提交后失败，目标文件仍存在
- **THEN** 应用报告部分结果，按实际磁盘内容刷新，仍显示存在的目标，不将失败当作删除完成

### Requirement: Confirm saving a newly blank whole-book outline

在源码或分屏中，作者通过保存按钮或 `Ctrl+S` 显式提交可保存的大纲草稿时，若已保存 Markdown 正文含非空白字符而草稿为空或只有空白，应用 SHALL 先确认「清空大纲」，说明将清空已保存内容、解除失效的情节点关联但不会删除章节正文。确认适用与手动删除相同的取消、防重和修订保护。应用 SHALL 只保存确认时匹配的草稿，保留大纲文件；MUST NOT 增加删除或清空大纲的独立入口。

#### Scenario: Cancel and undo a blank outline draft

- **WHEN** 作者将非空大纲全选删除或替换为若干空格和换行
- **THEN** 编辑过程中不弹窗；点击保存或按 `Ctrl+S` 才出现清空确认
- **AND** 取消后原文件和关联未变，空白草稿仍未保存，可通过撤销恢复文字

#### Scenario: Save a confirmed empty outline

- **WHEN** 作者确认保存已清空的大纲，且草稿及保存版本未变化，提交成功
- **THEN** 仍可打开该书的空白大纲，失效的情节点关联按原规则解除，已有关联章节的正文保留

#### Scenario: Do not prompt outside a nonblank-to-blank save

- **WHEN** 作者保存仍含非空白源码的大纲（包括仅剩 Markdown 注释）、修改原本就为空白的大纲、在纯预览按 `Ctrl+S` 或对冲突草稿尝试保存
- **THEN** 不出现清空确认，前两种沿用普通保存规则，预览和冲突状态均不提交正文

### Requirement: Chapter navigation is independent of body editing

当章节目录数据快照、目录状态、搜索词、选中章和界面语言均保持不变时，正文内容、草稿、生成预览或编辑模式的单独更新 SHALL 不重新从目录筛选章节、不重新执行逐章搜索匹配，也不重新生成章节列表行。同次打开作品期间，连续有效回读的章节身份、顺序和行数据等价，且搜索词、选中章和界面语言未变时，应用 SHALL 复用章节行和筛选结果。目录完整性、不可读条目、诊断和操作可用性 SHALL 独立采用最新有效结果。

章节导航 SHALL 响应搜索、选中项、界面语言及有效目录状态和数据变化。搜索 SHALL 沿用标题回退与全半角、大小写及首尾空白的处理方式，匹配后保留原目录章号与总章数。修改搜索词 SHALL 将列表滚动到顶部；同次打开作品期间切章或切到非章节区块 SHALL 保留搜索词，打开另一本作品 SHALL 不沿用上一作品的搜索词。

工作区 SHALL 在有效目录元数据变化时更新文档的分类与定位结果。正文的单独更新 MUST NOT 重算主体、伏笔分类、文档和章序查找。搜索输入、标题来源和语言不变时，选中章变化 MUST NOT 重新匹配所有标题，也不得重建无关行。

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

#### Scenario: Change the selected chapter without repeating search matching

- **WHEN** 作者在千章作品的搜索结果中切换选中章，目录、搜索词和语言均未变化
- **THEN** 搜索结果、原章序、总数和列表滚动保持，选中状态仅在相应行更新
- **AND** 编辑当前章不会重算其他文档分类或重复扫描目录以定位正文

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

### Requirement: Rebuild bounded manuscript views from saved files

工作区 SHALL 从当前作品的 Markdown 按需建立有界、可丢弃的目录、修订、引用和正文缓存。目录元数据、全文可读性和引用检查进度 SHALL 分别判断。索引缺失、损坏或被淘汰 MUST NOT 阻止作者打开、编辑和按原规则保存可用文档，也不得要求先完成整书索引或改写原稿。

#### Scenario: Open and save while the first scan is incomplete

- **WHEN** 未配置模型的作者首次打开只有 Markdown 的旧书，目录已有可用条目，整书扫描尚未完成
- **THEN** 作者可以选择、编辑和保存已有章节，目录和当前文档不等待其他普通正文的扫描
- **AND** 未检查的文档不视为无引用，不可读的条目得到局部提示，尚未读全的目录不作为删除依据

#### Scenario: Evict cached data while reading several large books

- **WHEN** 作者连续打开多部大书，近期正文超出字节预算，部分正文或引用数据已被回收
- **THEN** 缓存占用保持有界，仍能按需取得与直接读取一致的内容和诊断，缺失的依赖信息不用于放行提交
- **AND** 既有稿件、草稿、审阅和编辑时间不因淘汰而改变

### Requirement: Reuse only current manuscript revisions in the correct book

索引结果 SHALL 绑定后台实例、作品身份及位置、文档类型和稳定 ID，并在适用时绑定已核实的内容修订。应用 SHALL 拒绝读取期间发生变化、已失效或在新结果之后才返回的旧结果。文件时间、标题、路径相同或收到连续通知本身 MUST NOT 取代必要的磁盘核对。

#### Scenario: Discard a read that crosses a replacement

- **WHEN** 后台正在读取某章，受管保存或外部程序替换该章，旧扫描随后才结束
- **THEN** 旧结果不能覆盖新目录、正文、引用或错误，下一次有效核对以实际文件为准，即使文件大小和修改时间相同

#### Scenario: Invalidate the correct scope after a missed change

- **WHEN** 一批监听事件涉及两份文档，随后又发生无法定位的变更、监听失效、通知断序或后台重启
- **THEN** 两份文档的变更都得到核对，作用域无法确认时扩大核对并补齐缺失结果
- **AND** 聚焦或快照超前要求的新核对不会被尚未覆盖该变化的旧缓存抵消，当前正文与草稿按真实修订处理

#### Scenario: Keep copies and new locations isolated from late scans

- **WHEN** 旧扫描期间作品被复制、移入回收站并恢复，或永久删除后在相同路径重建
- **THEN** 新位置不接受旧扫描的结果或错误，已删除文档不会复活，副本与原书中 ID 相同的文档独立
- **AND** 复制和 TXT 导出仍核对一致的实际稿件，不发布旧缓存或草稿

#### Scenario: Read derived data for a saved revision

- **WHEN** 搜索、作品记忆或审阅请求某份稿件的已保存数据，缓存修订已过期，同时存在未保存草稿或生成预览
- **THEN** 只提供与请求范围和有效修订相符的数据，无法核实时沿用原读取或不可用结果
- **AND** 草稿、预览和过期内容不充当已保存的原文证据，取材范围与审阅归属保持不变

### Requirement: Workspace refresh is scoped to the current book when notification scope is known

查看某部作品时，若受管提交或文件监听的作品变更通知可明确归属另一部作品，且是已建立序号基线的同一 Worker 的下一条连续事件，应用 MUST NOT 仅因该通知重读当前作品的目录、所选文档、整书诊断或审阅数据。Windows 上仅大小写不同的合法作品 ID MUST NOT 被据此判为另一作品。应用 SHALL 照常记录通知收据、消费全局序号并维持运行快照更新，不取消任何其他刷新触发。

若作品归属、Worker 身份或序号连续性不能确认，应用 SHALL 沿用既有回读与恢复机制，包括推送断档及快照游标追过已消费推送的情形。应用 SHALL 保留同书变更、书库页、后台重启、窗口聚焦、配置变更、本地保存和独立审阅通知的既有行为。对可确认为同一次自动保存的本地刷新和连续推送，应用 SHALL 合并重复回读，保留该提交的核对和有效更新，MUST NOT 仅凭接收时间接近忽略独立变更。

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

#### Scenario: Reconcile one local autosave without hiding another edit

- **WHEN** 千章作品的同一次正文自动保存同时触发本地完成刷新和可归属该次提交的连续推送，目录数据未变，随后又出现独立的外部修改
- **THEN** 不为同一次提交重复发起目录、正文或整书诊断回读，未变的目录不重复筛选和生成列表行；独立修改仍按实际文件刷新或提示冲突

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

### Requirement: Refresh file diagnostics from changed dependencies

工作区 SHALL 只重算可确定受影响的文档和依赖，保留指向缺失目标的来源。影响范围无法确认时 SHALL 通过可取消的延后扫描补齐，完成后与直接扫描得到一致的局部错误、断链和重复情节点诊断。未完成、取消或过期的结果 MUST NOT 宣告全书正常或覆盖有效结果。

#### Scenario: Repair a broken link without an independent watcher event

- **WHEN** 作者从正文中移除最后一处断链并自动保存，已匹配的本地提交通知未触发整套刷新，独立监听事件尚未到达
- **THEN** 当前文档的旧断链提示得到清除，无关文档的提示保留，普通切章不触发全书重算

#### Scenario: Restore a missing or unreadable target

- **WHEN** 外部操作使一个被多份文档引用的目标消失、改 ID 或变得不可读，随后按原身份恢复可读
- **THEN** 相关来源先显示断链，恢复后清除已修复的错误，重复目标按原规则去重，未改的无关正文无需重读

#### Scenario: Reconcile changed and duplicate beats

- **WHEN** 大纲中的情节点经历新增、重复、移除和恢复，期间旧诊断被取代或部分反向依赖已淘汰
- **THEN** 正确更新重复 ID 和章节、伏笔字段的关联错误，覆盖不足时补扫，迟到的旧结果不能恢复已消失的错误
- **AND** 补扫期间目录和正文保持可操作，取消后不妨碍有效提交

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

### Requirement: Three Markdown workspace modes

作品简介、章节正文、全书大纲、主体说明和伏笔说明 SHALL 在文档区域右上角提供「源码」「分屏」「预览」三个可用键盘操作的切换控件，并明确显示当前模式。源码模式 SHALL 允许编辑 Markdown。分屏模式 SHALL 将源码编辑器与实时渲染并排显示。预览模式 SHALL 只显示渲染内容，正文不可编辑，界面保存操作和 `Ctrl+S` 均不可在此模式提交正文。基本信息、主体和伏笔的属性编辑入口 SHALL 在三种模式中可用。

上述五类文档 SHALL 共用一项本机显示模式偏好，首次默认分屏，跨文档及应用重启恢复用户选择。可用宽度不足以并排显示两个面板时，分屏偏好 SHALL 暂以源码显示，提示用户临时布局，并保持三个模式控件可用。空间恢复时 SHALL 恢复分屏。用户明确选择源码或预览时 SHALL 更新偏好，后续空间变化沿用该选择。

从纯预览主动定位待审改动 SHALL 等同于用户选择正常源码模式，更新当前模式、工具栏和本机偏好。不存在单独的只读源码审阅模式。已有源码或分屏选择 SHALL 保持不变。文档恢复、后台发布、审阅刷新和已被后续模式选择取消的定位 MUST NOT 代替用户切换模式。未提交的章节流式预览仍保持只读。

同一文档的模式切换 SHALL 保留未保存正文、源码光标和撤销历史，并恢复相应的阅读位置。分屏和预览 SHALL 渲染当前未保存草稿，没有草稿时显示当前文档内容，章节生成预览遵循 Harness 的适用条件。开启自动保存时，从源码或分屏显式进入纯预览前 SHALL 安排保存已有的合格输入，不等待完成；该请求可以在预览期间完成。除此以外，切换模式、调整侧栏宽度、开关 AI 面板或改变窗口大小本身 MUST NOT 改变草稿、磁盘正文或保存状态。

稿件渲染 SHALL 支持标题、段落、强调、列表、引用、行内代码、围栏代码块和 GFM 表格。原始 HTML SHALL 保持惰性，大纲情节点注释 SHALL 保留在 Markdown 源码中并在渲染中隐藏。

全书大纲的分屏预览和纯预览 SHALL 兼容以单行章节标记 `<!-- chapter:章节ID -->` 开头、且同一源码行随后有概要正文的无序列表项。预览 SHALL 隐藏该标记并把章号和概要渲染在原列表项内，不改写源码，不改变原始 HTML 的处理，也不丢失分屏所用的源行位置。代码中的字面标记不适用此兼容行为。

实际显示源码模式时 SHALL 跳过隐藏 Markdown 预览的派生、解析和锚点测量。分屏可合并尚未渲染的中间版本，SHALL 在持续输入期间继续更新并在停止输入后渲染最新正文。预览 MUST NOT 倒退到已经取代的渲染版本，也不得在切换文档、模式或取消生成预览后采用已失效的结果。显式进入纯预览时 SHALL 优先渲染当前正文。

分屏的预览锚点和行号 SHALL 对应实际显示的 Markdown 版本。两侧文档版本不匹配时 MUST NOT 用旧版锚点定位新版正文。跟进当前版本后 SHALL 恢复按逻辑源码位置双向滚动，保留主动滚动的方向、快速跳转校准和底部对齐。

#### Scenario: Render the same unsaved draft across modes

- **WHEN** 关闭自动保存后，作者首次在有足够空间的窗口打开其中一类文档，在分屏中输入包含 Markdown 结构的文本，再切换到预览及源码
- **THEN** 分屏默认并排显示两栏，预览实时更新。纯预览显示同一份草稿，不能编辑或保存正文。返回源码时恢复草稿、光标和撤销历史，磁盘保持上一次保存的正文

#### Scenario: Keep the chosen mode across documents and restarts

- **WHEN** 关闭自动保存后，作者留下未保存草稿并选择预览，未发起待审定位即切换到另一类文档，再回到原文档，随后关闭并重启应用
- **THEN** 本次应用生命周期内，各文档按同一偏好进入预览，回到原文档时仍显示它的未保存草稿
- **AND** 重启后应用恢复本机预览偏好，文档从磁盘读取

#### Scenario: Adapt split mode to available space

- **WHEN** 作者将侧栏拖宽或缩小窗口，以致分屏无法正常显示，然后重新释放足够的空间
- **THEN** 暂时显示源码及窄窗口提示，三种切换控件仍可操作，恢复足够空间后重新并排显示源码和预览
- **AND** 如果作者在空间不足时明确切换为源码或预览，界面在空间恢复后保持该选择

#### Scenario: Render a manuscript with hidden outline markers

- **WHEN** 作者打开包含标题、列表、引用、代码、表格、情节点注释和原始 HTML 的大纲
- **THEN** 预览按 Markdown 语义显示正文，原始 HTML 无可执行效果，情节点注释可在源码查看并随原文保存

#### Scenario: Render an existing outline with chapter markers at the start of list items

- **WHEN** 作者打开含有连续 `- <!-- chapter:ch-221 --> 221 概要正文` 样式列表项的大纲，并在分屏与纯预览之间切换
- **THEN** 两种模式都把各章的章号和概要作为列表项显示，而不是只显示圆点；章节标记不出现在渲染正文中
- **AND** 分屏滚动仍对应原源码列表项，切换模式后标记和概要仍原样保留在源码中，磁盘正文和保存状态不变

#### Scenario: Preserve literal examples and filtering of raw HTML

- **WHEN** 同一份大纲还含有围栏代码块中的章节标记示例、独立的章节标记和其他原始 HTML
- **THEN** 代码块中的示例按字面显示，独立章节标记仍隐藏，其他原始 HTML 的原有过滤行为不变

#### Scenario: Remember source mode after a deliberate review jump

- **WHEN** 作者从纯预览点击待审清单中的章节，正常编辑并保存，随后切换到其他文档并重启应用
- **THEN** 点击时直接进入可编辑的源码模式，按钮和 `Ctrl+S` 按正文保存规则生效；之后的文档和重启均沿用源码偏好，除非作者又主动选择其他模式

#### Scenario: Retain split preference during review navigation

- **WHEN** 作者在分屏模式从清单定位另一文档，期间可用宽度一度不足，随后恢复
- **THEN** 分屏源码侧可编辑待审内容，渲染侧只显示 Markdown 正文；窄屏回退不改变偏好，宽度恢复后仍是分屏

#### Scenario: Enter preview with autosave enabled

- **WHEN** 作者修改正文后在 2 秒内进入纯预览，并在预览按 `Ctrl+S`
- **THEN** 离开编辑模式时只安排一次保存，预览立即显示当前文字，快捷键不发出新写入；回执不切回源码，返回编辑时保留光标和撤销历史

#### Scenario: Keep the split preview moving during sustained editing

- **WHEN** 作者在长章连续输入多批文字，产生比渲染更快的正文更新
- **THEN** 编辑和保存可读取最新作者正文；预览在停笔前仍更新，已渲染版本不倒退，停笔后最终显示完整的最新正文
- **AND** 预览仍在追赶时的滚动不使用旧版行号联动新版源码，就绪后恢复双向联动

#### Scenario: Drop preview work when the document or mode changes

- **WHEN** 分屏有待处理的旧章正文，作者切到新章、切为源码或取消生成预览
- **THEN** 旧任务的结果不能闪现或用于滚动，实际显示源码时没有隐藏预览工作
- **AND** 进入纯预览时显示当前符合条件的正文，按原有规则保持只读并处理已有的保存请求

### Requirement: Apply author edits independently of derived workspace views

五类 Markdown 正文的已确认作者输入 SHALL 在编辑事务中更新所属作品与文档的最新草稿和对应待审范围，无需等待 React 提交、预览或布局测量。提交、复制草稿及审阅决定 SHALL 各按既有规则取得对应草稿版本。提交所依据的文本、基线、草稿代次和适用的审阅映射 SHALL 来自同一快照。

可确认来自同一编辑器实例、同一文档及当前本地编辑代次的文本回传 MUST NOT 再次提取或比较全文，也不得作为外部正文替换。修订就绪、审阅范围绑定和只读状态 SHALL 独立应用。相同文本本身不足以判断来源相同。

#### Scenario: Keep the last input when leaving during a delayed preview and save

- **WHEN** 保存快照 A 尚未核对，作者继续输入 B，分屏预览还停留在 A，随后立即切章或退出
- **THEN** A 的在途快照不变，原文档的 B 及对应审阅位置在离开前已更新；A 的核对不能清除 B，后续写入和退出沿用现有保存规则
- **AND** 关闭自动保存且没有显式保存请求时，切章或退出不提交这些输入

#### Scenario: Apply a revision or review binding even when text is unchanged

- **WHEN** 同文档的本地编辑回传后又收到正文相同的已确认修订或新的审阅绑定
- **THEN** 本地回传无需重新提取全文或替换 CodeMirror 文档；后到的有效修订仍报告就绪，审阅范围按有效绑定更新，光标、选区和普通撤销保持

#### Scenario: Keep only confirmed composition text

- **WHEN** 作者组词期间触发保存或离开，候选最终确认或取消
- **THEN** 候选中间文字不被写入磁盘，最终确认的事务按现有保存规则处理；取消或未确认即离开时仍保留组合前已确认的输入

### Requirement: Count manuscript characters in Unicode code points

五类正文的状态栏 SHALL 按当前稿件文本的 Unicode 码点计数，包含空白和换行。作者事务后 SHALL 与最新正文相符，即使分屏渲染尚在追赶。无草稿时使用当前文档，适用只读生成预览时使用其正文，未接受的行内建议及审阅装饰不进入计数。已保存正文的删除确认计数仍使用磁盘版本。

#### Scenario: Count exact characters through mixed edits

- **WHEN** 作者在含中文、英文、emoji 和 CRLF 的长章中多选替换、在 Unicode 边界粘贴，再撤销和重做
- **THEN** 每次事务后的计数均等于对应正文按码点逐个统计的结果，行尾转换和代理对边界不会累积误差

#### Scenario: Display the count for the relevant text source

- **WHEN** 作者在分屏中编辑正文、撤销一条已接受的续写建议，再打开该章的删除确认
- **THEN** 状态栏跟随每次实际正文编辑；删除确认始终显示已保存正文的字符数
- **AND** 无草稿且章节进入或退出适用的只读生成预览时，状态栏改为对应正文的计数，不触发保存

### Requirement: Adjust manuscript font size from the editor status row or wheel

作品简介、主体说明、伏笔说明、全书大纲和章节正文的源码、分屏及纯预览模式 SHALL 在正文上方状态行、字符数右侧提供显示 `Aa` 和当前百分比的入口，提示 `Ctrl + 滚轮`。常规宽度时点击 SHALL 在同一行向左展开减小、滑杆、增大、当前百分比及恢复默认操作，不遮挡正文或改变正文视口边界。空间不足时 SHALL 使用锚定入口且完整可见的紧凑临时面板，优先向上展开，正文上不得常驻浮层。控件 SHALL 支持键盘和当前语言的无障碍名称，读屏软件 SHALL 能读出滑杆当前值。

缩放比例 SHALL 默认为 100%，范围为 80% 至 200%（含边界），每档 5 个百分点。拖动滑杆实时生效，增减按钮和滑杆方向键逐档调整，重置恢复 100%。点击外部或按 `Esc` SHALL 收起并保留当前比例，不因指针暂时离开而收起。

指针在可见源码或预览正文上时，单独按住 `Ctrl` 向上或向下滚轮 SHALL 分别放大或缩小，无需先聚焦。该手势 SHALL 同步更新并短暂强调比例读数，不自动展开滑杆，也不同时滚动页面或正文。普通滚轮及正文外的滚轮输入 MUST NOT 调整字号。

#### Scenario: Expand inline and adjust with mouse or keyboard

- **WHEN** 作者在宽窗口打开字号控件，拖动至 120%，点击增大一次并按 `Esc`
- **THEN** 拖动时正文实时缩放，拖出轨道仍可继续操作；收起后显示 `Aa 125%` 且焦点回到入口，状态行高度和正文边界未变化
- **AND** 再用键盘展开、调小一档并重置后回到 100%，点击正文收起并保留 100%

#### Scenario: Reach the control in a narrow preview

- **WHEN** 作者在 760 × 540 的窗口打开 AI 侧栏，在纯预览下用中文或英文界面展开字号控件，状态行不足以容纳滑杆
- **THEN** 紧凑面板的全部操作在窗口内可达，不产生根页面滚动条，收起后正文无遮挡，状态、字符数和模式按钮仍可用

#### Scenario: Adjust either pane without scrolling adjacent regions

- **WHEN** 作者未聚焦编辑器，在分屏预览侧按住 `Ctrl` 向上滚动一档，再在源码侧向下滚动一档
- **THEN** 两栏一起从 100% 变为 105% 再回到 100%，读数同步，滑杆保持收起，目录与 AI 侧栏位置不变
- **AND** 到达 80% 或 200% 后继续向外调整不越界、不转为滚动；松开 `Ctrl` 可正常滚动正文，在目录或 AI 侧栏使用同一组合也不改变稿件字号

### Requirement: Retain one local manuscript scale and preserve reading context

五类文档及所有作品 SHALL 共享同一个本机字号比例，切换模式、临时窄屏回退、返回书库及重启后恢复。字号记录缺失或无效时 SHALL 使用 100%，不重置其他有效布局偏好；本机偏好不可写时，当前窗口仍能调整。

字号变化 SHALL 按逻辑源码位置保持正在阅读的段落，原在文末时保持文末；分屏在重新折行后仍按同一源码位置双向联动。仅调整字号 MUST NOT 改变正文、磁盘修订、最近编辑时间、草稿保存状态、源码光标与选区、撤销重做历史、生成预览的只读状态或审阅范围。

#### Scenario: Use the same scale across books and modes

- **WHEN** 作者将作品甲的章节调至 130%，依次打开简介、主体说明、伏笔说明和大纲，切换模式，缩窄再恢复分屏，随后打开作品乙并重启应用
- **THEN** 各次显示均使用 130%，恢复分屏后两侧比例一致，模式和侧栏偏好不因调整字号变化

#### Scenario: Keep the current paragraph after reflow

- **WHEN** 作者在含长折行段落的文档中滚到中段，从任一侧连续调节字号，随后滚至文末再次缩放
- **THEN** 重排稳定后原先的逻辑段落仍在相应视口中，分屏两侧对应同一段落且仍可双向跟随；从文末调节后仍停留在文末

#### Scenario: Adjust the display without editing the manuscript

- **WHEN** 作者在有选区和未保存修改的源码中调整字号，或在待审改动和只读生成预览中调整字号
- **THEN** 原选区、草稿、撤销和重做仍可用，审阅标记仍对应原改动，生成预览保持只读；没有由缩放产生的正文写入、保存状态或编辑时间变化

### Requirement: Autosave confirmed author edits to the original Markdown

自动保存开启时，Writer SHALL 在无需配置模型的情况下，将源码和分屏中的作品简介、已有主体说明、已有伏笔说明、全书大纲及章节正文的作者改动写入各自原 Markdown 文件。输入、粘贴、删除、撤销、重做和接受续写按普通编辑处理。保存 SHALL 保留未修改的属性，遵循已有引用、审阅、修订与最近编辑时间规则。未接受建议、生成预览、外部回读、表单输入和程序更新草稿基线 MUST NOT 作为作者输入触发保存。

同一文档尚未发出的一批改动 SHALL 在最后一次有效输入后 2 秒或首个未提交改动后 15 秒两者中较早的时刻安排提交；后续输入不得延后 15 秒上限。时间指触发而非保证磁盘完成的时间。中文等输入法组合及候选确认期间 MUST NOT 写入中间态。组合完成后按最终正文处理，取消组合不得丢失先前有效输入。没有文本差异且没有改变基线的在途写入时 MUST NOT 发出写入。

作者离开文档（含切章、跨类导航、待审跳转、返回列表、书库或进入设置）、从编辑模式选择纯预览或应用窗口失焦时，Writer SHALL 立即为原文档安排符合条件的提交，不等待计时器。正在组词时 SHALL 等待最终文字。普通控件间焦点移动、源码和分屏互换、缩放、侧栏调整或仅打开 AI 面板 MUST NOT 触发提前保存。关闭自动保存时，以上时机均不代替作者提交草稿。两种设置下均 SHALL 保留保存按钮和 `Ctrl+S` 的显式保存能力。

#### Scenario: Commit a pause in each editor without a model

- **WHEN** 未配置模型的作者在五类可编辑正文各自输入一段 Markdown，1 秒后再次输入，然后停止输入
- **THEN** 从最后一次输入起未满 2 秒不因停顿提交，到 2 秒时安排一次保存；读回后对应文件包含完整文字、原属性与有效关联，重启后仍可读
- **AND** 只在实际改变稿件后更新最近编辑时间，继续静置不重复写入

#### Scenario: Bound continuous typing and skip a net-zero change

- **WHEN** 作者每秒输入一次，始终没有停顿 2 秒
- **THEN** 从首次未发出的改动起 15 秒内安排一次保存，后续新输入独立计时，不等待作者停笔
- **AND** 没有在途保存时，作者在触发前撤销到已保存正文，后续到期或失焦均无写入

#### Scenario: Leave while composing text

- **WHEN** 作者正在选择中文候选字，此时计时到期且窗口失焦
- **THEN** 不提交拼音或候选中间态；完成上屏后按离开请求提交最终正文，取消组词则仅处理先前仍有差异的有效输入

#### Scenario: Leave a page before the idle delay

- **WHEN** 作者编辑主体说明后立即返回列表，编辑伏笔后进入设置，编辑简介后回书库，或修改大纲后立即切换应用
- **THEN** 每次离开均立即安排原文档的保存，未满 2 秒也不遗漏；卸载工作区不取消任务，恢复焦点不重复保存已提交文字

### Requirement: Limit ordinary body saves to the affected documents

对已有章节、主体说明、伏笔说明或作品简介，若可确认只改变单份正文且所需依据有效，自动与显式保存 SHALL 只收集目标及必要引用的依据。热索引下的普通对话修改 MUST NOT 读取、解码或解析无关正文，也不得为每次保存另排整书正文扫描。确定性错误 SHALL 按原规则返回。大纲、属性、结构变化、批次、AI 受管写入、关联撤回、附加守卫或无法证明等价的请求 SHALL 保留完整规划。

#### Scenario: Save one ordinary chapter in a warm thousand-chapter book

- **WHEN** 千章作品的目录、依赖和时间核对已就绪，作者仅修改第 537 章的一句对话，期间没有其他变化或独立恢复需求
- **THEN** 自动保存及同等的显式保存只为该章收集正文依据，暂存后真实复核并在提交后读回该章
- **AND** 包括随后由此引起的监听、诊断和时间核对在内，其余 999 章的正文读取和解析次数均为零，即使其正文缓存已淘汰

#### Scenario: Distinguish body saves from property changes

- **WHEN** 作者自动保存已有主体、伏笔或简介的普通正文，请求附带与磁盘不同的属性，随后又通过表单显式改名
- **THEN** 自动保存只提交正文并保留原属性，表单请求按完整规划处理，不夹带尚未提交的正文
- **AND** 普通显式正文保存与完整规划产生相同的 Markdown 字节和修订，显式清空、大小限制、自动暂缓和空白简介限制保持原有结果

#### Scenario: Preserve full planning for a structural change

- **WHEN** 大纲自动保存即将移除情节点，暂存期间外部编辑器为该情节点新增章节引用
- **THEN** 替换前重新核实关联，返回需手动处理，大纲和新增引用均不被自动改写
- **AND** 对排序、受管批量写入、审阅撤回或待审映射缺少等价依据的请求，保留相关守卫、占用、联动和分项结果

### Requirement: Keep editing and navigating during a save

Writer SHALL 按作品、文档类型和文档身份隔离草稿、在途提交、后续保存需求和错误。同一目标最多一份写入或回读中的快照和一份最新待提交需求。按钮、快捷键、自动触发和退出请求 SHALL 合并相同内容；手动请求不等计时器。写入中仍能输入、撤销、滚动、搜索、切换视图和操作其他文档；保存本身 MUST NOT 重建编辑器、移动选区、重置历史或跳转视口。

文档切换 MUST NOT 等待上一文档保存成功。明确只改其他单份正文的慢速自动保存 MUST NOT 阻止打开并编辑不受影响的目标，即使前一写入已经开始。对同一文件、可能联动的操作和无法确认范围的变更 SHALL 保留一致性保护。回执或错误只能更新所属目标，不能把旧页面切回来。

#### Scenario: Edit chapter two while chapter one is still being written

- **WHEN** 作者改完第一章未按保存便立即打开第二章，第一章在后台实际写入阶段暂停 3 秒
- **THEN** 第一章无需等待 2 秒即安排保存，后台放行前第二章能打开、接受输入、搜索和撤销，保存入口不因第一章忙碌而禁用
- **AND** 若第一章在切章前已开始同样的慢写，第二章仍可在放行前编辑；放行后两章分别保存各自最新文字，第一章的回执不改变第二章的光标或内容

#### Scenario: Collapse one hundred edits into one follow-up

- **WHEN** 第一份快照正在保存，作者继续输入 100 次，按 `Ctrl+S`，随后切章并失焦，期间首个请求一直未完成
- **THEN** 此目标没有并发写或中间版本积压；首次保存核对成功后仅再提交一次最新文字，不能用首次成功清除后续输入或提前显示已保存
- **AND** 若最后一次编辑撤销到了首次写入之前的原文，也以首次实际提交为基线保存这次撤销

#### Scenario: Keep rapid switches and same IDs in different books separate

- **WHEN** 作者迅速编辑并依次离开十章，返回书库后又编辑另一作品中 ID 相同的章节，早先回执此时才到达
- **THEN** 所有符合条件的改动最终各自写入正确文件，返回尚在保存的文档仍能看到最新文字，迟到回执不覆盖新书或改变当前选择

### Requirement: Defer unsafe automatic writes

已保存正文非空白而草稿为空或仅含空白时，Writer SHALL 暂缓自动保存。即使大纲仍非空，若提交会解除已有情节点关联、改写其他文档或无法确定能否安全单独写入，Writer MUST NOT 自动提交该操作的任何文件。应提示需手动处理，不在输入、离开或失焦时自动弹确认框。原有空白简介限制、显式清空大纲确认和其他手动保存规则 SHALL 继续有效。恢复为安全编辑后按最新内容重新调度。

新建、属性和删除确认本身 MUST NOT 提交正文草稿。涉及同一目标的弹窗、排序、删除及审阅决定 SHALL 与已发出的保存协调，在核对期间暂停有关的未发自动保存，处理完毕后仅对基线有效的剩余作者输入重新调度。删除或移入回收站后旧请求 MUST NOT 重建文件，亦不得在恢复后自动补写旧草稿。

#### Scenario: Replace an entire body without saving the empty interval

- **WHEN** 作者全选删除原本有内容的任一正文，等待超过 15 秒并切换应用
- **THEN** 已保存文字和关联仍在，无自动弹窗；作者填入新正文后可正常自动保存
- **AND** 在空白时显式保存，空白简介被拒绝，清空原非空大纲仍须确认，章节和资料说明按原手动规则处理

#### Scenario: Removing one referenced beat is not an ordinary outline edit

- **WHEN** 作者在非空大纲中临时移除一个仍被章节或伏笔引用的情节点标记，停笔后切章
- **THEN** 大纲与引用文件均未被自动改写，作者能找到需手动保存的大纲；恢复标记并修改普通段落后可自动保存且关联完整

#### Scenario: Coordinate metadata and deletion with queued content

- **WHEN** 作者编辑说明后在定时触发前打开同一项的属性弹窗，计时到期后按 `Ctrl+S` 保存属性
- **THEN** 弹窗仅提交属性；核对成功后使用新属性和最新说明恢复原来的自动保存，不能用旧快照还原属性
- **AND** 若改为打开删除确认，确认前不得自动写入，取消不丢失输入；确认删除后旧任务不重建文件且未保存文字仍能复制

### Requirement: Report unresolved saves across pages and protect normal exit

Writer SHALL 通过编辑区状态区分未保存、保存中、已保存、需手动保存、保存失败、冲突和只读生成预览。成功不弹窗，不因仅已排队或收到未核实的回执宣称已保存。对失败、冲突、目标缺失或部分提交 SHALL 保留未核实的文字及基线，停止盲目重试，按实际结果反馈。离开后仍 SHALL 能识别问题所属作品和文档并返回处理或复制草稿；确认未写入且修订匹配时允许重试。不得以新修订自动覆盖外部修改。

窗口正常关闭或应用退出时，Writer SHALL 在停止后台之前等待已发请求，开启自动保存时还要处理所有作品中符合条件的剩余作者输入，并核对最新状态。重复关闭不得重复提交。开启时若仍有未能保存的正文、需人工决定的草稿、超时或未确认结果，MUST NOT 静默退出或当作成功；提供返回处理和明确放弃未保存修改后退出的选择，默认返回。关闭自动保存时 MUST NOT 借退出提交手动草稿。非正常终止不保证恢复未提交文字。

#### Scenario: Recover a failure away from the editor

- **WHEN** 作者在第二章或书库时第一章写入失败
- **THEN** 可见指向第一章的持续提示，第二章仍能正常保存；重新打开第一章后可复制最新草稿，原因消除且核对安全后可重试，成功后对应提示消失

#### Scenario: Refuse a stale autosave or a missing target

- **WHEN** 自动保存前或核对期间 AI 或外部编辑器改动同一文档的正文或属性，或文件已被删除
- **THEN** 未确认的保存不推进基线，保留最新草稿；冲突可复制或明确重载，缺失时可复制且不重建文件，后续失焦或退出不会自动用新版本重试

#### Scenario: Close before the last keystroke reaches the idle deadline

- **WHEN** 另一文档仍在保存，作者输入最后一句后立即连续请求关闭窗口或退出应用
- **THEN** 关闭流程合并请求，等待所有相关提交核对完毕后才停止后台；成功时重启能从各自文件读到最后文字，未出现重复写入

#### Scenario: Cancel closing with an unresolved save

- **WHEN** 退出时存在失败、冲突、待手动清空或保存超时，作者选择返回处理
- **THEN** 窗口和后台仍然可用，未确认文字仍能处理，晚到的旧退出响应不会关闭窗口；只有问题解决或作者明确放弃未保存修改才能完成本次退出

### Requirement: Revision-aware Markdown body drafts

作品简介、章节正文、全书大纲、主体说明和伏笔说明 SHALL 支持在源码及分屏模式显式保存，并通过当前文档的修订检查提交。自动保存和显式保存 SHALL 使用同样的修订、归属与回读规则。应用生命周期内切换文档或页面 SHALL 保留每份未确认保存的草稿。收到后台或外部修改后的同一文档时，干净视图 SHALL 刷新。除可确认的本次保存或审阅撤回外，已有草稿时 SHALL 保留草稿并提示冲突，提供复制草稿和重载磁盘版本的操作，阻止以旧修订覆盖文件。打开的文档被删除时，应用 SHALL 保留可复制的草稿，且不得通过正文保存重建已删除文件。

正文保存、属性保存或章节排序完成后，应用 SHALL 只在确认同一文档已由本次操作提交、草稿的基线修订和正文与该项提交所依据的版本一致、且有效读回匹配该项提交修订与预期正文时，清除已保存的正文草稿或更新其基线。属性保存和排序 SHALL 保留未提交的正文草稿。正文保存期间产生的后续输入 SHALL 保留为草稿，确认本次提交后 SHALL 以其提交修订和正文作为新草稿基线。条件无法确认时，应用 SHALL 保留草稿和原基线，并按当前磁盘修订显示保存或冲突状态。应用 MUST NOT 用已被较新结果取代的读回改变草稿或当前视图，也不得自动换用外部修订重试旧输入。

有待审改动时，应用 SHALL 随当前草稿保留与其对应的未决范围和边界归属。每次自动或显式写入只提交实际发出时的草稿快照；保存期间继续输入的内容及其位置关系 MUST NOT 被迟到的保存、详情或工作区刷新结果覆盖。丢弃或重载草稿时 SHALL 一并丢弃该草稿专有的范围，以实际读回重新定位。

审阅撤回 SHALL 只提交目标在已保存正文中的反向修改。仅当能核对同一文档的草稿基线、决定时的草稿状态、本次实际提交的修订链与有效读回，并能可靠区分目标和其余输入时，应用 SHALL 同步还原草稿中的目标并将草稿基线更新为确认后的磁盘版本。仍有差异时 SHALL 保持未保存、允许正常显式保存；没有剩余差异时 SHALL 显示已保存。一次决定涉及同一文档的多个块或多个文档时，应用 SHALL 按实际成功的修改更新各自草稿及待审位置，包括未打开的文档，不得将失败或未执行的目标视为已还原。

若草稿在撤回期间已变化，系统 MUST NOT 用决定时的旧草稿覆盖新输入。未经确认的撤回、迟到读回或无法安全合并的修订 SHALL 保留最新草稿及原基线，按实际结果提示未完成或冲突，不自动保存、重试或放弃草稿。

#### Scenario: Switch documents without committing a synopsis, outline, or description

- **WHEN** 关闭自动保存后，作者修改简介、大纲、主体说明或伏笔说明，在显式保存前切到其他文档或返回书库，再重新打开原信息
- **THEN** 该文档仍显示自己的未保存草稿，磁盘保持上一次保存的正文

#### Scenario: Preserve a draft when a document changes or is deleted

- **WHEN** 作者已有任一类 Markdown 正文草稿，发生非本次保存或审阅撤回的后台或外部更新，或应用收到该文档的删除通知
- **THEN** 更新时保留草稿并提示冲突，作者可复制或重载。删除时提供复制草稿的操作，文件保持删除状态

#### Scenario: Preserve an asset description when external metadata changes before readback

- **WHEN** 作者有未保存的主体或伏笔说明，成功保存属性后，外部编辑器在应用读回前只改同一文件的属性
- **THEN** 磁盘保留外部修订，说明草稿和原基线保留，应用提示冲突，可复制草稿且无法用旧基线保存

#### Scenario: Preserve submitted and continued text when a body save reads back an external revision

- **WHEN** 正文保存已经提交，外部编辑器随后写入同一文件，应用读回外部修订，无论作者在保存期间是否继续输入
- **THEN** 应用保留当前草稿文字及原基线，显示冲突，磁盘保留外部修订

#### Scenario: Reconcile body drafts after confirming the saved revision

- **WHEN** 正文保存完成并确认读回匹配本次提交，作者可能已在保存期间继续输入
- **THEN** 应用清除与已提交正文相同的草稿，或保留后续输入并以确认的修订和正文更新草稿基线，作者可以继续保存

#### Scenario: Preserve a chapter draft without a reorder commit based on that draft

- **WHEN** 作者排序时打开的章节有未保存草稿，批次未写入当前章，或排序所依据的该章版本已经包含草稿基线之后的外部更改
- **THEN** 应用保留草稿和原基线，当前磁盘修订与该基线不同时提示冲突

#### Scenario: Reconcile a chapter draft with a confirmed reorder commit

- **WHEN** 作者排序时打开的章节有未保存草稿，排序基于该草稿的原版本提交该章且有效读回匹配提交
- **THEN** 应用更新草稿基线，保留草稿字句，作者可以另行保存正文

#### Scenario: Preserve a newer read result when a save readback arrives late

- **WHEN** 保存后的读回已读取本次提交的文件，但其响应晚于工作区已接受的同一文档较新外部修订
- **THEN** 应用保留较新的文档视图、原草稿基线和冲突提示，晚到的响应无法清除或迁移草稿

#### Scenario: Continue typing while a pending hunk is being saved

- **WHEN** 作者在绿框里润色后保存，在确认读回前又在该块前方插入两行并继续修改框内文字
- **THEN** 磁盘仅包含本次提交的文字，草稿保留后续输入并以已确认的修订为基线；绿框随前方两行平移并包含最新润色，作者可继续保存或撤回该块

#### Scenario: Rebase unsaved changes after a confirmed review undo

- **WHEN** 作者在目标前后分别留下未保存文字，撤回目标后收到本次提交的有效读回和工作区通知，再按 `Ctrl+S`
- **THEN** 撤回本身未把两处草稿写进磁盘，确认后草稿仍标为未保存且不误报修订冲突；再次保存提交两处文字，已还原的目标不会复活

#### Scenario: Finish with a clean draft when all edits were inside the undone unit

- **WHEN** 当前草稿只有一个待审绿框内的润色，作者成功撤回并确认磁盘版本
- **THEN** 正文显示 AI 修改前的原文，没有残留的未保存状态或额外的保存操作

#### Scenario: Reconcile several successful undo targets including an inactive draft

- **WHEN** 作者已在两章留下框外草稿，「全部撤回」在当前章成功撤回两处长度不同的改动，在未打开章撤回一处，另有一处独立改动失败
- **THEN** 两章按实际成功目标更新各自草稿与基线，未成功目标仍待审；重新打开另一章时其框外草稿仍在，两章后续保存均不会写回已撤回的内容

#### Scenario: Protect new input from a late undo response

- **WHEN** 作者点击撤回后继续输入，或回执抵达前已有较新外部修订，无法再核对决定时的草稿与当前文档
- **THEN** 最新输入不会消失，未确认的基线不推进；界面按实际提交或取消结果反馈，存在修订冲突时仍可复制草稿或重载磁盘版本

### Requirement: Resizable workspace sidebars

小说导航的右缘和打开的 AI 面板的左缘 SHALL 各有可拖动、可聚焦并可用方向键调整的分隔线。两栏 SHALL 各自保存本机宽度偏好，并在应用重启后恢复。实际宽度 SHALL 受窗口空间限制，保持所在栏的主要控件及中央文档操作可达。窗口尺寸变化造成的临时限制 SHALL 保留用户宽度偏好。

#### Scenario: Adjust and restore the two sidebar widths

- **WHEN** 作者分别通过拖动及键盘调整小说导航和 AI 面板的宽度，随后关闭并重新打开 AI 面板，再重启应用
- **THEN** 两个分隔线都能改变相应侧栏的宽度，打开 AI 面板时恢复其宽度，重启后按可用空间恢复两项偏好

#### Scenario: Keep writing controls reachable at the minimum window size

- **WHEN** 作者打开 AI 面板，在长文档中留下未保存草稿，拖动侧栏并将窗口缩至支持的最小尺寸 760 × 540
- **THEN** 实际宽度适应窗口，作者仍可查找和选择章节、切换 Markdown 模式，在编辑模式下可操作保存，窗口根文档保持固定。草稿保留原文本和未保存状态
- **AND** 窗口恢复足够空间后，侧栏宽度恢复到已选偏好

### Requirement: Markdown is authoritative and identities are stable

作品信息、主体、伏笔、全书大纲和章节正文 SHALL 由用户可直接访问的 UTF-8 Markdown 文件持久化。结构化关联 SHALL 使用稳定身份，界面和工具 SHALL 从文件重建列表和引用，不依赖数据库或另一套稿件数据。读不到或不能解析的文件 SHALL 得到局部错误，原始文件不因读取失败被覆盖。

#### Scenario: Rebuild from files alone

- **WHEN** 用新的应用状态打开原有 Markdown 作品库
- **THEN** 无需 Session 历史、模型配置或数据库，即可按文件重建书库、作品、资产、章节顺序和明确关联

#### Scenario: Malformed metadata in one document

- **WHEN** 一个作品的某份资产被外部编辑成无法解析的元数据
- **THEN** 该文件有可定位的错误，原始内容保留，其他正常文档和作品仍可打开

### Requirement: Deterministic reference maintenance for managed writes

应用内保存与管理式工具写入 SHALL 共用引用规则。对受影响的结构化引用进行校验；硬删除主体、伏笔或章节时解除指向已删目标的明确引用，不删除无关文件、不靠同名词改写自由正文。手工编辑 SHALL 不依赖模型做这些检查。多文件操作若只完成一部分 SHALL 报出已提交与未提交项，并按实际磁盘刷新。

#### Scenario: Removing a linked chapter does not remove the foreshadowing

- **WHEN** 用户硬删除一个伏笔关联的回收章节，另有相关主体、埋设章节和大纲中文字仍存在
- **THEN** 明确指向删除目标的引用被解除，伏笔、埋设关系、其他文件和自由文本保留

#### Scenario: Reject an invalid explicit link before writing

- **WHEN** 应用内更新尝试把伏笔回收点设为不存在的章节
- **THEN** 操作报告无效引用，不提交这项更新

#### Scenario: File replacement fails partway through a batch

- **WHEN** 多文件操作中后续文件写入失败且此前已有提交
- **THEN** 界面和调用方获得真实的部分写入结果，重新读取磁盘后显示实际内容，不报告整体成功

### Requirement: Preserve reference decisions during local planning

单份规划 SHALL 与同一磁盘基线下的完整规划使用相同的 Markdown 和结构化字段规则，按字段、目标类型和身份区分已有与新增无效引用，保留错误顺序及明细。仅凭文件存在、目录头部可读或缓存曾命中 MUST NOT 判断新增目标有效。

#### Scenario: Preserve an old broken link while rejecting a new one

- **WHEN** 作者改动已有断链的显示文字或重复同一正文链接，之后又在正文新增一条只曾在属性中出现的无效引用
- **THEN** 首次编辑不因旧断链被拒绝，新增正文引用按新错误报告，拒绝该次提交且不改写其他文档

#### Scenario: Resolve only the necessary targets

- **WHEN** 作者新增到某主体的链接，目录中看似有该文件，但实际 ID 不匹配、全文不可解析或文件已经消失
- **THEN** 核实必要目标，按完整规划给出相同的无效引用结果，不能以目录命中直接放行
- **AND** 恢复可读且身份正确的目标后，新增有效链接可正常保存，删除链接不改写被引用文件

### Requirement: Check target revisions before replacing managed Markdown

桌面工作区、Harness 和引用维护共用的受管 Markdown 提交 SHALL 在暂存每项新内容后、替换目标前，核对目标全文修订是否符合该项预期。预期创建时 SHALL 核对目标路径缺失。发现实际修订或存在状态与预期不符时，提交 SHALL 报告修订冲突、清理该项临时文件，并保持目标文件的当前内容或缺失状态。冲突项 SHALL 留在待提交结果中，不得产生该项提交修订或受管提交通知。

#### Scenario: Preserve an external metadata edit before replacement

- **WHEN** 作者保存正文草稿，外部编辑器在新内容暂存期间只修改同一文档的 Markdown 属性，替换前复核读到这个外部修订
- **THEN** 保存报告冲突，磁盘保留外部版本，应用保留草稿及原基线，并提供复制草稿和重载磁盘版本的操作

#### Scenario: Preserve an external deletion before replacement

- **WHEN** 作者保存已存在文档的正文草稿，外部程序在暂存期间删除该文档，替换前复核发现目标缺失
- **THEN** 保存报告冲突，目标仍缺失，草稿仍可复制

#### Scenario: Preserve a document created by another process

- **WHEN** 受管写入预期创建文档，外部程序在暂存期间先在同一路径创建文件，替换前复核发现目标已存在
- **THEN** 写入报告冲突，磁盘保留外部创建的文档

#### Scenario: Report actual partial results when a later replacement conflicts

- **WHEN** 一次工作区提交已完成部分文件，后续替换项暂存后复核发现目标已被外部程序更新
- **THEN** 批次报告冲突，已完成项保留在磁盘及已提交结果中，冲突项和本次提交尚未执行的项仍在待提交结果中，受管变更通知只包含实际提交的项

#### Scenario: Commit normally when the expected revision matches

- **WHEN** 替换前复核确认目标仍为预期修订或目标如预期缺失，文件替换成功
- **THEN** 操作使用既有成功回执报告实际提交的文档

### Requirement: Advance indexed state only from actual commit results

两种规划 SHALL 共享同书写入顺序、既有前台读取边界、替换前目标全文修订或缺失检查、审阅与实际读回。仅可在正式执行前退回完整规划。系统 SHALL 按实际提交项更新或失效索引，分开记录本次提交修订与磁盘当前版本。索引失败 MUST NOT 引起重放、错误的成功通知、已提交项丢失或提前清除草稿。

#### Scenario: Preserve a conflicting target despite a warm cache

- **WHEN** 新内容已暂存，外部程序只修改原文件属性、删除目标或先创建预期缺失的同路径文件
- **THEN** 替换前检查真实文件，冲突项保留外部内容或缺失状态，清理临时文件，不产生该项成功修订或提交通知，未确认文字仍可复制

#### Scenario: Track the committed prefix without replay

- **WHEN** 批次中第一项成功改变稿件，下一项冲突，或已提交项的索引更新失败
- **THEN** 只按实际结果更新回执、通知、待审状态和编辑时间，未提交项不推进修订，已提交项不再次执行
- **AND** 无法更新的索引从实际文件恢复，失败或未执行项不以计划内容进入索引

#### Scenario: Observe a second replacement before readback

- **WHEN** 受管替换刚成功，外部程序又覆盖目标，随后才取得路径指纹并完成保存读回
- **THEN** 本次回执保留实际提交的修订，该修订不与外部文件指纹配对作为当前版本
- **AND** 核对能发现外部修改，作者的最新输入与原基线保留，不显示已保存或自动覆盖外部文件

#### Scenario: Keep editing while a local plan is executing

- **WHEN** 第一章自动保存在实际替换前暂停，作者继续输入并切到第二章，随后发起退出
- **THEN** 无关的第二章前台读取可继续，同目标和确认读回仍受保护。已排队的结构操作或显式保存不会因单份规划放宽等待边界
- **AND** 旧提交只核对自己的快照，后续输入及待审范围保留，未解决的保存不能静默退出

### Requirement: Fixed application viewport and independent workspace scrolling

Writer SHALL fit within the available window without a root document scrollbar. The book synopsis, chapter list, subject list, subject details, clue list, clue details, whole-book outline, and chapter body SHALL each offer native vertical scrolling when their visible content overflows. In split mode both Markdown panes SHALL offer native scrolling. Wheel input over a region, including continued input at either boundary, SHALL leave the root document and neighboring regions at their current positions, with synchronized scrolling scoped to the two panes of the same split Markdown document. Users SHALL be able to drag the overflowing region's scrollbar thumb. Read-only scroll regions SHALL also be reachable and scrollable by keyboard.

#### Scenario: Scroll chapter rows alongside a long asset list

- **WHEN** the chapter list and either asset list both exceed their available height
- **THEN** users can independently reach the last chapter and the last subject or clue, while the chapter count, search, and create action and the central title and create action remain visible

#### Scenario: Open and return from a long subject or clue

- **WHEN** a user scrolls an asset list and opens a subject or clue with a long body
- **THEN** its details open at the top, its title and return action remain accessible while scrolling, and the final content including clue relationships can be reached
- **AND** returning from details restores the corresponding list's prior scroll position within its current bounds

#### Scenario: Read and save a long synopsis, outline, or chapter in a short window

- **WHEN** a user opens a long synopsis, outline, or chapter, including at the minimum supported window size with Harness open
- **THEN** the Markdown panes scroll within their visible areas and the mode controls stay visible. In source or split mode the save control stays visible

#### Scenario: Reach long forms without root scrolling

- **WHEN** a settings form or modal, including the Edit Basic Information modal, extends beyond its available space
- **THEN** the user can reach its final fields and actions via scrolling within that page section or modal

#### Scenario: Align split panes while keeping other panels fixed

- **WHEN** the author scrolls either pane in a split Markdown document with long wrapped paragraphs and rendered blocks of different heights
- **THEN** the other pane follows the corresponding content by source position, and the chapter list, AI sidebar, and root document keep their positions even at scroll boundaries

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

### Requirement: Workspace content grid

小说工作区 SHALL 占满主栏，由顶栏、小说导航、文档区域和按需打开的 AI 侧栏组成，各栏以分隔线相隔，不使用外层画框和独立的书库返回行。返回书库的入口 SHALL 位于小说导航顶部并保留「返回书库」名称，导航头部 SHALL 显示当前作品名。

文档区域 SHALL 按可用宽度铺排内容，不以固定宽度上限把简介编辑区或资产列表限制在左侧：

- 「基本信息」详情 SHALL 沿用文档详情布局：页标题仍为「基本信息」，右上角提供可用键盘操作的「编辑基本信息」铅笔按钮和 Markdown 模式控件。主区 SHALL 显示简介标签、保存状态、字符数和通栏 Markdown 工作区；不显示主体或伏笔详情才使用的返回列表和删除操作。属性弹窗关闭后，键盘焦点 SHALL 回到编辑入口。
- 主体和伏笔列表 SHALL 按原有分组通栏排布并保留分组标题和空分组提示，组内条目按最小栏宽自动分栏，栏数随文档区域宽度变化，条目顺序与键盘操作顺序一致。
- 伏笔行的回收状态 SHALL 占据固定宽度的列，同一列表中各行的状态文字左缘对齐，不随伏笔标题的长度移动。

文档区域标题 SHALL 与内容共用左缘，不显示与所选分类重复的图标和固定小字；章节标题上方的章节序号 SHALL 保留。

#### Scenario: Fill the document area with the AI sidebar closed

- **WHEN** 作者在 1320 × 900 的窗口中关闭 AI 侧栏，依次打开基本信息、主体和伏笔
- **THEN** 基本信息的简介编辑区和主体、伏笔列表均铺到文档区域的内容右缘，不因固定宽度上限留下整块空白

#### Scenario: Reflow asset rows when the document area narrows

- **WHEN** 作者在主体列表中打开 AI 侧栏，再把窗口缩到 760 × 540
- **THEN** 主体条目改为单栏排列，分组标题和空分组提示仍然可见，章节列表可独立滚动，窗口根文档保持固定

#### Scenario: Keep the synopsis and properties usable in a narrow window

- **WHEN** 作者在宽窗口中以分屏打开基本信息，再打开 AI 侧栏并缩至 760 × 540
- **THEN** 简介编辑区随文档区域收窄，空间不足时暂用源码而不改变分屏偏好，标题、模式按钮、属性入口和简介保存仍可用，窗口根文档不出现横向滚动
- **AND** 作者可在属性弹窗中到达全部字段和操作，关闭后回到编辑入口；恢复足够空间时，若未主动改变模式，简介恢复分屏

#### Scenario: Align payoff status across clue rows

- **WHEN** 伏笔列表中同时存在长短不同的标题，以及已设和未设回收点的伏笔
- **THEN** 各行回收状态的文字左缘对齐，状态和箭头位于行内右侧，读屏仍把每一行朗读为「标题 + 回收状态」的一条目

#### Scenario: Return to the library from the navigation header

- **WHEN** 作者选择小说导航顶部的「返回书库」
- **THEN** 应用回到书库，并按原有规则恢复此前的搜索词和页码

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

### Requirement: Make the library usable independently of unrelated conversation recovery

应用 SHALL 在作品位置、待发布和待清理状态可可靠判断且文件变化能被核对后，提供可信的书库和可安全进行的目录、正文读取。与这些读取无关的会话历史扫描、AI 模块和显示准备 MUST NOT 阻塞首份可用结果。依赖会话归属、审阅映射、占用或删除恢复的操作 SHALL 继续等待对应的可靠状态。

#### Scenario: Read a book while unrelated session recovery is paused

- **WHEN** 未配置模型的应用正在启动，另一书的大量会话正文恢复被暂停，当前书已确认处于可用位置
- **THEN** 书库能列出真实作品，作者能打开该书、选择章节并编辑，读取切换后可取消，聚焦与首开期间的外部修改仍被核对
- **AND** 早期输入和保存需求保留最新草稿及修订，涉及待审映射的保存按恢复后的可靠状态处理，不会跳过确认或丢失润色范围

#### Scenario: Keep pending publications and deletions isolated on startup

- **WHEN** 存在未完成的副本、TXT 发布或来自个人书库及回收站的待删记录，其中一项会话清理受阻
- **THEN** 半成品不可作为正式作品打开，已发布结果不重复发布，待删目标沿用对应来源的可见性、限制和失败重试，其他作品仍可正常使用
- **AND** 归属不明确时不误删会话或稿件，重启不重放 AI 操作

### Requirement: Preserve independent foreground operations and bounded background progress

后台 SHALL 约束跨作品批量读取并发和连续计算量，分批让出执行，优先处理可独立执行的文档读取、保存、目录、文件变化、审阅决定、停止与退出核对。检索、作品记忆和全书诊断 SHALL 能检查取消并在持续前台负载下获得执行机会。TXT 和 ZIP 传输 SHALL 允许独立的前台操作与 Harness 读写、搜索、流式输出及停止请求在任务执行中完成。调度 MUST NOT 改变同书提交顺序、关联读写保护、模型期限、工具调用配对或已受理任务的发布与结算语义。

#### Scenario: Navigate and save before bulk work finishes

- **WHEN** 同书双 Run、跨书检索、记忆召回、全书诊断和独立 TXT 传输正在推进，作者连续输入、切换到无关文档并保存
- **THEN** 独立前台读取和保存能在批量工作结束前完成，含最后一次已确认输入的实际修订可读回，模型流与工具回执继续按序处理
- **AND** 在途写入的同一目标、关联操作和确认读回仍按既有顺序执行，传输进度不触发稿件或运行快照刷新

#### Scenario: Complete edits and tool calls during actual ZIP processing

- **WHEN** 大书正在逐条解压写入，另一本书正在压缩已确认的快照，作者在原书切章、输入、自动保存和手动保存，Harness 同时检索并写入独立文档
- **THEN** 两个传输仍有实际文件待处理时，编辑器保存可从磁盘读回，读写工具已返回配对回执，写入工具对应的实际修订也可读回
- **AND** 输入、搜索、切换页面和停止另一 Run 不等待传输结束。两个传输随后仍有条目完成，正常结束时导出的内容对应已确认版本
- **AND** 单纯等待发布、挂起工作线程或收到任务 ID 均不能作为实际重负载并行的证据

#### Scenario: Keep background work progressing during sustained editing

- **WHEN** 多个作品同时有长时间扫描任务，前台持续有可独立处理的请求
- **THEN** 后台在途读取总量保持在配置的上限内，前台有机会在批次之间执行，未取消且输入范围稳定的各任务均继续推进并最终完成

#### Scenario: Cancel a long scan and close with unsettled work

- **WHEN** 正在处理长章或大量匹配，作者停止一个 Run、取消过期读取或传输，随后在仍有未确认保存时请求退出
- **THEN** 被取消的计算在可中断处停止，释放所占资源且不再发布迟到结果，独立消费者和已经提交的结果不受影响
- **AND** 传输按原发布边界收口，作者保存单独完成核对或进入原有未解决流程，取消传输不代表放弃草稿

### Requirement: Reuse verified manuscript facts independently of cached bodies

工作区 SHALL 将同一已保存修订的全文可读性、正文 UTF-16 长度、去除首尾空白后是否非空、文档字段、引用和大纲情节点计数作为可独立于正文复用的有界事实。仅取得文件头 MUST NOT 证明全文可读、正文非空或引用完整。普通事实查询 SHALL 以本次有效清单和修订为准，事实缺失时补读或退回完整读取，不要求作者预建索引。

#### Scenario: Repeat a summary after evicting all manuscript bodies

- **WHEN** 一部正文总量超过缓存容量的作品已完成事实核对，所有所需事实仍有效，先重复普通统计，再只淘汰正文后统计，期间无修改或强核对要求
- **THEN** 两次结果均与直接完整读取一致，统计本身均不重读、解码或解析任何稿件全文，也不构造整书正文集合；允许核对清单和文件属性

#### Scenario: Repair only missing facts and affected references

- **WHEN** 正文已淘汰，仅一份文件由非空改为空白，或一个被引用的目标恢复可读，其余文件的事实仍可核实
- **THEN** 只为变化或缺失事实的文件补取所需内容，更新受影响的引用诊断；未改且事实有效的其他文档无需重读正文
- **AND** 丢弃全部派生索引后仍可从当前 Markdown 重建一致结果，不改变实际稿件、审阅、草稿或编辑时间

#### Scenario: Distinguish header success, full readability and inventory coverage

- **WHEN** 文件头有效但正文含无效字节，另有一项依赖过大无法缓存，或一个目录枚举失败
- **THEN** 按与直接扫描一致的可读集合和局部错误返回结果，过大项本轮按实处理，未读目录不证明文档已删除或全书无断链
- **AND** 强核对失败后不以旧成功覆盖该错误；恢复可读后能重新取得事实

### Requirement: Scope shared checks to compatible bulk reads

工作区 SHALL 只在作品位置、读取代次、覆盖范围、核对强度与取消语义相容时复用批量读取中的共同检查。普通缓存命中 MUST NOT 替代要求读取实际字节的核对；属性、时间戳或未收到通知不能取代必要实读。批量读取 SHALL 有界推进，不在整轮扫描期间阻塞独立的同书写入，不改变实际提交、确认读回及前台独立操作的顺序保障。

工作区 SHALL 将已核实的来源变化传播给依赖该来源的在途视图和派生更新，即使监听通知尚未到达或已遗漏。复核从本轮选择开始，覆盖首次读取发起后、结果尚未登记的窗口，直到发布前，包括早先批次和影响选择的目录依据。工作区 MUST NOT 因较新的读取已经结束或其临时对象被回收而接受已知过期的结果。首次建立事实、同版复读和单纯淘汰 MUST NOT 被解释为内容变化。完整读取和降级路径同样不得发布已知失效的结果。

工作区 SHALL 以实际核实的现稿为准，不以发起读取的操作是否提交为准。写入规划、版本守卫、原始文件写入或替换前复核确认的变化 SHALL 与同位置的普通强读一样使相关旧依据失效。冲突本身不证明稿件已变，零提交 MUST NOT 产生提交副作用。只有可能改变本轮选择、内容、可读性或诊断的变化才影响相关读取；无法确定影响时 SHALL 补核必要依据。

对于同一作品位置、类型和 ID，完整目录与定向读取 SHALL 双向传递已核实的成员存在或缺失事实。成员资格以合法稿件路径上的普通文件为准；同名目录不算稿件，普通文件也不等于全文可读。即使已无法打开旧文件，也须在发布前使依赖旧成员资格的视图和派生更新失效。局部核实只证明所覆盖的成员，未选、未读完或枚举失败 MUST NOT 单独视为删除。

仅属性变化时，工作区 SHALL 将依赖旧正文的判断留待核实。工作区 MUST NOT 仅凭新的时间戳和未变的文件头断定正文修订相同或不同。后续强读确认相关依据未变时 SHALL 保留有效读取；未能核实的旧正文不得作为当前证据，已经证实失效的读取不得恢复。

#### Scenario: Reuse a stable location without weakening a stronger request

- **WHEN** 一个稳定批次中的多个候选可共用已确认的位置，同时另一使用者要求强核对，外部替换保留了原文件大小和修改时间
- **THEN** 批内等价的位置检查不逐文档重复，强核对仍读实际文件并识别新修订，不把旧位置、旧内容或旧错误发布为新结果

#### Scenario: Invalidate an earlier batch on a later verified observation

- **WHEN** 同一工作区已读取第一批，文件在应用外被替换，监听尚未报告，另一强读先于旧扫描结束确认该来源已有新修订、已消失或不再可读
- **THEN** 即使该项正文已淘汰，旧扫描也不能将过期事实、引用诊断或派生更新当作当前结果；按消费者合同取得一致视图、报告不完整或冲突
- **AND** 变化只影响相应作品和有依赖的读取；不撤销独立提交，不等待下一次监听通知才使旧结果失效

#### Scenario: Distinguish cache maintenance from a manuscript change

- **WHEN** 稳定作品首次建立事实、同版强读、仅清正文、淘汰后重建，或同一变化被重复观察
- **THEN** 不因缓存操作或重复确认同版造成循环重查，未变化的其他来源可继续复用；一次真实变更被识别后，后续稳定读取能正常完成

#### Scenario: Retire a scan after movement or replacement

- **WHEN** 批量读取未完成时作品被复制、移入回收站再恢复，或被删除后在原路径重建，旧扫描随后返回
- **THEN** 副本和新位置独立读取，旧扫描不发布到新位置、不清理新清单，也不恢复已删除条目；无法确认覆盖时按原语义补读或报告不可用

#### Scenario: Stop one reader while another reader and an edit progress

- **WHEN** 同书或跨书的统计、检索和召回交错，一个使用者停止，另一个仍需完成，作者同时读取并保存无关章节
- **THEN** 已取消的等待释放，失效计算在可中断处停止，不再发布迟到结果；仍有使用者的工作继续，独立读写可在长扫描完成前结束，关联写入与读回仍按原顺序核对

#### Scenario: Observe an external revision through a rejected write

- **WHEN** 监听未通知，首批已读第一章，应用外改写该章。桌面保存、写入规划的完整回退、版本守卫、原始文件写入前核对或替换前复核先于旧读取结束，已核实新修订并以冲突结束，未提交任何项
- **THEN** 依赖旧修订的在途结果、快照和派生更新与普通强读确认变化时一样失效；已确认文件消失或不可读时也不能沿用旧成功
- **AND** 不因这次拒绝伪造提交、写入通知、审阅结果或编辑时间，不重试写入；同批其他已成功的独立提交不受影响

#### Scenario: Reject a late first read after a newer byte check

- **WHEN** 未预热缓存，首次读取已取得旧稿字节及末次文件属性，结果尚未登记。此时应用外改稿，原始写入前核对确认新修订并因预期过期而零提交，随后旧读取才返回
- **THEN** 不依赖监听或额外工具调用，按原入口重取现稿或报告冲突、不完整；不得返回旧修订、混算统计、签发旧快照或写回旧分段
- **AND** 改由普通强读或桌面保存核实新修订时结论相同，不依赖核实者仍持有结果。仅写入者持有旧预期、实际修订与在途读取相同时，仍保留有效读取

#### Scenario: Reject an obsolete writer without invalidating a current reader

- **WHEN** 查询已读到当前修订，另一写入携带更旧的预期版本，实际核对读到的仍是查询所用的版本
- **THEN** 写入仍返回冲突；不能仅因预期版本不符就清空有效覆盖、迫使查询重算或使当前快照冲突

#### Scenario: Confirm identical bytes after a timestamp change

- **WHEN** 读取期间只改变文件修改时间，分别直接强读、先读导航再强读或先插入另一指定 ID 查询再强读，均在原读取返回前核实作品位置、成员、可读性、章序及实际字节修订未变
- **THEN** 继续使用同版事实和写章快照，不因属性变化单独报告冲突或不完整；反例中实际字节已变但大小和修改时间未变时仍须使旧依据失效

#### Scenario: Share confirmed membership changes without widening the selected scope

- **WHEN** 显式 ID 读取已确认某章存在或暂缺，随后完整枚举确认该章消失或补入；交换两次读取的范围，改由显式 ID 核实完整清单中某一成员的变化。两种顺序均无监听通知
- **THEN** 依赖旧成员资格的结果和派生更新均失效，不要求再次打开已删除文件。即使完整枚举来自因另一项冲突而零提交的写入规划，结论也相同
- **AND** 将普通文件换成同名目录按稿件消失处理；反向换回普通文件按成员补入处理，仍保留适用的局部诊断
- **AND** 未请求的 ID 不视为缺失；只核实另一项不能替该章确认未变。无关增删不影响稳定的显式选择，迟到清单不能覆盖较新的成员观察

#### Scenario: Do not revive a disproved revision after a metadata refresh

- **WHEN** 原读取使用修订 A，导航发现文件属性改变，随后强读已确认不同修订 B 或文件缺失；在原读取返回前文件又恢复为 A
- **THEN** 原读取仍失效，不能因最后一次读到 A 或早先发起的同版读取迟到而发布旧结果；重新取得的稳定视图可以正常使用

### Requirement: Account for each managed manuscript replacement or deletion at its actual boundary

工作区 SHALL 在每个受管稿件文件实际替换或删除成功时，按执行顺序确认该项的变更身份、批内身份、作品、文档类型与稳定 ID、操作、原修订和本次提交修订。新建时原修订为空，删除无新修订。不同操作即使文档或修订相同也 SHALL 可区分。后续读回、诊断、可选回调、审阅与整批返回均不得成为确认该项的前提。计划、暂存、拒绝和外部文件变化 MUST NOT 算成本次提交。

工作区 SHALL 保留同书写入顺序、目标与关联文档占用、替换前核对、索引与已保存读集失效、审阅和通知的原有边界。只将实际提交的项及其对应修订交给所属操作；写后读回的不同修订 MUST NOT 自动替换本次保存结果中的修订或后续修改的预期修订；向工具提供这些事实 MUST NOT 额外触发写入、审阅确认或文件变更通知，也不得把一次文档提交视为整个联动目标已完成。

#### Scenario: Distinguish a skipped write from an identical replacement

- **WHEN** 一次操作在确认内容相同后未替换，另一次实际替换了文件但字节修订与原修订相同
- **THEN** 前者没有提交，后者恰有一次替换记录且新旧修订相同，不凭同版替换推进内容版本或编辑时间

#### Scenario: Preserve the committed revision through an external replacement

- **WHEN** 文档从 R1 替换成 R2，随后外部编辑器在读回前改成 R3，可选提交回调同时失败
- **THEN** 本次操作保留 R1 → R2，核对现稿可以观察 R3，不把 R3 归给本次操作，不把 R2 绑定到 R3 的文件属性，也不为确认 R2 重试替换

#### Scenario: Protect an external edit on the next chapter patch

- **WHEN** `book_generate_chapter` 将 R1 替换成 R2，读回前外部编辑器改成 R3；随后仅依据前一操作的提交修订，对该章发起一次原本可定位的段落块修改
- **THEN** 第一次调用保留 R2 的实际提交并按既有部分成功或冲突语义反馈读回差异，不能返回 `saved` 并将 R3 当作自己保存的版本。第二次修改以 R2 为基线发生冲突；磁盘仍为 R3，两个调用合计只有一次 Writer 替换，第二次没有新待审项或提交通知
- **AND** 对照没有外改的试次，第二次修改以相同方式取得 R2 后可正常提交；另行按已核实的当前修订修改仍走原路径，不新增强制读取或重试

#### Scenario: Distinguish preflight rejection from a committed prefix

- **WHEN** 一组受管关联操作在执行前发现联动目标被占用；另一次通过占用检查后第一项替换成功、第二项在替换前冲突、第三项尚未执行
- **THEN** 前一组零提交；后一组只确认第一项的实际修订，保留冲突与未执行项的区别，通知只覆盖已提交前缀，未提交项没有成功确认或待审改动
- **AND** 冲突核实的外部变化仍使相应旧读取失效，不作为应用的提交或额外提交通知

#### Scenario: Account for linked updates and a deletion once each

- **WHEN** 通过受管删除路径删除一个有引用的目标，并由工作区实际改写关联资料
- **THEN** 按实际顺序分别确认关联替换与删除，归属于同一次工作区变更；删除保留原修订且没有新修订，关联写保留自己的前后修订。沿用原批次通知，不因新增记录再通知一次

#### Scenario: Keep simultaneous writers separate

- **WHEN** 同书两个会话分别写入未互相占用的文档，期间还有手动保存或作者主动撤回；另在普通目录会话中通过受管路径写入稿件
- **THEN** 每项提交只归给实际发起操作。手动保存和撤回不增加任一 Agent 调用的提交数，普通目录工具得到自己的实际结果但不借用小说会话的审阅身份
