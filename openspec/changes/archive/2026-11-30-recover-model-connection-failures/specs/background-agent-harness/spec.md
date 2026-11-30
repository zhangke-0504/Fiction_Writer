## ADDED Requirements

### Requirement: Recover transient model connection failures before response headers

主 Agent 和写章正文请求遇到已分类的响应头前暂态连接故障时，Harness SHALL 在同一 Run 使用原模型和原出站请求补发，覆盖 Chat Completions、Messages、Responses 及其适用的供应商或兼容端点。暂态连接故障包括由稳定底层代码确认的暂态 DNS、底层建连超时及套接字中断，区别于证书、永久 DNS、未知连接原因和应用内部异常。Writer 自己的请求时限、作者取消、重定向、HTTP 状态响应、响应头后的流故障、输入超限、输出触限和坏工具参数 SHALL 由各自的路径处理。重定向 MUST 被拒绝。

同一主 Agent 逻辑轮或同一待写单元 SHALL 合计最多进行五次额外实际派发，计入首发至多六次。持续在响应头前发生符合条件的故障且时限和前提均有效时，SHALL 允许五次连接补发。已有的同轮或同单元恢复占用该总额，并继续受各自的资格及次数约束。连接补发耗尽 SHALL 结束受阻步骤。只有按现有工作流确定的新独立动作或新待写单元可以开始新的计数。边界按实际出站计算，尚在退避或派发前被取消、到期或阻塞的请求不扣派发次数。

补发 SHALL 使用可取消的有界退避，并遵守该出站请求首次派发的绝对截止时间和各次适用的阶段时限。补发复用首次实际派发的模型、有效上下文、工具定义、预算及原生工具结果配对，含首次派发携带的完整整书指引。已有工具交接的业务状态只更新一次；只有完整有效的回复才能产生新的工具执行。失败后 SHALL 报告终止原因并保留已核对进度。

#### Scenario: Apply five connection retries uniformly

- **WHEN** 主 Agent 使用任一支持协议遇到五次连续的已分类响应头前暂态故障，时限和前提允许第六次实际派发，随后返回完整有效响应
- **THEN** 同一 Run 和逻辑轮共派发六次，使用相同的模型和请求内容，只有成功响应的有效工具调用执行一次。若第六次也同类失败，则报告额度耗尽，保留既有提交

#### Scenario: Preserve the shared allowance across different failures

- **WHEN** 同一逻辑轮内连接补发、坏 JSON 或输出触限续接先后需要派发，或控制阶段的续接请求本身遇到响应头前故障
- **THEN** 每次实际派发使用同一总额，坏 JSON、输出触限或控制阶段中断仍合计最多发起一次同轮恢复。同一逻辑轮实际派发最多六次，成功工具只执行一次，已达次数边界时报告实际终态

#### Scenario: Stop at the applicable retry boundary

- **WHEN** 退避中取消、原绝对截止时间到达、响应头已到达后流中断，或请求遭遇证书错误、重定向拒绝、永久 DNS、未知连接原因或内部回调故障
- **THEN** 连接补发的新增派发数为零。终态保留实际阶段与原因，重定向目标的访问次数为零，已有结果保持可续接

## MODIFIED Requirements

### Requirement: Recover a malformed Messages tool batch before execution once

外层主 Agent 的 Messages 响应达到可接受的消息结束状态，但有工具参数不能解析为 JSON 且本轮没有工具执行时，系统 SHALL 拒绝整批；若同一逻辑轮尚有额外派发额度、且尚未按坏 JSON、明确输出触限或控制阶段中断续接，SHALL 在同一 Run、同一逻辑轮从最后的合法上下文重取一次。坏 JSON 重取、输出触限与控制阶段续接共享一次机会；实际派发计入本轮额外派发总额。该请求若在响应头前发生符合条件的暂态连接故障，按连接规则使用本轮剩余额度。不得猜补参数、部分执行坏批次、回传损坏原生块或重做先前工具动作；失败尝试的临时流式文字不得进入后续请求或持久对话。重取成功按既有校验执行，取消则终止，重取仍失败 SHALL 报告可定位的原因与已保留进度，不自动重开全书。断流、输出触限、鉴权失败和合法 JSON 的 Schema 错误不适用本规则；保留现有上下文预算、取消与往返上限。

#### Scenario: A completed Messages response contains invalid tool JSON

- **WHEN** 外层 Messages 响应已结束，同批含不可解析及原本可解析的工具参数，重取返回合法且通过校验的调用
- **THEN** 初次批次执行和提交数均为零，重取以新请求标识属于同一运行和同一逻辑轮，只有重取后的有效调用执行一次；先前有效回执与文档不被重放，用户不需要发送「继续」

#### Scenario: The single retry also fails or the author stops the run

- **WHEN** 已经重取一次仍未取得合法参数，或作者在重取前／中点击停止
- **THEN** 恢复在达到续接上限或收到取消时结束。坏批次执行数为零，保留原有提交和可核对的进度，并区分失败与取消

