## ADDED Requirements

### Requirement: Answer inventory and delivery questions from saved facts

绑定小说的 `book_get_context` 及工作笔记收尾 SHALL 按同一有效作品视图取得当前统计、目录和索引。所需事实完整有效时，纯统计、元数据目录、索引及收尾计数 MUST NOT 为生成结果而准备整书正文。响应字段、顺序、原有预算和分页 SHALL 与完整读取一致，不能将工具内部的事实查询算作已派发原文。已观察到依赖项变化时（包括写入在拒绝提交前核实的变化和定向读取确认的成员缺失），统计、索引页、交付计数及目标定位 SHALL 放弃失效组合，重新取得一致视图或沿用原不可用反馈，不得用混版数量推断交付完成。

#### Scenario: Count all readable items and actual diagnostics beyond a page

- **WHEN** 目录超过一页，含空白章、普通正文、主体和伏笔，另有重复情节点、单个来源的多处断链及不可读文档，Agent 请求 `index=summary`
- **THEN** 返回完整可读集合的 `chapters.catalog`、`withProse`、`withoutProse`，主体和伏笔各自的 `total`、`withBody`，大纲引用（含同版修订和 UTF-16 长度）或 `null`，以及与完整读取诊断条目数一致的 `diagnosticCount`
- **AND** 正文仅有空白不算非空，断链不按链接出现次数累计，响应不夹带正文或内部依赖数据

#### Scenario: Page the same indexes after a revision change

- **WHEN** Agent 翻阅 `chapters`、`subjects`、`beats` 和默认目录，期间修改已润色章节、调整同序章节或重复大纲情节点
- **THEN** 以当前修订和既有排序返回标题、主体种类、非空状态及适用的润色状态，情节点按首次出现顺序去重，目录保留准确长度与修订；页状态、索引标识及实际续页位置与完整路径一致

#### Scenario: Finish catalog and prose deliveries separately

- **WHEN** 工作笔记目标为十章，已有十章可读目录，其中一章只有空白正文，分别以目录和正文为交付目标收尾
- **THEN** 目录计十章、正文计九章，沿用实际操作结果计算各自的任务状态；统计不触发补写、不把存在的空章当成已交付正文

#### Scenario: Move the only nonblank body across batches

- **WHEN** 六章中只有第一章非空，首批已读第一章后先清空它再写入第六章，另一强读在旧查询返回前确认第一章已空，监听尚未通知
- **THEN** 不得把先前的第一章与后来的第六章同时计为非空。修改已稳定时，统计与目录索引反映六章中仅第六章有正文，正文交付目标为两章时不能据混版计数报足；目录交付仍按六章计
- **AND** 重取事实不触发额外写入、自动补章或要求 Agent 先执行其他工具

#### Scenario: Count the current manuscript after a rejected desktop save

- **WHEN** 六章中只有第一章非空。统计、章节索引或交付收尾读完首批后，应用外先清空第一章再写入第六章；监听未通知，使用旧稿的桌面保存已核实第一章的新修订并拒绝提交
- **THEN** 稳定后目录仍为六章，只有第六章有正文，两章正文目标未达成。没有其他操作时记为未完成，不能把失败的保存当作交付，也不自动补章
- **AND** 若只清空第一章而不修改任何后续章，统计与索引仍须反映零章非空，不依赖其他文件的变化发现旧稿
- **AND** 若首次统计读完第一章旧字节但结果尚未登记，改由原始写入前核对确认外改并拒绝提交，正文转移后仍只计一章，单独清空后计零章

#### Scenario: Recount after a targeted read confirms a deleted chapter

- **WHEN** 六章中只有第一章非空。统计、章节索引或交付收尾已读第一章后，该文件在应用外被删除或换成同名目录。监听未通知，指定 ID 检测已报告第一章缺失，其他章节均未变化
- **THEN** 稳定后目录和索引仅含其余五章，正文为零章、空白为五章。六章目录和一章正文的交付目标均未达到，不把旧稿计入交付，也不触发补写
- **AND** 该检测只是已发生的观察，不是查询、收尾或写作的前置步骤

### Requirement: Resolve requested sources without prescribing a reading sequence

Writer SHALL 仅为本轮实际需要的原文、目标和无法核实的依赖补读，保留按 ID 直接取原文、翻页、重读、跨章补查及另行修改的选择。自动取材的章节边界、当前选中章、缓存命中与已读次数 MUST NOT 改变 Agent 的显式查询范围、增加写入前置步骤或用摘要替换可取得的原文。

#### Scenario: Read by identity or request a page of short assets

- **WHEN** Agent 指定类型和稳定 ID 取原文、只提供跨类型重复的 ID，或请求 `includeBodies` 的目录页
- **THEN** 类型和 ID 齐全时不要求先取目录，原文、章节段落编号、范围、修订变化反馈和续页不变；只有 ID 时保持唯一性判断和错误
- **AND** 有效事实已覆盖目录时，批量正文只补取当前页按原规则可携带的短资料，不读无关章节全文，不把不同修订的字段和正文拼成同一项

#### Scenario: Place a new chapter and select a polishing batch

- **WHEN** 新章未指定章序，或批量润色按 ID 和章号范围定位目标；之后在正式提交前有章节被重排、变更情节点关联或从空白变成非空
- **THEN** 初始章序、位置指纹及润色目标顺序与完整读取相同，不为定位加载已有有效事实的无关正文；保留逐项现稿读取、位置与修订复核和原有冲突结果，不预先认定整批成功

#### Scenario: Inspect a later payoff and then draft an earlier chapter

- **WHEN** 当前选中第一章，Agent 主动核查第一百章、翻页、扩大检索并重读第一章，随后为第一章自动取材；对照路径在已有充分信息时直接修改
- **THEN** 前一路径始终可以按原范围取得当前原文，第一百章的揭示不因先前查询或缓存命中而成为第一章已发生的前情；直接修改不被强制补查，两条路径都保持既有写入保护
