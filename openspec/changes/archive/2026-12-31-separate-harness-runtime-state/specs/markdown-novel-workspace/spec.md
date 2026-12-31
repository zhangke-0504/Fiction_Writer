## ADDED Requirements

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
