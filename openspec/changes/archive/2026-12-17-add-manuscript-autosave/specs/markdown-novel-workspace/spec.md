## ADDED Requirements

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

## MODIFIED Requirements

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

### Requirement: Chapter navigation is independent of body editing

当章节目录数据快照、目录状态、搜索词、选中章和界面语言均保持不变时，正文内容、草稿、生成预览或编辑模式的单独更新 SHALL 不重新从目录筛选章节、不重新执行逐章搜索匹配，也不重新生成章节列表行。此保证不要求复用目录重新读取后得到的新快照。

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

### Requirement: Three Markdown workspace modes

作品简介、章节正文、全书大纲、主体说明和伏笔说明 SHALL 在文档区域右上角提供「源码」「分屏」「预览」三个可用键盘操作的切换控件，并明确显示当前模式。源码模式 SHALL 允许编辑 Markdown。分屏模式 SHALL 将源码编辑器与实时渲染并排显示。预览模式 SHALL 只显示渲染内容，正文不可编辑，界面保存操作和 `Ctrl+S` 均不可在此模式提交正文。基本信息、主体和伏笔的属性编辑入口 SHALL 在三种模式中可用。

上述五类文档 SHALL 共用一项本机显示模式偏好，首次默认分屏，跨文档及应用重启恢复用户选择。可用宽度不足以并排显示两个面板时，分屏偏好 SHALL 暂以源码显示，提示用户临时布局，并保持三个模式控件可用。空间恢复时 SHALL 恢复分屏。用户明确选择源码或预览时 SHALL 更新偏好，后续空间变化沿用该选择。

从纯预览主动定位待审改动 SHALL 等同于用户选择正常源码模式，更新当前模式、工具栏和本机偏好。不存在单独的只读源码审阅模式。已有源码或分屏选择 SHALL 保持不变。文档恢复、后台发布、审阅刷新和已被后续模式选择取消的定位 MUST NOT 代替用户切换模式。未提交的章节流式预览仍保持只读。

同一文档的模式切换 SHALL 保留未保存正文、源码光标和撤销历史，并恢复相应的阅读位置。分屏和预览 SHALL 渲染当前未保存草稿，没有草稿时显示当前文档内容，章节生成预览遵循 Harness 的适用条件。开启自动保存时，从源码或分屏显式进入纯预览前 SHALL 安排保存已有的合格输入，不等待完成；该请求可以在预览期间完成。除此以外，切换模式、调整侧栏宽度、开关 AI 面板或改变窗口大小本身 MUST NOT 改变草稿、磁盘正文或保存状态。

稿件渲染 SHALL 支持标题、段落、强调、列表、引用、行内代码、围栏代码块和 GFM 表格。原始 HTML SHALL 保持惰性，大纲情节点注释 SHALL 保留在 Markdown 源码中并在渲染中隐藏。

全书大纲的分屏预览和纯预览 SHALL 兼容以单行章节标记 `<!-- chapter:章节ID -->` 开头、且同一源码行随后有概要正文的无序列表项。预览 SHALL 隐藏该标记并把章号和概要渲染在原列表项内，不改写源码，不改变原始 HTML 的处理，也不丢失分屏所用的源行位置。代码中的字面标记不适用此兼容行为。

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
