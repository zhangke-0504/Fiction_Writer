## MODIFIED Requirements

### Requirement: The main Agent can research the public web on demand

Harness SHALL make `web_search` and `web_fetch` discoverable as read-only tools for the main Agent. The Agent SHALL choose when to use them through the existing natural-language Session flow. `web_search` SHALL use DuckDuckGo by default without user-provided credentials and return bounded source titles, public URLs and available snippets. `web_fetch` SHALL accept a public HTTP(S) URL and return a bounded extract, its source URL and a copyable Markdown `citation` pointing to the URL actually read after any redirect. When the extract is shortened or only its reference is kept in context, the citation SHALL remain with that reference. A search result, failed fetch, or link-only reference is not evidence of delivered page text. The tools SHALL follow Run cancellation and bound their response times. Searches with no matches and failed network requests SHALL have distinguishable outcomes.

#### Scenario: Answer a current question with sources

- **WHEN** an author requests current information in the Session composer
- **THEN** the main Agent can discover and call the web tools, receive source data as a tool result, and use it in the final assistant reply in the same Session

#### Scenario: Read a link provided by the author

- **WHEN** the author gives an accessible public page URL and asks about its contents
- **THEN** the main Agent can read the page directly without a search

#### Scenario: Retain a copyable reference to the actual page

- **WHEN** a readable page is fetched after a redirect and its text is projected to an excerpt or a reference
- **THEN** its Markdown citation remains available with the final source URL; a reference without page text does not count as delivery of that text

#### Scenario: Web research fails

- **WHEN** the search service refuses a request, the page cannot be read, or a network request times out
- **THEN** the tool returns an observable failure to the Agent for this Run; a failed fetch or a search hit does not produce a fetched-page citation

### Requirement: Discover and activate built-in writing skills on demand

小说会话 SHALL 提供 `skill_search` 和 `skill_load`。检索按已注册目录给出候选的简要用途；加载 SHALL 支持直接使用已知注册名，仅提供所选 Skill 的指令。主 Agent SHALL 能在同一 Run 按需选择并加载 Skill；实际随模型请求派发才算送达，不能把检索或加载结果当作派发。

`generate-novel` SHALL 指导全书规划和分步交付。Skill、检索排名、附件和旧工具记录 MUST NOT 启动任务、授予写入权限，或成为受管工具的前置门槛。Harness MUST NOT 以专用任务模式、固定整书阶段机、提示词匹配或包装该阶段机的工具来执行整书。

#### Scenario: Load an applicable writing skill directly

- **WHEN** 主 Agent 处理长篇任务并以已知注册名加载 `generate-novel`
- **THEN** 不需要先检索或登记范围，指引在实际派发后可供 Agent 使用；加载本身不写稿，也不限制或强制下一步

#### Scenario: A valid write does not require skill delivery

- **WHEN** 作者直接要求保存一份大纲或主体，主 Agent 未加载 Skill 就发出合法的受管调用
- **THEN** 工具执行并返回实际写入结果，不要求先加载或派发指引

#### Scenario: Unknown skills and ordinary directories do not start writing

- **WHEN** 模型请求未注册的 Skill、提供任意文件路径，或当前为普通目录会话
- **THEN** 未注册指令不会被读取或执行，普通目录不会因该请求装配小说工具或启动写作

### Requirement: Continue an active writing job across bounded execution windows

绑定作品的活跃写作任务 SHALL 能在同一 Session、同一用户可见 Run 和同一工作区并发保护下跨多个有界执行窗口。每个窗口最多处理 200 轮。存在能推进当前作者目标的可核对新进展时，Harness SHALL 能在窗口结束后保存继续所需的进度并接入下一窗口，无需作者再发消息。进展包括新的必要取材、可复用的完整私有片段或实际提交；重读同一结果、重放写入或重复相同失败不得重置执行边界。当前指令、完整目标、适用限制、真实回执、现稿和必要断点 SHALL 在有界上下文中保持可用。交接不要求已登记的动作列表、阶段状态或指定下一工具。

