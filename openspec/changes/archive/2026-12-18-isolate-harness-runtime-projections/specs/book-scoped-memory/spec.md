## ADDED Requirements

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
