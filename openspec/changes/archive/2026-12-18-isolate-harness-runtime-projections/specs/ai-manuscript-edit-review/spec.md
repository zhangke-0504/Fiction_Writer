## ADDED Requirements

### Requirement: Bound and share review detail reads by the effective revisions

应用 SHALL 对并发审阅详情请求共用有上限的文档读取能力，在尚未开始的读取中优先安排当前文档。只有作品身份与位置、Session、Run、审阅版本、关联成员、映射和所需稿件修订仍匹配时，才可共享对应结果。应用 SHALL 复用有效的未变差异和定位，独立取消无消费者的读取，保持完整待审范围、原始行数、成员身份和导航顺序。

#### Scenario: Share a large review across the editor and sidebar

- **WHEN** 编辑区和侧栏请求同一 Run 的数百个待审块，跨多文档读取尚未结束，侧栏改选另一 Run
- **THEN** 同版共享范围不重复读取，两个 Run 的总读取并发受限，当前文档优先，编辑区仍能取得原详情，已经无消费者的工作释放资源
- **AND** 文档返回先后不改变清单、定位和跨文档导航顺序，部分读取不能冒充完整清单或缩小待审数

#### Scenario: Change one document without changing the review version

- **WHEN** 一份稿件被外部修改或变为不可读，Run 与审阅发布版本未变，其他文档仍含有已保存的原地润色
- **THEN** 重新核对实际修订并更新受影响的关联单元，不能用旧定位允许误撤回，无法核实的成员按原规则标明冲突或不可用
- **AND** 同版且独立的未变差异与映射可继续使用，已保存润色的身份、范围和原始行数保持正确

### Requirement: Publish coherent review results across concurrent reads and decisions

审阅 SHALL 仅在归属、发布版本、文档依据和运行状态仍适用时发布可操作的详情。跨文档关联决定 SHALL 按完整关联依据处理。共享、延迟或取消详情读取 MUST NOT 产生占用空档、合并不同阶段的提交证据或用旧结果恢复已失效的决定入口。

#### Scenario: Interleave publication, a draft save and a linked decision

- **WHEN** 旧详情在途时 AI 确认提交，发布前另一会话尝试写入同一文档，随后作者保存润色并请求单块或批量决定
- **THEN** 在途及待审占用连续，异会话不能抢占，过期决定不套用到新稿，最新详情保留实际已保存的映射
- **AND** 关联单元的部分成员尚未核实时不能将它作为完整可撤回单元处理，独立有效项仍可处理

#### Scenario: Recover a partial undo without relying on cached details

- **WHEN** 批量撤回中部分成员已确认、其余冲突或结果不确定，应用在详情刷新前重启
- **THEN** 依据已持久化的分项事实与实际修订区分已结清、未决和不确定成员，仍占用相关未决文档，不凭相同文字推定提交或重放撤回
- **AND** 待审作用域被硬删除后，迟到读取不会恢复相应记录、入口或占用