#### Scenario: Other model or tool failures do not trigger this recovery

- **WHEN** 响应没有结束、报告长度触限、HTTP 鉴权失败，或工具参数是合法 JSON 但不符合工具 Schema
- **THEN** 沿用各自的诊断和处理路径（明确输出触限按独立的有限续接规则评估），不用本规则掩盖异常或重复请求

### Requirement: Recover an explicit main-agent output limit through bounded steps

绑定小说的主 Agent 在任一支持协议收到明确的供应商输出触限、且本次有效范围内还有可缩小的工作时，Harness SHALL 以最后有效的上下文、实际回执和当前 `BookTaskScope` 续接。触限响应的整批工具 MUST NOT 执行，包括看似完整的调用。该尝试的暂态文字、原生块及参数不得写入持久对话或回传，不得猜补参数或伪造回执。每次续接 SHALL 使用新的请求身份，在同一 Run 内请求一个可独立核对的小动作，按原用途及模型能力装配输入与输出，沿用原有工具执行规则。Agent SHALL 从当前授权内选择动作；候选无须整书 Skill、旧确认流程或关键词门槛。

绑定小说的主 Agent 收到同样的明确触限，且因尚未登记本轮范围或已登记整书范围而指引尚未送达，无法选择已授权的下一步时，Harness SHALL 在同一 Run、同一逻辑轮从最后有效的上下文提供一次控制阶段续接。请求 SHALL 保留当前作者指令及适用的有效引用，用原模型和新请求身份，按单个控制动作实际需要拟定适用的输入和输出额度，只声明适用的现有控制工具。实发输出额度 SHALL 使用同一有效预算，首次指南送达按既有规则处理。保留的原生往返须配对，必要的前文证据和约束须保留。范围尚未登记时，Agent 可选择一个有必要的工具或 Skill 检索、Skill 加载或 `book_task_scope` 登记调用，也可在作者只讨论或指代不清时给出简短回复。整书范围已登记时，控制动作只用于补足 `generate-novel` 的发现、加载或送达。当完整加载结果已等待派发时，SHALL 复用该结果和匹配的工具往返，按首次实际送达规则选用预算并记录派发。仅加载或检索不等于送达。

控制阶段每个响应 SHALL 至多执行一个本次实际声明的控制调用。包含未声明工具、写入工具、多个调用或无效参数的批次 MUST NOT 部分执行。范围登记 SHALL 沿用当前作者指令与有效引用的既有核对，Agent 自行选择是否登记和登记内容。历史目标、私有断点和半截响应均不能授予权限。控制动作取得有效结果后 SHALL 返回正常循环，沿用现有登记、指引送达、目标激活和写入条件。控制阶段的简短答复可处理讨论或澄清，不能结清仍未满足的写作交付。

同一逻辑轮最多一次按输出触限、控制阶段中断或 Messages 坏 JSON 恢复所发起的额外请求。该请求及符合连接重试规则的每次补发都计入同轮额外派发总额。已授权工作再次触限时，只有存在可定位且确实更小的独立动作才可进入另一逻辑轮。控制阶段在同一状态再次触限、重复检索已有结果、候选被拒或无法推进时 SHALL 有界停止。只有新的有效控制进展才可为随后不同阶段提供恢复机会。Harness SHALL 对同一工作单位实施有限的缩小和无进展边界，不能通过更换轮次或窗口重复等价请求，且不自动提额或更换模型。范围不足时不执行写入。无法定位适用的受限动作、必要输入无法装入、取消或持续无进展时，停止受阻工作并保留已提交内容、已核对进度和具体原因。普通目录、委派任务、Writer 本地篇幅保护、控制续接以外的断流、鉴权失败及输入超限沿用各自路径。直接写章或资料生成的明确触限由对应写作工具处理。

控制续接 SHALL 区分等待响应头、等待首个有效载荷、有效载荷后的停滞和绝对总时限。只有协议认可的内容或工具流推进可刷新空闲时限。任一请求都受有界总时限和原取消信号约束。已具备控制续接资格且尚未执行工具的请求遇到适用的本地阶段时限终止时，可使用同轮剩余的控制续接机会，并保留范围、版本和提交约束。响应头前的暂态连接故障 SHALL 走连接补发路径；连接补发耗尽、证书失败、重定向拒绝、未知连接原因、鉴权失败、已知额度耗尽、作者取消或状态冲突时，SHALL 报告实际终态并保留已核对进度。

#### Scenario: Continue an eligible truncated response from the last valid tool results

- **WHEN** 有可独立核对的小动作且小说主 Agent 在任一支持协议明确触限，触限回复中有部分文字及工具候选
- **THEN** 初次回复的工具执行和提交数为零，临时文字清除；从有效历史及回执派发独立的小动作，恢复后的有效工具调用只执行一次