交接 SHALL 延续当前 Run 的作者指令，服从原有工具数据约束和取消。历史、笔记、Skill 和候选 MUST NOT 独立授权写入。作者停止、作品移入回收站时 SHALL 停止在途工作和后续窗口，区分已提交稿件、可恢复私有片段和未保存预览。退出或重启后不自动派发；作品恢复后也只有作者在同一会话明确继续才按最新现稿和回执续跑。硬删除会话或永久清理作品 SHALL 清理关联状态和私有产物，迟到的结果不得重建。沿用现有运行状态和停止入口。

#### Scenario: Continue an active book after reaching the window boundary

- **WHEN** 一个长篇 Run 已独立完成若干工作，触及窗口轮数上限，仍有当前指令内的待办
- **THEN** 下一窗口使用同一 Run 和最新进展，未完成项可继续处理，已完成项不重放，不因换窗口改变任务范围或冒充交付完成

#### Scenario: A run with no progress does not gain another attempt from a window switch

- **WHEN** 可用请求已达到边界，只有相同的失败或重复读回，没有新的可复用进展
- **THEN** 运行有界结束并保留已有产物，不以更换窗口持续重试

#### Scenario: Stop, reopen or delete a job at the handoff

- **WHEN** 作者停止、退出、移入回收站、删除会话或清理作品时，仍有在途响应或待发窗口
- **THEN** 不从迟到结果派发或恢复已删除状态；重新打开未删除会话只读取历史，明确继续才核对当前稿件和有效断点

### Requirement: Tool-scoped writing requests in a single Harness loop

同一个主 Agent SHALL 理解当前作者目标、选择 Skill 和所需资料、决定写作安排及下一工具。后台 MUST NOT 按自然语言匹配任务模式，也不引入写作子 Agent、固定整书阶段、逐项登记、语义核验请求、审批或等价的强制前置流程。只读委派仍是只读。作者仅讨论、比较或要求方案时不得修改作品；直接指令或明确承接可见方案可以直接选用现有工具。

小说工具 SHALL 使用绑定作品的受管读写，并按实际操作校验协议、参数、确定的文档前提和提交结果。资料和大纲接收主 Agent 已写好的 Markdown，不为此发起隐式模型生成或裁决。长正文工具 SHALL 能围绕指定章及单元使用独立流式请求；该请求使用当前指令、当前单元和相关书内资料，不继承整个外层对话、System 或通用工具集。受管工具的可定位失败和有界结果 SHALL 回到同一 Agent；助手可定向补读、改变做法、处理其它工作或说明问题，不自动扩大目标或改用其他写入路线。选择与执行都服从当前作者指令、作品绑定和取消。

#### Scenario: Execute a complete managed write in the same loop

- **WHEN** 主 Agent 为直接要求的资料目标发出合法的写入调用
- **THEN** 工具直接执行，返回提交或具体错误；没有范围门禁、隐式生成请求或审校请求，结果可由同一 Agent 用于下一步

#### Scenario: A whole-book request and a single chapter are interpreted differently

- **WHEN** 作者要求创作十章完整故事，或另一个用例只要求写第十章
- **THEN** 同一 Agent 分别保留完整十章目标和局部目标；两者都不依赖登记和激活，局部请求不会接管旧整书

#### Scenario: Continue independent work after an operation fails

- **WHEN** 一处补丁发生版本冲突而同一 Run 仍有与之无关的资料要保存
- **THEN** 工具返回目标和冲突原因，不覆盖作者新稿；Agent 仍可保存独立项，不被专用恢复流程限制

### Requirement: A confirmed book edit proposal carries scoped intent across turns

作者只要求讨论或查看修改建议时，主 Agent SHALL 可以读稿并提供可见方案，不生成或修改作品文件。作者在同一作品、同一会话明确采用一份可定位的方案时，主 Agent SHALL 遵循该方案与本轮新增限制，不要求重述 ID、动作词、原句或再次审批。作者直接要求修改时可直接选择受管工具。未采用的模型提案、参数、其他会话或参考材料不得独立成为修改依据。需要相关资料与本次新写正文保持一致时，主 Agent 可按现稿和实际回执完成本轮要求内的调整，各写入分别核对。

#### Scenario: Review a proposal and then execute it in the same session

- **WHEN** 作者先要求查看方案，再对同一会话刚展示的明确方案说「就按这个改」
- **THEN** 首轮只读，第二轮以同一主 Agent 直接执行，不经过额外登记、语义裁决或作者确认；正式产物分别以回执核对

