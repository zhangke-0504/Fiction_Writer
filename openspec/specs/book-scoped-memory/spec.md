# Book-Scoped Memory Specification

## Purpose

规范 Harness 按小说隔离的持久记忆，包括可追溯的作品证据、作者明确保存的长期约定，以及遵循故事时间线的召回。

## Requirements

### Requirement: Book-bound durable memory and provenance

Harness SHALL 从会话绑定的 `bookId` 读写一份独立的 `.fiction-writer/memory.json`，不得按模型传入的书名或路径选择作用域。Markdown SHALL 为作品事实的权威来源。可召回的故事证据 SHALL 标记稳定文档 ID、版本和原文出处。Dreams 可把聊天中值得复用的内容写成独立的会话整理笔记，不得作为作品事实写入或召回。未提交的预览和未被采用的想法不得自动写入作品记忆。

#### Scenario: Recall an old clue in a new session of the same book

- **WHEN** 一本小说的早期已保存正文埋有线索，而在后续章节的新 Session 请求引用它
- **THEN** 能找回带来源的早期段落；另一本同名书的 Session 不召回它

#### Scenario: Discard stale or unsaved evidence

- **WHEN** 作者修改或删除来源文档（包括应用外修改），或生成只产生中途预览而没有提交
- **THEN** 后续召回不使用旧版本、已删除文档或预览中的文字；索引失败不把一次已提交的写作判为失败

### Requirement: Explicit durable author conventions

书内工具 SHALL 能查询和保存作者明确要求长期遵守的约定，并能按作者的新要求更正或遗忘。未明确要求记忆的对话内容不成为持久约定；本轮指令优先于既存约定。

#### Scenario: Remember and update a stable writing convention

- **WHEN** 作者明确要求记下、修订或移除一条约定，并另开同书 Session 或重启
- **THEN** 仅该书取到已确认保存的最新约定，其他作品不受影响

### Requirement: Dreams consolidates reusable author guidance from book sessions

Dreams SHALL 从同一作品尚未整理的已保存作者和助手对话中提炼下次同书 Session 仍值得知道的内容，优先整理作者透露的写作习惯、风格要求和协作规则，也可整理会话中已经定下、仍有延续价值的创作决定。Dreams SHALL 根据语境理解适用范围，不以作者明确要求保存或重复表达为前提。一次性的局部要求和作者未采纳的助手建议不得作为长期偏好保存。

Dreams SHALL 将笔记和已整理到的位置一起保存在本书的 `.fiction-writer/memory.json`，归并已有笔记并体现之后的修正，不覆盖作者显式约定或正文索引。没有值得更新的笔记时，已有笔记保持不变，只记录这次读到的位置。整理或写入失败时，保留原笔记和位置。梦记仅供同书召回，是创作参考而非正文证据；本轮作者指令和显式约定优先。

#### Scenario: Remember a writing preference without a save request

- **WHEN** 作者在改稿时说「这段用动作来写吧，我不喜欢旁白直接解释人物在想什么」，没有请求保存
- **THEN** Dreams 提炼出尽量用动作表现人物内心、少用旁白解释的偏好；同书的新 Session 可按需召回这条笔记，其他作品不可召回，它不成为作者显式保存的约定

#### Scenario: A local instruction does not become a book-wide preference

- **WHEN** 作者只要求缩短当前一句，助手又提出了一个作者没有采纳的结局，且本批没有其他值得复用的内容
- **THEN** 笔记不增加「全书偏好短句」或该结局；本批仍记为已整理，不在下轮重复分析

#### Scenario: A later correction replaces outdated guidance

- **WHEN** 后续对话中作者修正了已有梦记的适用范围
- **THEN** 整理成功后，同书召回返回更新后的笔记，不保留互相矛盾的旧版本，也不改动已有显式约定

### Requirement: Story timeline scope

召回 SHALL 区分既有正文事实、计划中的大纲／伏笔和作品级约定。指定目标章时，后续章节的正文不得作为已发生的情节注入该章。

