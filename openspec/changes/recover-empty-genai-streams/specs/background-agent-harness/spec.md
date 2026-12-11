## ADDED Requirements

### Requirement: Recover an empty incomplete GenAI main-agent stream once

绑定小说的主 Agent 使用 GenAI 时，若已建立有效 SSE 响应，可观察到 EOF 或 `[DONE]`，且适配器确认没有模型输出与有效协议终态，Harness SHALL 在作者未取消、原截止时间有效且仍有恢复与派发额度时，在同一 Run、同一逻辑轮原样补发一次。资格适用于首轮及工具结果交接后的请求。正文、思考文本、工具候选及原生输出片段（包括仅有签名的片段）均计为已有输出。无法可靠判断输出或终态的结构、读取异常、格式错误、明确触限、明确拒绝、HTTP 错误、本地超时与取消 MUST NOT 触发本规则。`STOP` 仍是 GenAI 的成功终态，`MAX_TOKENS` 继续按明确触限处理。

补发 SHALL 复用首次实际派发的模型、协议、作者思考选项、系统指令、上下文投影、工具定义、预算及原生工具配对，包括 `thoughtSignature` 和对应的 `functionResponse`。补发 SHALL 使用可取消的有界退避，并遵守首发绝对截止时间。应用层恢复机会与坏 JSON 重取、明确触限和符合条件的本地总时限恢复共享一次。响应头前连接补发和应用层恢复合计占用同一逻辑轮的六次实际派发总额。取消、到期或额度不足而未交给传输的请求 MUST NOT 计作新派发。

已有工具执行、回执及一次性业务交接 SHALL 保持一次。只有完整合法的回复才能产生新的工具执行并进入后续模型历史及持久会话。补发再次失败、取消或无法派发时 SHALL 有界结束并保留实际终止原因、同一 Run 的诊断编号和已完成工作。

#### Scenario: Replay a novel turn before any model output

- **WHEN** 小说主 Agent 在首轮，或在两个合法工具结果交给下一轮后收到有效 SSE，流在缺少模型输出和协议终态时以 EOF 或 `[DONE]` 结束，且额度与时间允许补发
- **THEN** 新派发属于同一 Run 和逻辑轮，出站请求体一致，既有工具和一次性业务交接只执行一次，只有补发的完整回复进入历史并可产生新工具执行

#### Scenario: Keep partial output and explicit failures on their existing paths

- **WHEN** 流在发出正文、思考、工具候选、仅签名片段或无法判定的内容后结束，或者适配器观察到正常 `STOP`、明确触限、读取异常、格式错误、拒绝、HTTP 错误或本地超时
- **THEN** 无输出断流规则没有新增派发，已有分类及对应规则继续生效，失败流的输出与调用不进入历史或执行

#### Scenario: Respect the original deadline and shared dispatch allowance

- **WHEN** 在退避期间取消或到达首发绝对截止时间，或先前连接补发已用尽六次实际派发，或唯一的应用层恢复请求再次遇到断流、触限或超时
- **THEN** 系统没有额外应用层派发，保留实际终止原因、原 Run 诊断编号和既有回执，逻辑轮派发总数不超过六次

#### Scenario: Scope empty GenAI replay to the novel main agent

- **WHEN** 同类流失败发生在普通目录会话、委派任务、写章子请求、探针、行内补全或其他协议
- **THEN** 各入口沿用自身恢复规则，小说主 Agent 的无输出断流规则没有新增派发

## MODIFIED Requirements

### Requirement: Recover transient model connection failures before response headers

主 Agent 和写章正文请求遇到已分类的响应头前暂态连接故障时，Harness SHALL 在同一 Run 使用原模型和原出站请求补发，覆盖 Chat Completions、Messages、Responses 及其适用的供应商或兼容端点。暂态连接故障包括由稳定底层代码确认的暂态 DNS、底层建连超时及套接字中断，区别于证书、永久 DNS、未知连接原因和应用内部异常。Writer 自己的请求时限、作者取消、重定向、HTTP 状态响应、响应头后的流故障、输入超限、输出触限和坏工具参数 SHALL 由各自的路径处理。重定向 MUST 被拒绝。

同一主 Agent 逻辑轮或同一待写单元 SHALL 合计最多进行五次额外实际派发，计入首发至多六次。持续在响应头前发生符合条件的故障且时限和前提均有效时，SHALL 允许五次连接补发。已有的同轮或同单元恢复及合格的 GenAI 无输出断流补发占用该总额，并继续受各自的资格及次数约束。连接补发耗尽 SHALL 结束受阻步骤。只有按现有工作流确定的新独立动作或新待写单元可以开始新的计数。边界按实际出站计算，尚在退避或派发前被取消、到期或阻塞的请求不扣派发次数。

补发 SHALL 使用可取消的有界退避，并遵守该出站请求首次派发的绝对截止时间和各次适用的阶段时限。补发复用首次实际派发的模型、有效上下文、工具定义、预算及原生工具结果配对，含首次派发携带的完整整书指引。已有工具交接的业务状态只更新一次；只有完整有效的回复才能产生新的工具执行。失败后 SHALL 报告终止原因并保留已核对进度。

#### Scenario: Apply five connection retries uniformly

- **WHEN** 主 Agent 使用任一支持协议遇到五次连续的已分类响应头前暂态故障，时限和前提允许第六次实际派发，随后返回完整有效响应
- **THEN** 同一 Run 和逻辑轮共派发六次，使用相同的模型和请求内容，只有成功响应的有效工具调用执行一次。若第六次也同类失败，则报告额度耗尽，保留既有提交

#### Scenario: Preserve the shared allowance across different failures

- **WHEN** 同一逻辑轮内连接补发、坏 JSON 重取、输出触限、符合条件的本地总时限续接或 GenAI 无输出断流补发先后需要派发，或应用层恢复请求本身遇到响应头前故障
- **THEN** 每次实际派发使用同一总额，后四类共享一次同轮应用层恢复。同一逻辑轮实际派发最多六次，成功工具只执行一次，已达次数边界时报告实际终态

#### Scenario: Stop at the applicable retry boundary

- **WHEN** 退避中取消、原绝对截止时间到达、响应头已到达后流中断，或请求遭遇证书错误、重定向拒绝、永久 DNS、未知连接原因或内部回调故障
- **THEN** 连接补发的新增派发数为零。终态保留实际阶段与原因，重定向目标的访问次数为零，已有结果保持可续接