#### Scenario: A later restriction or ambiguity does not enlarge the proposal

- **WHEN** 作者缩小范围或禁止改稿，或者其指代在多个方案间有实质歧义
- **THEN** 遵从新限制；对未能定位的事项读回核实或说明歧义，不修改无关稿件、不因笼统同意整章覆盖

### Requirement: Recover a malformed Messages tool batch before execution once

外层主 Agent 的 Messages 响应正常结束但有工具参数不能解析为 JSON、且本轮未执行工具时，Harness SHALL 拒绝整批。若本逻辑轮有剩余派发额度且未使用应用层恢复，SHALL 从最后合法上下文在同一 Run、同一逻辑轮重取一次。该机会与主请求明确触限和符合资格的本地超时恢复共享，并计入同轮派发总额；符合条件的连接补发只能使用现有剩余额度。不得猜补参数、部分执行坏批次、回传损坏原生块或重做先前工具动作。失败尝试的临时文本不得进入后续请求或持久对话。重取成功按通常工具合同处理；再次失败或取消 SHALL 有界结束并保留实际原因和进度。断流、明确触限、鉴权失败和合法 JSON 的 Schema 错误各自沿用正常处理，不触发本重取。

#### Scenario: A completed Messages response contains invalid tool JSON

- **WHEN** 同一完整响应含可解析和不可解析的工具参数，重取返回有效调用
- **THEN** 原批次执行和提交为零；新请求属同一 Run 和逻辑轮，仅有效调用执行一次，既有成果不重放

#### Scenario: The single retry also fails or the author stops the run

- **WHEN** 已重取一次仍无有效响应，或作者在重取前或中途停止
- **THEN** 不继续重取，不执行坏批次，保留原有成果并区分失败与取消

#### Scenario: Other model or tool failures do not trigger malformed JSON recovery

- **WHEN** 请求断流、明确输出触限、鉴权失败，或合法 JSON 不符合工具 Schema
- **THEN** 使用各自的正常分类与处理，不按坏 JSON 补派；明确触限按有界恢复规则评估

### Requirement: Plan each model request within saved capability and context limits

Harness SHALL 用同一规划规则约束各请求：实发输出由当前用途、保存的模型能力、适用协议上限及剩余上下文共同约束；输入按上下文扣除本次输出和安全预留并遵循已知独立输入上限。用于装配的预算 SHALL 与最终派发一致。必要输入装不下时 SHALL 给可定位的上下文不足结果，不静默截断或发出无效请求。普通主请求、只读任务、写章和其他用途保留按实际负载选择的有界预算。适用于高输出生成的 `long-writing` 仍受现有策略上限约束，不因整书标签、指南送达或旧任务记录自动选择高输出或延长截止。

同一流式写章能力为 `draft`、`append`、`replace` 和 `insert` 按实际单元输出、支持的推理设置、上下文与协议规划额度及已适用的流时限。整书中的单章不会因其所属目标被派发为准备性长请求。Skill 需要使用时，其实际派发内容符合正常上下文预算；不得把被裁掉的指引或原文记为已送达。现有取消和实际派发上限保持有效。

#### Scenario: Successful skill delivery is not a budget or write switch

- **WHEN** 主 Agent 加载 `generate-novel` 并请求保存一张短卡，随后调用流式写章
- **THEN** 普通往返使用与实际负载匹配的额度，写章按实际生成单元规划；不因指南令普通请求继承大输出或长时限，也不影响写入前提

#### Scenario: Plan a chapter request within its actual provider limits

- **WHEN** 目标正文单元和输入使用小上下文或有限输出的配置
- **THEN** 所用输入装配和实际派发受同一预算约束，可按既有写章能力缩小单元；仍装不下的必要输入明确报错，不发超额请求

### Requirement: Recover an explicit main-agent output limit through bounded steps

绑定作品的主请求收到明确供应商 `output_limit`，或已进入成功流后触及适用的明确本地总时限时，若该逻辑轮尚未执行工具、Run 未取消、存在可装入的有效上下文且仍有派发额度，Harness SHALL 支持在同一逻辑轮从最后有效状态实际续接一次。两类恢复和 Messages 坏参数重取共享一次应用层续接机会；连接补发使用同轮既有剩余额度。窗口更换不重新赋予机会。已核对无待办时不得多派发。

