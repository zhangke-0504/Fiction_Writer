## ADDED Requirements

### Requirement: Observe manuscript commits and private progress without driving them

`workspace.document.committed` 和 `writing.checkpoint` SHALL 只反映已发生的相应操作。诊断回调是否被转发、字段是否可用、输出失败或重复观察 MUST NOT 改变实际提交、工具回执、原文证据失效、任务交付、审阅或窗口进展。后台不得从诊断事件或日志回填业务事实。正常诊断 SHALL 保留原白名单、事件名称、安全引用、修订指纹及适用的会话、运行、工具、工作区变更与通知关联；不得记录原始业务对象、稿件、草稿、提示、参数、路径、密钥或原始异常。

#### Scenario: Suppress observation before it reaches the tool loop

- **WHEN** 同一合成写作分别使用正常输出、空输出、抛错输出，以及在工作区或写章端不转发相应诊断事件的路径
- **THEN** 相同输入下实际替换、持久回执、已读原文失效、完整单元进展、窗口接续、任务结论和待审结果一致。缺少诊断只表示观察缺失，不表示操作未执行

#### Scenario: Supply a diagnostic without an operation

- **WHEN** 工具只产生形似成功提交和完整单元已保存的诊断事件，没有执行文件替换、删除或断点保存；另测真实操作的诊断被重复转发
- **THEN** 前者不增加提交数、交付或窗口进展，不使真实稿件证据失效，也不增加待审项；后者不重复登记真实操作或发送第二次变更通知

#### Scenario: Correlate ordinary operation and partial failure without exposing content

- **WHEN** 同一作品的两个会话并发运行，A 的工具先成功替换一份资料、再因冲突未提交另一份，B 在重叠时段内只保存一个完整私有单元，未发布章节
- **THEN** 正常诊断可按 A 的 `runId`、`callId`、`changeId`、安全文档引用和修订关联实际提交及其通知 `journalSeq`，失败项不冒充提交；B 的私有进展仅按自己的 Run、任务和单元关联，不借用 A 的提交或通知
- **AND** 与文件、持久回执、审阅和通知独立核对，B 没有新增正式提交或待审项。沿用现有事件和字段白名单，不暴露正文、私有内容、原始参数、供应商原始调用标识或绝对路径

#### Scenario: Keep observed revisions and attempt counts attributable

- **WHEN** 写章提交 R2 后读回外改 R3；另测普通写作批次只进入第一项就取消，后两项尚未执行
- **THEN** 提交与写章结果中指向本次保存的修订指纹只能对应 R2，不把 R3 标为本次生成成果。普通写作的 `writing.task_result` 如有尝试计数，只计实际进入的第一项，不用计划长度或关联文件数代替；缺少事件不推断未发生操作
