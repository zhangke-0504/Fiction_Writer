## ADDED Requirements

### Requirement: Distinguish operation attempts from the writing targets they affect

写作工具 SHALL 保留本次实际执行的各操作及其与工作区提交的对应关系，分别解释已提交、无需变化、冲突、占用、失败和可确认的未尝试项。缺乏证据时 MUST NOT 因工具正常返回、存在同文档提交或未列入 `pending` 就认定该项已满足。批量维护 SHALL 沿用任务、目标与目录或正文部分的区分，保留检查、跳过、待处理和已确认结果的原有含义。关联文件的自动更新不是额外的作者目标。必要联动未完成时，工具 SHALL 同时反馈已提交的部分与可定位的缺口。外层独立操作是否进入执行与每个联动组内部的执行位置 SHALL 分别记录；未知项不推定为已尝试。不得要求新增由 Agent 提供的标识、计划或承诺。

对于能从现稿核实的修改，写作工具与交付结算 SHALL 使用一致的效果判据。充分且仍有效的回读可证明大纲已含指定追加内容或指定可选关联已清除，无需再发起一次返回 `unchanged` 的写入。等效满足 MUST NOT 计为本调用的新提交、待审项或文件变更通知。

对可定位的章节定点修改和主体、伏笔说明补丁，交付核对 SHALL 以作者指定的局部变化为单位。操作参数只标识尝试，整篇修订只标识版本；两者均 MUST NOT 单独替代局部效果。对于一次调用中能够区分的各处目标，按现稿回读中覆盖的目标文字及定位边界分别核对成果是否仍在、已被撤回或已由作者补好。完整回读能唯一对应原目标时，范围外的修改本身不推翻局部成果；局部命中也不能证明另行要求的整篇替换已完成。该核对只影响结算，不改变原有原子写入、修订及锚点规则。

#### Scenario: Preserve both results for one document in a single tool call

- **WHEN** `book_apply_changes` 在一次调用中先用当前修订更新某主体名称，再以同一旧修订更新该主体说明，最后创建一个无依赖的主体
- **THEN** 第一项和第三项各自提交一次，第二项保留修订冲突，工具仍以原有分项结果和部分失败合同反馈。第一项不能证明说明已经更新，第三项不因中间的冲突被阻止
- **AND** 对明确要求这三项的本轮，Agent 可以正常说明阻碍，任务为部分完成；若随后按新修订独立修改同一主体，不因已有回执被拒绝

#### Scenario: Report a committed target and its unresolved linked update

- **WHEN** 本轮明确要求移除情节点及相关引用，通过 `book_apply_changes` 从大纲删除该情节点，大纲已提交，但关联章节移除该引用前失败，另有一项无依赖的操作
- **THEN** 工具按既有部分失败合同保留大纲的实际修订并指出未完成的关联章节，不能只报全部成功或将大纲改报为未写。独立操作仍可执行，回执为 `partial`，只计实际提交；未解决的必要联动使任务仍为 `partial`
- **AND** 改动该章的无关字段不能结清此缺口；同一 Run 内后续独立操作确实清除了失效引用，且其余目标均已满足时，任务为 `fulfilled`。不重放原批次，不改写原回执，不把联动当成新的作者目标

#### Scenario: Stop an outer batch before the next operation starts

- **WHEN** 三项独立操作中，第一项已提交并确认分项结果，在进入第二项前取消；另测第二项确实进入执行后失败的情况
- **THEN** 取消试次只有一项实际尝试和一次提交，后两项为未尝试，不计为两次失败、成功或已交付；原有取消和回执收尾规则不变。另一试次第二项有独立失败结果，未取消时无依赖的第三项仍可执行
- **AND** 无法定位执行位置的旧错误保留未知，不从整批异常、计划长度或某个联动组的失败位置推算其他操作的结果

#### Scenario: Verify an outline addition without repeating the write

