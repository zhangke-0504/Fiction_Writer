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

#### Scenario: Draft before an already written reveal

- **WHEN** 回到较早章节写作且较晚章节已经保存了揭晓段落
- **THEN** 早章的正文请求不能收到来自后章的已发生事件证据；大纲和伏笔仍以计划而非已发生事实呈现
