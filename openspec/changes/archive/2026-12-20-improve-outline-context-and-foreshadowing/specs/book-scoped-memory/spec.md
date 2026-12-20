## ADDED Requirements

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