写章指引中的定向取证 SHALL 沿用既有的正文、计划、约定与参考来源边界。检索到一段话不等于已经核准其中的主张，读者可见也不等于所有人物知情或获准转述。Writer MUST NOT 为此新增召回模式、自动预读、持久化人物知情判断或把计划提升为正文证据。

#### Scenario: Draft before an already written reveal

- **WHEN** 回到较早章节写作且较晚章节已经保存了揭晓段落
- **THEN** 早章的正文请求不能收到来自后章的已发生事件证据；大纲和伏笔仍以计划而非已发生事实呈现

#### Scenario: A disclosure plan does not replace the prior event

- **WHEN** 前文已有两人的私下约定，目标章计划却把全场人物都安排为第一次获知，写章模型又得到了一段可见的前文
- **THEN** 既有取材仍把先前约定与目标章计划分开，按当前章节边界提供材料，不替角色决定披露范围，也不要求作者增加资料字段

#### Scenario: An optional lookup is not an admission check

- **WHEN** 当前材料已经够用，或一次有限的普通检索没有命中支持某个事件的原文
- **THEN** 取材不要求再走一套专用召回或补交引用列表，未命中也不自动形成「事件未发生」的事实或阻止合法写作

### Requirement: Reuse bounded extraction results and rank the current eligible corpus

作品记忆 SHALL 仅复用与当前作品位置、文档身份、已保存修订、分段和词项提取规则一致的派生数据，并限制其缓存占用。每次召回 SHALL 根据本次查询、目标章、时间线和可用语料重算相关性，保持来源分类、同分顺序、去重、原文范围和数量限制。历史排名、未确认稿件或其他作品的缓存 MUST NOT 充当本轮证据。

#### Scenario: Repeat a query and then move its timeline boundary

- **WHEN** 对同一作品连续召回，先保持输入不变，再切换目标章、改变查询或省略目标章
- **THEN** 缓存内有效段落不重复提取词项，每轮结果的顺序、原文、修订与来源均和本轮直接计算一致，后章不会泄露到早章，未指定目标章时不引入章节正文
- **AND** 大纲、伏笔、其他资料、显式约定和梦记按各自来源与既有优先级使用

#### Scenario: Invalidate entries and evict cold terms

- **WHEN** 外部修改、删除、章序变化、作品复制或移入回收站再恢复与召回交错，或提取规则改变、缓存被淘汰
- **THEN** 过期项不能作为新证据，按有效稿件重建所需数据，未变化的其他来源仍按当前语料参与排序，同名作品和相同文档 ID 互不污染

### Requirement: Preserve independent memory updates during background computation

后台 SHALL 在应用派生更新时核对作品位置、来源版本及最新记忆状态，保留其他已提交的来源、作者约定、Dreams 笔记及整理进度。取消、过期或失败的派生工作 MUST NOT 用旧副本覆盖较新的记忆或改变已提交的稿件结果。

#### Scenario: Commit a convention and dream notes during a recall

- **WHEN** 旧召回已取得来源，作者在另一个 Session 更正或删除一条约定，Dreams 提交新笔记和位置，另一文档也产生新修订
- **THEN** 旧计算完成后已提交的更改全部保留，仅仍有效的派生项可更新，再次召回不会恢复旧约定、旧位置或过期证据

#### Scenario: Stop or fail a derived update

- **WHEN** 记忆计算被取消、来源已移动或缓存写入失败
- **THEN** 取消不发布迟到更新，旧位置结果不写入新作品，缓存失败按既有降级处理，已保存稿件与持久约定保持可用

### Requirement: Scope chapter-specific recall to visible outline and clue evidence

为具体章节构造召回查询、筛选候选和返回作品记忆时，Writer SHALL 基于同一作品的当前修订、目录和目标章节重新判断可见性。大纲、词典、伏笔和关联资料的自动检索词、标题、摘录和引用须遵循写章相同的结构及披露边界。未到期的受保护事实、后章计划及仅由隐藏区域引出的关联不能充当早章的可用证据。不得通过先截断再过滤丢失保护标记。

