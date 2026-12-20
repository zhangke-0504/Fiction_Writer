## ADDED Requirements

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

## MODIFIED Requirements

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