不完整终止的整批工具 SHALL 不执行，即使暂态调用看似完整。失败输出及原生参数不得放入后续模型历史、正式正文或持久对话。续接使用新请求身份，保留本轮作者指令、必要资料、原生协议配对与已发生的提交，视预算压缩旧的已结算往返。新响应完整结束后 SHALL 适用通常的工具声明、参数和实际执行条件，不因恢复额外限制为某个阶段、指定动作、单调用或输出额度的固定参数比例。Agent 选择处理较小单元或其他可推进工作，不改变原交付目标。再次失败、无额度、上下文不可用或取消时 SHALL 有界结束，保留稿件和真实分类，不执行或重放失败请求的工具。

对包含大量可重新获取的网页结果的请求，续接 SHALL 优先减少历史网页原文、保留可核对的来源指针与最近相关摘录，给出按小步继续的提示。已知支持非思考模式的官方 DeepSeek Messages 适配 SHALL 对该续接实际派发非思考模式，同一 Run 后续携带该非思考工具应答的主请求保持协议兼容，不改变正常首发、独立章节请求或其它适配的模式，不提高输出额度或增加续接机会。

#### Scenario: A full write follows a length stop after several web reads

- **WHEN** 主 Agent 已读多个网页，下一轮明确触限，随后续接返回完整的普通写入调用
- **THEN** 续接保留作者指令、可引用来源及完整的工具配对，减少旧页面正文；可使用适配器支持的较短推理模式而不加预算。截断的旧调用不执行，合法新调用照常执行

#### Scenario: A complete normal tool call follows a length stop

- **WHEN** 主 Agent 收到明确长度停止，随后在本轮正常续接中返回符合常规合同的写入调用，其参数超过旧控制预算的八分之一
- **THEN** 原截断批次零执行；新调用适用普通参数和写入条件，不因额外恢复规则拒绝，并可通过真实提交验证

#### Scenario: Distinguish local timeout from recovery failure and cancellation

- **WHEN** 正常流到达本地总时限，后续一次实际续接又失败；或停止发生在续接前或中
- **THEN** 终态和诊断分别保留原超时与续接的真实结果，不转换成登记失败，不额外补派，不丢弃先前提交

#### Scenario: An executed tool failure remains a normal tool result

- **WHEN** 完整合法的主请求所调用的工具已有执行结果，而工具因冲突或子请求超时未写入
- **THEN** 结果归到实际调用并交还同一 Agent，不把它当作主请求未执行工具而重新播放批次

### Requirement: A current author instruction can carry a bounded task through same-session references

当本轮作者明确要求执行或继续，同一主 Agent SHALL 能根据同一作品同一会话的可见方案、待办和已有成果理解它指向的工作。相关历史与笔记是上下文，不是执行指令；本轮作者的否定、只读要求和范围限制优先。缺少机器登记、引用文本参数或历史计数不能单独阻止同一会话的明确请求。指向不明且会实质改变作品时，Agent SHALL 定向核实或说明所需澄清，不默认扩大范围。

新 Run SHALL 对照当前 Markdown、成功回执和有用的断点，跳过仍有效项，重新读取发生变化的目标。不得重放历史写入或凭历史记录修改作者新稿。已保存整书记录不劫持只读、局部或另一个新任务；明确继续原任务时不要求作者重述原目标或使用固定词。

#### Scenario: Continue a precise pending edit without restating earlier details

- **WHEN** 上轮说明了仍待修改的主体和正文，作者在同一会话明确要求继续处理
- **THEN** 主 Agent 根据本轮限制、可见待办和现稿执行合法操作，已满足的项不重做；无额外登记或核验模型请求

#### Scenario: History and proposals do not create independent authority

- **WHEN** 有旧整书记录、未采用的方案或引用它们的参考文件，但作者只想讨论或另行修改某一章
- **THEN** 不开始或继续旧任务，按新指令处理，不把旧授权当作当前工具条件

### Requirement: Task completion is independent of the run lifecycle