有明确目标章的 `book_memory_recall` 与自动写章取材 SHALL 保持既有事实、计划、作品约定和参考资料的来源区别。保留已确认前文、适用的显式约定和原有的梦记使用范围。正文装配不能通过记忆重复带入未裁选的大纲、伏笔、参考或梦记。未指定目标时仍可按既有权限和规则查询全书计划，不新增无目标的正文召回。

#### Scenario: Query before and at the planned reveal

- **WHEN** 同一查询依次用于早章、回收章和全书规划，命中表格同一行的表象与真相以及只在隐藏段出现的链接
- **THEN** 早章仅返回当时可用的有来源信息，隐藏内容不生成独有素材关联。回收章可获得对应回收计划，全书规划仍可查阅原有计划，三次结果均保留正确分类

#### Scenario: Reuse extraction without reusing a later disclosure state

- **WHEN** 已经召回后章资料，再回到早章重写，或作者更改目录、伏笔锚点、词典阶段或源文件后重复查询
- **THEN** 当前结果与按最新快照直接计算一致，未因缓存、先前查询、分段或分页复用后期内容。跨作品不可复用可见性或原文结果

#### Scenario: Preserve accurate evidence ranges after filtering

- **WHEN** 同一行或段落中相邻可见片段之间存在应隐藏的原文
- **THEN** 每个实际返回的原文片段都能由同文档同修订的原始范围回读，范围不跨过隐藏片段。未携带的文本不得计入已读或已派发证据，保留原有预算、去重和数量限制

### Requirement: Preserve the eligible corpus when deferring manuscript reads

独立召回 SHALL 基于当前作品位置和已保存修订准备本轮完整有效语料。只有与直接计算等价的目标无关结构和词项可替代重复准备；无法确认原文可见区间、候选集合、参与频次的段落总数或任一查询词的频次时，SHALL 补取必要正文或使用原完整计算。不得先截断候选再判断披露、排名或去重，缓存容量 MUST NOT 成为语料限制。即使由未提交的写入核实变化或由指定 ID 的读取确认成员缺失，重算范围也 SHALL 包含此前零命中、未入选和仅影响频次的来源，不因正文是否驻留而异。只有与同版原文及现行分段规则一致的完整分段序列才可复用；无法证明时 SHALL 从原文重建受影响项，不得用损坏范围评分或生成摘录。

#### Scenario: Compare every scoring input before returning excerpts

- **WHEN** 同版重复独立召回，包含零命中段落、仅标题命中、同分和重叠段落，随后只淘汰正文或部分词项并改变查询
- **THEN** 仍有效的同版词项无需重新提取；本轮可见段落范围、总数、逐词频次、候选与顺序和直接计算一致，按原规则评分和去重。每份返回摘录能从相同修订按 UTF-16 范围逐字取得，不跨隐藏区域或拆开代理对

#### Scenario: Establish prior disclosure from prose rather than cached terms

- **WHEN** 先召回后章再回到早章，随后调整章序、伏笔锚点、大纲词典或此前正文；计划中的回收章已过，但有关事实没有出现在有效前文
- **THEN** 重新判断披露和可见关联，必要时读取已保存前文核实，不能凭旧词项、标题、计划或词典的「读者已知」认定事实已发生；无目标时仍不引入章节前情
- **AND** 已发生正文、计划、参考、显式约定和 Dreams 继续按各自类别与原用途提供；未命中不限制后续主动查阅或写作

#### Scenario: A source changes after candidate ranking

- **WHEN** 计算期间另一章被保存，或按入选范围回读时发现修订已变化
- **THEN** 不用新正文替换旧排名中的一个片段。独立召回在同一作品位置按原规则整体重算一次，持续变化或作品移动时反馈冲突，不把旧结果发布到新位置

#### Scenario: Rebuild the corpus when a previously unmatched source changes

