## ADDED Requirements

### Requirement: Resume the pending chapter request after a transient connection failure

写章正文在收到响应头前发生符合 Harness 条件的暂态连接故障时，写章流程 SHALL 在同一写章调用中复用原正文请求和当前待写单元。连接补发及同一待写单元的其他恢复遵守 Harness 的五次额外派发总额。每次连接补发前 SHALL 复用现有核对步骤，检查取消、目标及已用来源修订、章节顺序和适用锚点。补发耗尽或核对受阻后 SHALL 以实际原因返回，保留已核对的完整片段、待写单元和已提交稿件。完整响应及最终稿件沿用现有验证和提交规则。

#### Scenario: Recover a pending prose unit after previous progress

- **WHEN** 此前的章或片段已有效保存，当前正文请求连续五次在响应头前遇到暂态连接故障，第六次返回完整正文，且各次派发前的核对通过
- **THEN** 原写章调用继续推进。已有片段保留原顺序，生成成功的片段计入一次，整章经现有提交检查正式写入一次，已有章的修订保持原值

#### Scenario: Preserve a chapter checkpoint when recovery stops

- **WHEN** 同一待写单元的额外派发额度用尽，或退避期间作者取消、目标或已用来源修订发生冲突
- **THEN** 仍受阻的待写单元正式提交数为零。已有正式写入和可恢复片段保留，失败或取消可定位到该章及原因，同一会话继续时核对当前修订与剩余工作

## MODIFIED Requirements

### Requirement: Streamed chapter failures are distinguishable and non-committable

写章工具 SHALL 在收到协议认可的完整正文结果并通过取消、版本和写入校验之后才提交。供应商明确输出触限、缺少有效终止的流及 Writer 本地篇幅保护 SHALL 分别处理且有可区分的诊断。无法恢复时 SHALL 返回可区分的失败结果。中断或触限响应中的部分预览 MUST NOT 进入已完成片段或正式正文，也不得计入完成。收到响应头后的暂态不完整流只有在未取消、当前生成单元未写入且版本前提仍成立时，才允许在同一 Run 对该单元自动重试一次。该重取与响应头前的连接补发共用同一待写单元的额外派发总额。

对 `draft`、`append` 和明确授权的 `replace`，写章工具 SHALL 支持用单个完整请求交付普通章节，并能按场景或情节段落分次生成与拼合长章。整章或章内请求明确触限时，有可拆分的未完成工作就 SHALL 在同一活动 Run 中重排更小的生成单元并自动继续。触限后的缩小请求须改变未完成单元的范围，且保留原定交付和作者约束。每次新增正文请求 SHALL 使用适用的本书资料、当前情节目标、所需的衔接与此前已完整生成片段的相关尾部。各请求用到的正文和资料 SHALL 继续受原有来源修订与情节披露限制保护。私有片段用于同一章的内部衔接，跨章已发生事实 SHALL 来自已提交的正文。

整书正文请求 SHALL 以适用于正文的有界流时限区分启动、空闲和总时限。响应头后的明确本地流时限终止 SHALL 保留 `timeout` 分类，可通过同一活跃 Run 缩小当前未完成段落继续，前提是该单元尚可拆分、有效范围和来源修订仍成立且作者未取消。使用段落目标匹配的实际额度，保留已有完整片段；最小单元仍受阻时记录实际原因并保留断点。未完整终止的候选不得进入正文或完整片段。

通过正常终止取得的完整片段 SHALL 能成为可恢复断点。正式章稿一旦完成 SHALL 经现有提交流程一次交付，`append` 只增补原正文，`replace` 仅在明确授权的目标章生效。普通 `draft` 保留不覆盖已有正文的规则。`insert` 的局部篇幅、既有锚点、候选校验及相关提交流程继续适用。取消、冲突或拆到无法继续时 SHALL 定位章节、原因和剩余部分，保存可用断点和已提交成果。

#### Scenario: Chapter three stream closes without a terminal event

- **WHEN** 在前两章已保存后，Messages 的第三章流返回部分文本但缺少正常终止事件
- **THEN** 第三章报不完整流，正式正文仍未提交。若允许重试，至多一次且只重取中断的生成单元。再次失败时前两章及其修订保留，第三章仍待完成，依赖第三章的后续正文等待其提交

#### Scenario: Chapter three reaches the model output limit

- **WHEN** 供应商在第三章整章调用或其中一个未完成场景上明确报告输出触限，其余较小请求可以正常完成
- **THEN** 工具清除该次截断的预览，从已完整生成的片段接上，把未完成场景缩成更小的情节段落，在同一 Run 内交付完整第三章。该场景可再次拆小，已完成片段只出现一次，前两章及其修订保留。

#### Scenario: A long append uses current evidence without rewriting the chapter

- **WHEN** 作者要求续写已有章，供应商只接受分段输出，且后接章有需满足的衔接条件
- **THEN** 续写保留原章正文，分段末尾和后接条件指导后续片段。最终 Markdown 只追加完整的新正文，所有已用来源修订仍有效，写章请求不提前披露未来事件。

#### Scenario: Whole-book prose times out after headers while the chapter is still pending

- **WHEN** 整书正文未完整终止并命中响应头后的本地流时限，待写单元仍可拆为自然衔接的小段
- **THEN** 同一 Run 清除该次的预览，从已完整核对的片段接上，变更未完成单元的边界并继续。本地记录关联原及续接 span 与真实时限分类。只有完整章节经既有提交流程写入时，才计为实际完成。

#### Scenario: Optional whole-book source selection reaches its output limit

- **WHEN** 写章所需的上下文已核对，额外选材请求明确触限
- **THEN** 截断的选材调用和文字均不进入正文请求。同一写章工具仍可使用已核对的必需资料继续，维持作者约束与引用修订，记录本次额外选材因触限略过。缺失的必需证据仍按原规则阻止写入。

#### Scenario: Reasoning consumes the entire whole-book prose allowance

- **WHEN** 整书正文请求明确触限，流证据表明额度主要用于推理且尚无可用正文，当前协议及模型支持低推理强度
- **THEN** 后续整书正文请求可在同一 Run 使用已支持的低推理档，实际出站设置可查。保留同一模型、作者目标、来源修订及写入规则，缩小已触限的待写段。不完整的输出仍不计作正文或断点。

#### Scenario: An eligible minimum prose unit changes its effective reasoning setting

- **WHEN** 最小待写段明确触限，现有供应商适配器确认同一 Run 的实际推理档刚从原设置变为可用的低档，且来源修订仍有效
- **THEN** 可用新的请求身份再派发同一待写段一次。已完整的邻接段不重写，实际派发和旧触限可关联。低档仍失败时保留原停止边界和断点。

#### Scenario: A source changes between completed fragments

- **WHEN** 已取得一个完整片段，作者随后修改该片段实际依据的资料或目标章，同时下一片段在生成
- **THEN** 提交检查发现变化，依据旧输入的片段不进入正式稿件，工具定位冲突并保留此前已提交的章节。无关资料的变化本身不使片段失效。

#### Scenario: The provider cannot complete the smallest useful prose unit

- **WHEN** 有限次缩小生成范围后，供应商仍明确触限，且未完成部分无法在保留作者要求的情况下再拆
- **THEN** 任务停止派发重复的请求，报告可定位的剩余工作，并保留完整的可恢复片段。只按实际落盘的正文计入已完成章节。
