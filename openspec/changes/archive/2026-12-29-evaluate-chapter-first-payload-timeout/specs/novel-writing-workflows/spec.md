## ADDED Requirements

### Requirement: Compare first-payload deadlines on isolated chapter drafts

首载荷时限试点 SHALL 通过项目接口在独立书库、新书和新会话中，针对同一合成题面的空目标章执行一次 `book_generate_chapter(mode=draft)`。仅改变该调用中正文流 `chapterDraftStream` 收到响应头后等待首个有效载荷的时限：A 固定为 60 秒（与生产首载荷默认值一致），B 为 120 秒。两臂整章与片段正文流的响应头、空闲和绝对总时限 SHALL 分别保持 30、60、300 秒，保留原有恢复规则。实验 MUST NOT 改变生产默认值、其他实例、非正文请求、公开接口或持久化设置。

#### Scenario: Compare matched requests without planning drift

- **WHEN** 运行同一对 A、B 试次
- **THEN** 两臂采用同一构建、模型行、有效思考档、起始材料、章节目标和五篇随包正文指南，整章首发输出上限同为 8,320；可核对实际派发条件及选用的阶段时限。不重新生成整书规划，不继承另一臂的稿件或断点

#### Scenario: Keep the candidate local to the trial

- **WHEN** 先运行 B，再运行 A 或普通会话，或 B 内部发起只读回取、分段规划和拆段正文
- **THEN** 只有 B 的正文流使用 120 秒首载荷时限，A 和普通写章仍使用 60 秒；非正文请求的原有时限不变，片段仍按原规则计算输出预算

### Requirement: Verify first-payload boundaries and recovery with controlled streams

离线验收 SHALL 使用可控 GenAI 流独立验证响应头、首个有效增量、已有进展后的空闲、绝对截止及取消。仅 HTTP 成功、空 SSE 事件或心跳 MUST NOT 算作有效进展；任何阶段均不得延后绝对截止。离线通过不得当作真实模型对照结果。

#### Scenario: Separate late first payloads from keepalives

- **WHEN** 在相同头部延迟下，头后分别到 59、61、90、119、121 秒才出现首个非空正文，随后可正常完成，或始终只有心跳
- **THEN** 59 秒两臂原流均成功；61、90、119 秒仅 A 原流为 `first_payload` 超时，B 原流成功；121 秒和仅心跳两臂原流均为 `first_payload` 超时。可等比缩时，不能用首事件代替首载荷

#### Scenario: Progress can precede a visible preview

- **WHEN** 头后 20 秒先收到非空思考，70 秒才有正文并及时结束；另有收到有效增量后停滞超过 60 秒、未收到响应头即到期、持续进展至绝对截止的对照
- **THEN** 首例两臂均成功，首次预览晚于首载荷；其余原请求分别记录 `idle`、`headers`、`total`，不算首载荷超时

#### Scenario: Keep private fragments and final commits distinct

- **WHEN** 原流超时后按现有规则拆段，或在等待、预览或恢复期间取消或遇到目标修订冲突
- **THEN** 不完整预览被清理且不计入断点或正式正文；正常恢复的完整片段合并后只提交一次。取消或冲突保留既有有效进度，不提交迟到结果，不继续派发

### Requirement: Bound the opt-in live Gemini deadline pilot

真实试点 SHALL 只在单独显式启用时使用已保存的 `gemini_for_test`、唯一选定的 GenAI 模型行和 `xhigh`。预先固定 12 对的题面与串行顺序，AB、BA 各六对。整批上限为 24 个整章首发、96 次实际模型派发和 2 小时，所有轮次共享。常规测试和默认入口 MUST NOT 发起真实模型请求；不得自动改用其他连接、扩大预算或补抽样本。

#### Scenario: Refuse an ambiguous or changed live setup without fallback

- **WHEN** 没有显式启用、指定连接或模型不唯一、档位不可用，或已派发条件与冻结计划不一致
- **THEN** 默认入口仅离线运行；已知不可用时不发真实请求。运行中发现失配时保留已发计数、标明原因并停止该批，不让失配样本进入有效配对，不替换模型重跑

#### Scenario: Count actual sends and stop before crossing a cap

- **WHEN** 连接补发、断流重取、分段规划或片段消耗剩余总额，或整批到时或被人工中止
- **THEN** 每次真实派发只计一次，预备、退避、脚本调度不计。第 24 个首发后不得新增单元；第 96 次可在剩余时间内完成，但不得发出第 97 次。到时或中止即取消在途请求，不再排队；分别保留未启动、不完整配对和已提交结果

#### Scenario: Leave the source workspace untouched

- **WHEN** 试点正常结束、失败、超时或取消
- **THEN** 原书库和原供应商配置不变；关闭隔离实例，清理临时凭据。报告不含凭据、地址、用户内容、原始请求响应、思考文本、稿件或原始日志

### Requirement: Distinguish late original delivery from eventual chapter recovery

试点报告 SHALL 以同一启动、worker、Run、工具调用和实际请求标识关联整章首发、响应头、首载荷和流终态，按原请求标识追踪补发与恢复。首次预览和正式提交均从整章首发派发计时。首发结果和章级结果 SHALL 分开列示，不能从另一次生成倒推已取消原流的结果。

#### Scenario: Calculate header-relative wait and preserve unknowns

- **WHEN** 同一请求的 `model.finished.firstPayloadMs` 和 `headersMs` 均为 8,801，或另一请求在头后 60 秒超时而没有 `firstPayloadMs`
- **THEN** 前者头后等待为 0 毫秒，不取首个预览时间；后者仅列 `elapsedMs − headersMs` 为已观察等待下界，真实到达时刻未知。无匹配终态、无法辨别的边界或缺少必要指标单列，不填零或判作成功

#### Scenario: Count a delivered late original only with matching evidence

- **WHEN** B 组整章原请求的 `firstPayloadMs − headersMs` 在 `(60_000, 120_000)` 毫秒内，或原请求在晚到增量后失败再由拆段完成
- **THEN** 只有原流正常结束、未借助替代生成、写章工具成功且唯一正式提交、回执与非空最终章稿修订一致时，才计作延长区间内原流交付。读数恰为 60,000 或 120,000 毫秒时单列为边界样本，不计入延长区间。晚到后失败另列；恢复成功只计章级交付，片段与回取不是新整章首发

#### Scenario: Report tail cost and insufficient evidence

- **WHEN** 生成比较报告，包含失败、取消、未提交、未配齐或没有慢请求的批次
- **THEN** 分臂列出已启动数、有效配对数、各阶段结果、首预览与正式提交的中位数及 P90 和样本量、首发后 300 秒内及最终提交率、拆段率、实际模型派发、估算输入和可见用量。单列边界慢样本、断流、重复开头、遗漏及重复提交；缺失用量不以预算代替。样本不足时结论为证据不足，不自动变更默认时限