#### Scenario: Repeated output limits or mixed failures do not chain attempts

- **WHEN** 同一逻辑轮先坏 JSON 后触限、先触限后坏 JSON，或恢复尝试再次触限且没有可独立核对的更小动作
- **THEN** 同轮按坏 JSON、触限或控制阶段续接的额外请求至多一次，报告实际终态，保留原有成功提交

#### Scenario: Do not dispatch a narrower continuation when its prerequisites are absent

- **WHEN** 已登记目标无法安全缩小且无适用控制动作，必要上下文无法装入，请求不属于适用范围，或作者在续接派发或执行前停止
- **THEN** 不派发无资格的续接，不执行已取消的动作，保留真实进度并报告对应原因

#### Scenario: Recover the first Chat request before the scope is registered

- **WHEN** 绑定作品的同一会话中已有未完成整书目标，作者明确要求继续，首条 Chat 请求以 `finish_reason: length` 结束且带有截断文字及看似完整的调用
- **THEN** 截断批次无执行或提交。原 Run 同一逻辑轮使用原模型和为控制动作规划的有效额度派发一次只声明适用控制能力的续接，Agent 自行使用既有范围登记。通过核对后沿用正常流程送达指引及激活目标，再实际提交下一章，无需作者重复发送指令，已保存的稿件版本保留

#### Scenario: A saved continuation already has a visible scope tool

- **WHEN** 整书目标已保存在本会话，范围登记工具已可见，主 Agent 在范围登记前触限
- **THEN** 紧凑续接只声明已可用的 `book_task_scope`，仍允许简短澄清并核对本轮作者证据。任何多调用或未声明批次均由原有校验拒绝。其他会话可用适用的既有发现和控制工具。

#### Scenario: Distinguish a progressing control stream from a stalled retry

- **WHEN** 同轮控制续接收到 HTTP 200 和首个事件，一例以有效载荷持续推进并在总时限内提供完整结果，另一例只收到元数据、心跳或不再推进，第三例推进至总时限仍无终态
- **THEN** 完整结果沿用正常工具校验和执行，未完成用例按实际首段、空闲或总时限终止。无效工具参数和部分回复均未执行或持久化。这些续接已用掉本轮的控制续接机会及一个额外派发名额。Harness 保留已核对进度并给出实际失败原因。

#### Scenario: Recover a whole-book request before the guide is delivered

- **WHEN** 本轮已有有效整书范围，主 Agent 在找到或加载 `generate-novel` 前明确触限。对照场景中，完整加载结果已存在且仍等待实际派发
- **THEN** 续接只能推进尚缺的指引步骤。完整加载结果按匹配的往返实际派发，保留首次送达的 `long-writing` 规则，避免重复加载。Agent 在实际送达后继续通过现有工具激活目标，随后才写入整书产物

#### Scenario: Keep control recovery bounded and free of manuscript writes

- **WHEN** 控制阶段的额外尝试再次明确触限、与坏 JSON 混合失败、在派发或执行前取消、重复无进展，或返回含写入工具、未声明工具或多个调用的批次。对照场景是作者要求讨论或指代不清
- **THEN** 对无效批次零执行，按控制阶段中断、触限或坏 JSON 发起的同轮续接至多一次。已有授权仍决定写入范围。讨论或澄清可以收到简短回复，旧目标及稿件保持原状，未交付事项不计为完成

#### Scenario: A scoped follow-up resumes without a whole-book skill or legacy confirmation

- **WHEN** 同一会话的局部续办有已登记的剩余事项，主 Agent 触限且可从现稿和回执定位一个独立动作，未使用整书 Skill 或旧确认入口
- **THEN** 在同一 Run 由 Agent 从有效范围选择并推进该动作，保留和核对已成功结果

#### Scenario: Recover later work after observed progress

- **WHEN** 触限后的拆分动作产生可核对进展，后续的独立工作在同一 Run 再次触限，而且存在更小动作
- **THEN** 系统再次从新的进展点拆小，先前小动作的结果和已提交稿件不被重做

#### Scenario: Advertise only the verified actions during scoped recovery

- **WHEN** 逐项续接筛选出本轮允许的动作，旧工具仍可见但其目标已失败或已满足，且经过核对的后续动作可能尚未被检索
- **THEN** 实际派发只声明该步允许的既有工具。允许的工具可从已注册工具表选择，已经发生的工具调用与结果保持配对，执行仍核对参数和授权。

#### Scenario: Fit a verified scoped action to its own execution budget

- **WHEN** 整书主 Agent 明确触限，Harness 已核对到下一项适用动作
- **THEN** 恢复规划使用单步动作预算和适用的推理设置，核对实发输入、输出和流时限。旧往返可按完整批次压缩，保留需要的状态、近期原生往返和原作者证据。待送达的完整整书指南沿用原有预算及配对结果，同轮额外尝试上限继续适用。