- **WHEN** 目录已提交，`book_apply_changes` 的大纲 `append` 因冲突未保存。作者已自行补入完全相同的段落，Agent 回读到完整的当前大纲；另以相同修订重复原追加作为对照
- **THEN** 只读组与返回 `unchanged` 的对照组均为 `fulfilled`，后者不重复追加；两组现稿、实际提交数和待审结果一致，原冲突回执不变
- **AND** 只有长段中的相同子串、截断片段或旧版命中时，不能证明完整追加目标已满足，仍为 `partial`

#### Scenario: Distinguish a cleared optional reference from an omitted field

- **WHEN** 目录已提交，清除伏笔的 `setupChapterId`（请求值为 `null`）发生冲突。作者已移除该字段，完整现稿回读确认相应属性不存在；另测以相同修订重发原清除操作
- **THEN** 只读组与返回 `unchanged` 的对照组均为 `fulfilled`，不因现稿省略已删除的字段而要求再写；两组均不新增该伏笔的提交或待审
- **AND** 只取得未覆盖该属性的投影、字段仍有值或只有过期证据时，该项仍待核实，任务为 `partial`。其他可清除的可选关联沿用相同的缺失判据

#### Scenario: Reconcile a chapter patch at the requested passage

- **WHEN** 本轮已新建第二章目录，另明确要求用 `book_patch_chapter` 替换第一章第一段。分别测试写入后保持原样、作者只改第二段、作者撤回第一段、撤回后再次补好，以及旧修订冲突后由作者自行补好。各组均已完整回读可唯一定位的当前段落
- **THEN** 只有目标第一段仍被撤回的试次为 `partial`，其余为 `fulfilled`，重开结论一致。成功后撤回不抹掉原提交；冲突后作者补好的试次只有目录是本轮提交，不伪造章节提交、回执或待审
- **AND** 对 `blocks` 和精确原文替换分别核对。一次操作涉及多处独立目标时，后续只撤回其中一处仅恢复对应缺口，不因提交时整章原子写入而把各处视为同一目标

#### Scenario: Keep an asset patch local to the requested phrase

- **WHEN** 本轮已交付目录，`book_patch_asset` 成功替换主体或伏笔说明中唯一定位的一处短句。完整回读时仍能唯一对应目标边界，分别确认作者只改了另一句、撤回了指定短句、或在撤回后恢复了目标短句
- **THEN** 只改另一句和恢复目标短句均为 `fulfilled`，指定修改仍被撤回时为 `partial`。三组保留同一组实际提交，不把整篇说明指纹变化当作局部修改失效
- **AND** 若另有明确的整篇说明目标，补丁后的全文恰好满足该目标时仍可结清；仅满足短句不得掩盖独立的整篇缺口

#### Scenario: Do not guess a patch outcome from an ambiguous match

- **WHEN** 在已有独立交付的情况下，一处局部修改仍待核实。回读只覆盖部分目标、可定位的旧短句仍在而另一段出现相同替换文本，或段落移动后有多组重复的上下文候选而不能唯一对应
- **THEN** 这些观察不能结清该项，仍为 `partial`，也不能单凭位置变化认定作者撤回。之后获得足以唯一定位目标的当前证据才更新该项，不把旧段号、任意子串命中或工具正常返回当作证明
- **AND** Agent 仍可直接结束并说明阻碍，或按原有能力自主取材和改稿；不得为结算追加模型裁决、强制取证、写入或重试

#### Scenario: Distinguish a maintenance result from a new replacement

- **WHEN** 明确接续维护任务时，已有发布意图与现稿修订一致，另一目标仅检查无需修改，第三项仍待处理，工具正常返回任务摘要
- **THEN** 可核实的原成果仍有效，检查结果与待处理项分别保留；前两项不产生本调用的新提交，正常返回不表示整项维护已完成

#### Scenario: Do not equate a partial repair with a settled target

- **WHEN** 一致性维护在一份资料上成功提交可定位的修改，仍有一个独立问题被标为待处理；另一个章节只有目录满足，正文为空
- **THEN** 保留已发生的实际修订、未解决问题和空正文缺口，不能用资料的提交或目录计数认定全部问题或正文已经交付