- **WHEN** 第七章取材时，首批已读的第一章原未命中，先为其增加匹配再删除第六章的唯一旧匹配，工作区已强读确认第一章变化而监听未通知；反向移动时先清除第一章再写第六章。分别在正文驻留和淘汰后执行
- **THEN** 同位置稳定下来后，重算的语料、频次、排序和摘录与当前直接计算一致，既不漏掉未入选的新来源，也不把新旧命中合并；持续变化沿用一次整体重算后的冲突处理，不发布过期分段

#### Scenario: Rerank after a rejected write verifies an early chapter change

- **WHEN** 为第七章取材，第一批结束后在第一、六章之间转移唯一线索，监听未通知，另一写入已核实第一章新修订但没有提交。另测只改已读第一章而不改后续章
- **THEN** 正文驻留、延后取文或补全时都放弃旧语料。同位置稳定后至多整体重算一次，频次、排序和摘录与独立现稿参照一致；持续变化或移动按冲突处理，不发布已知过期的分段
- **AND** 首次读取已取得旧字节、尚未登记修订时，若原始写入前核对已确认新稿，迟到的结果同样不能参与排名或写回分段

#### Scenario: Rebuild the corpus when a targeted lookup confirms deletion

- **WHEN** 为第七章独立召回，第一章含唯一线索。首批后删除第一章，监听未通知，指定 ID 的检测在召回返回前确认该章缺失，未派发评分
- **THEN** 同位置稳定后按剩余语料整体重算一次，段落总数、逐词频次、排名和摘录均与独立现稿参照一致。不返回已删除章的线索，不将其旧分段作为新结果写回；持续变化或位置切换仍按冲突处理

#### Scenario: Rebuild invalid passage sequences even when the revision matches

- **WHEN** 非空章的已保存修订不变，派生分段分别变为空数组、缺段、错序、异常重叠或端点落在 UTF-16 代理对内部，这些输入仍可通过基本的整数、长度和上下界检查
- **THEN** 按同版正文及原分段规则重建，保留算法本身的合法重叠和空白跳段。与无派生分段的独立参照相比，不漏命中、不改变频次和排名、不返回破损字符，也不因重建丢弃其他有效记忆
- **AND** 派生项写回失败不影响本轮基于已核实原文的计算；正常的空白正文仍不参与排名

#### Scenario: Keep disclosure and coverage under cross-book cache pressure

- **WHEN** 两部章节 ID 相同但内容不同的长篇交错召回，包含非空结构化大纲、词典、分阶段伏笔、大量关联和低重复词汇，发生实际词项淘汰并从后章返回早章
- **THEN** 各自结果、可见来源和候选评分依据与独立现稿参照相同；允许完整准备，不能丢弃应参与的章节、跨书借用证据或用后期揭示补齐早章

### Requirement: Reuse the caller's verified draft snapshot without expanding it

写章已有有效文档集合与对应披露选择时，召回 SHALL 在该范围内复用它们，来源稳定时不为召回再次读取稿件全文。完整快照及其合法子集 SHALL 保留原作品、位置代次、来源版本、成员身份与修订、覆盖范围以及适用的披露选择。数组引用变化不代表稿件变新；无法证明归属时 MUST NOT 用调用时的作品或版本为其补签。部分集合、取消或扫描失败不证明其他来源已删除；重叠修改时仍须核实所给来源，不能暗中换稿。来源不符时不得发布相关证据、词项或持久派生更新。

合并分段时 SHALL 按本次已核实的成员确定覆盖范围，不按参与评分或最终缓存的行推断覆盖。已提供且确认为空白的成员不参与评分，成功合并时 SHALL 清除其旧分段。部分回填 MUST NOT 为新增项挤出未覆盖来源的有效分段；超出既有预算时可以不持久化新增项，不得减少本次应参与的语料。

#### Scenario: Recall inside an unchanged writing snapshot