对可确定的任务目标，Harness SHALL 依据当前稿件和可核对的实际提交区分完成、已满足无需写入、部分完成和未完成。计划、工具尝试、预览、私有片段或 Run 正常结束 MUST NOT 单独成为交付证据。复合任务中的独立问题分别核对，即使它们使用同一工具、同一章或属于同一批；目录及大纲的保存不算该章正文。已知失败或未写入的必要目标继续列为待办；已满足且当前仍有效的项不重做。部分成功为 `partial`，尚未满足的明确交付不显示为已完成。混合整书与局部目标分别结清，不将一方交付当作另一方完成。

失败、取消、中断和任务结果 SHALL 分别可辨识。恢复需要对照现稿与提交修订；仅当前作者指向旧待办才继续。结果和已知阻碍 SHALL 在现有运行状态、工具活动和诊断编号中呈现，不增加任务卡、进度条或固定章数比例。旧会话和旧进度仍可读，不迁移为新进度面板或重写历史。

#### Scenario: A normally finished run can leave work incomplete

- **WHEN** 预期正文未保存而本轮只有目录写入，或一处搬移的删除已保存但补入失败
- **THEN** 分别报告目标缺口和实际产物，不能用目录或一个子目标的提交当作完整交付

#### Scenario: A managed batch saves only the valid independent items

- **WHEN** 一项独立资料已保存，另一项发生实际冲突；后续回读发现作者已自行补好后一项
- **THEN** 首次结果为部分完成并指出待办；现在的有效证据可令该项无需再次写入，不产生虚假提交

#### Scenario: Reopen or stop a partially completed run without a progress display

- **WHEN** Run 取消或应用中断时已有回执，随后作者重新打开会话
- **THEN** 保留相应运行状态、已保存稿和可读的历史；显示已知阻碍而不渲染进度面板或生成章数比例

#### Scenario: Whole-book completion does not hide a blocked local item

- **WHEN** 同一 Run 的完整整书目标已满足，但作者在本轮另点名的一项局部资料仍有冲突
- **THEN** 整书目标已结清，任务报告仍有独立待办；不自动重启整书，也不因 Run 正常结束隐藏待办

### Requirement: Proactively reduce settled history in regular whole-book requests

长篇运行中的常规主 Agent 请求 SHALL 在宽窗口内仍主动缩减已经结算的大型或重复往返，不依赖整书范围登记或指南送达才减少输入。处理已结算的旧工具往返时保留完整协议配对、必要近期结果和可回读引用。网页读取与搜索结果计入现有读工具预算；裁减后 SHALL 区分网页原文、摘录和仅来源引用。当前作者要求、完整目标及其出处、所用指引、必要稿件、最新未派发结果和实际回执仍按需要可用。投影不重写持久历史或回执，不引入单独摘要请求，不把投影省略部分冒充实际派发。必要输入仍装不下时报真实预算原因。

#### Scenario: Reduce settled work without losing context for the next artifact

- **WHEN** 主 Agent 在宽窗口的长 Run 中已经完成多批读稿与工具往返，准备处理下一份产物
- **THEN** 出站上下文不重复携带已结算的大结果，保留可回读定位和完整原生配对；当前指令、需要的正文与回执仍可定位，工作不重新开始

## REMOVED Requirements

### Requirement: Allow a ten-minute total deadline for regular whole-book agent requests

**Reason**: 特殊整书资格和固定十分钟不再是请求用途，且不能解决首笔提交前的准备开销。

**Migration**: 按一般预算和已有协议时限规划实际主请求与长正文流；可单独核对实际派发的限制。不迁移历史时限或日志。

### Requirement: Continue a locally timed-out whole-book agent round once from verified work

**Reason**: 取消依赖整书登记、已送达指引和可核验下一步的专用分支，保留技术恢复。

**Migration**: 按 `Recover an explicit main-agent output limit through bounded steps` 的通用受限超时续接恢复；已提交产物及会话不重放。

### Requirement: Focus a pre-scope continuation on the pending control action

**Reason**: `pre_scope` 和范围登记控制请求不再存在。

**Migration**: 续接使用最后有效的普通上下文和真实回执，已结算结果按一般预算投影；下一动作由同一 Agent 选择。