### Requirement: Confirm private unit progress separately from manuscript publication

只有成功保存的可复用完整私有单元 SHALL 按原有单元身份计入对应的片段进展。窗口进展与正式提交 SHALL 独立；预览、不完整流、拆分计划、发布意图、单元复用和已满足的发布修订 MUST NOT 仅凭这些状态增加正式提交或待审项。重复观察同一单元不得重复获得进展。已发布断点只证明对应尝试的成果。相同 Run、章节和模式 MUST NOT 单独作为复用依据，独立的新请求 SHALL 按当前修订和本次方向执行。重启沿用现稿与现有记录的核对规则，不重建缺失的写入或回执。

#### Scenario: Save a complete unit before the chapter is ready

- **WHEN** 长章流先有预览，随后保存拆分计划，再成功保存一个完整单元且仍有待写片段；另测该单元保存失败
- **THEN** 仅实际保存成功的完整单元提供一次对应的片段进展；两组均无该章正式提交、待审或可当作现稿的预览。保存失败仍按原错误处理

#### Scenario: Rewrite or append twice without resuming the first publication

- **WHEN** 主 Agent 在同一 Run 中对同章连续两次独立调用 `book_generate_chapter`，第二次使用第一次返回的有效修订并给出新的写作方向，未要求续办，模型可分别返回不同的完整正文；分别测试两次 `replace` 和两次 `append`
- **THEN** 两次均实际生成并各提交一次，两份回执各计一次对应提交；重写保留第二次生成结果，续写保留原文并按序各追加一次，不能把第一次的修订作为第二次已保存的结果
- **AND** 对照明确续办仍可用的已发布断点且现稿匹配时，复用原成果，零新增生成、提交或待审；现稿冲突时不以旧断点覆盖外改

#### Scenario: Keep a newer unfinished checkpoint when an earlier publication is cleaned up

- **WHEN** 同章同模式的第一次发布已成功，第二次独立写作只保存了可复用的私有片段，随后完成第一次发布的清理
- **THEN** 清理不能删除或满足第二次尝试的断点；该片段不计为正式提交，重开不自动执行，作者明确续办时仍按现稿与对应断点核对

#### Scenario: Explicitly resume the newer attempt after stopping mid-chapter

- **WHEN** 同一 Run 第一次写章已发布，随后对同章同模式另行写作，第二次真实保存一个完整私有单元后、剩余单元完成前用户停止。重开同一会话，现稿与必要依赖未变，作者明确要求继续第二次写作
- **THEN** 停止时现稿仍是第一次发布的版本，第二次仅保留私有进展。重开本身不派发、不写入；明确续办后复用第二次的完整单元，只生成剩余内容，不将第一次发布当成第二次已经满足
- **AND** 完成时仅新增一次对应的正式提交，保留的单元在最终正文中只出现一次。另测现稿已被外改时，沿用修订核对，不用旧断点覆盖外改

#### Scenario: Reopen after replacement but before the receipt

- **WHEN** 第 36 章已有发布意图，文件实际替换后、审阅确认与工具回执持久化前 Worker 异常退出
- **THEN** 重开保留现稿、可用断点和中断状态，不自动派发、不补造回执，未确认审阅仍报告信息不完整
- **AND** 作者明确续办且现稿仍与预期发布修订相同时不重新生成或替换，新调用不把已满足算作新提交；另行要求重写允许新修订，外部改稿不得被旧断点覆盖

#### Scenario: Reopen after the receipt but before checkpoint cleanup

- **WHEN** 单独试次确认第 36 章文件、主工具回执与对应私有发布断点同时存在，终态记录尚未追加，此时 Worker 异常退出
- **THEN** 重开仅保留一次原提交回执，原 Run 为中断，既有确认的审阅不重复生成；遗留断点不导致自动续写或重复替换。明确继续时仍按当前修订核对