- **WHEN** 写章已取得当前文档及对应目标的披露选择，进入召回后来源稳定，变体只提供保留原来源且仍有效的部分已保存文档
- **THEN** 召回内部额外稿件全文读取为零，结果与直接使用相同输入计算一致，未提供的文档不参与排名，也不据此删除其有效分段记录；记忆文件处理与取得写章快照的成本另计

#### Scenario: Reconcile overlapping derived and durable updates

- **WHEN** 旧召回处理期间另一会话更正或删除约定、Dreams 更新笔记与整理位置，另有已提供的章节被改写或派生缓存写入失败
- **THEN** 不用旧记忆副本覆盖独立更新，已变化的写章来源不能被静默替换；内容未变不重写记忆文件，派生写入失败不撤销或重放已完成的稿件提交

#### Scenario: Keep the source of a filtered snapshot after a managed edit

- **WHEN** 从三章已保存快照选取第一章与第三章，受管修改删除第一章的线索，当前召回已更新记忆文件；随后以原数组和筛选后的旧集合分别为第三章召回
- **THEN** 两者均识别旧修订冲突，不能返回已删除的线索，不能把当前分段改回旧修订。重新取得的有效子集仍只在所给范围内取材，不删除第二章的有效记录

#### Scenario: Reject foreign, mixed or unproven snapshot origins

- **WHEN** 甲乙作品有相同章节 ID，内部召回收到甲书筛选后交给乙书的集合、混合两书的成员、旧位置副本或失去来源的复制数组
- **THEN** 在使用或发布前核实原归属和修订，异书、混合、过期或无法证明来源的输入按既有冲突或不可用语义处理；不得把成员当作当前作品证据，也不得改变目的书的分段、约定、Dreams 笔记和整理位置

#### Scenario: Reject an old snapshot after a conflict without a commit

- **WHEN** 完整快照和合法子集均含第一章。应用外删除该章的唯一线索，桌面保存已核实新修订但因冲突未写入；未收到监听通知，也未通过其他查询刷新分段
- **THEN** 两份旧集合均报告冲突，不返回旧线索或改写侧车，不要求先完成独立召回；若仅修改时间改变且强读已证明同版，两份有效集合仍可按原范围使用

#### Scenario: Reject deleted members before using a supplied snapshot

- **WHEN** 取得含第一章的完整快照和含第一章、第六章的子集后，删除第一章文件或将它替换为同名目录。仅通过指定 ID 确认缺失，未收到监听通知，也未先执行独立召回；分别用两份旧集合为第六章召回
- **THEN** 两者均报告冲突，不返回旧线索，不新建或改写记忆文件。若在合并中、替换前才确认缺失，同样不得发布旧分段；已有约定、Dreams 和整理位置不变

#### Scenario: Reuse a verified snapshot after interleaved navigation

- **WHEN** 某章仅文件修改时间发生变化，在强读确认同版前先读取导航或另做指定 ID 检索，随后分别用原完整快照及含该章的合法子集召回
- **THEN** 两份集合均只在各自原范围内取材，结果与未改时间时相同，召回内部不额外实读稿件全文，不要求调用者重新取得快照

#### Scenario: Remove covered blank passages while preserving omitted entries

- **WHEN** 侧车已有各章分段，受管写入将第一章改为空白、同时改写第二章。分别以新的整组快照和包含这两章但省略另一有效章的子集召回
- **THEN** 在首次成功合并后立即核对侧车：第一章不命中且旧记录已移除，第二章分段属于新修订，未提供章的有效记录不变，不等下次独立召回清理
- **AND** 不丢约定、Dreams 或整理位置；重复同版输入不重写，缓存不可写时仍按已核实内容召回

#### Scenario: Preserve unselected sources at partial refill capacity

- **WHEN** 在 1,201 章的合成作品中，侧车已达 1,200 项来源上限，合法子集只提供已缓存的第一章和未缓存的第 1,201 章；另一变体先达到分段预算
- **THEN** 未覆盖的有效项全部保留，预算放不下的新增项可以不写入。两种情况下都按所给语料正常计算，不扩大选区、不省略应评分的段落、不增加缓存上限
