## ADDED Requirements

### Requirement: Normalize explicit provider output limits

Harness SHALL 识别已正常收到的供应商触限终态，将 Chat Completions 的 `finish_reason: length`、Messages 结束事件对应的 `stop_reason: max_tokens` 和 Responses 的 `response.incomplete` 且 `incomplete_details.reason: max_output_tokens` 归为明确的供应商 `output_limit`。该分类 SHALL 供主 Agent 和直接写作请求在各自的恢复范围内使用。缺少终态、非长度原因的未完成响应、鉴权失败、输入超限、超时、取消和 Writer 本地篇幅保护 SHALL 保持各自的原因和处理语义。

#### Scenario: Distinguish output limits from other incomplete responses

- **WHEN** 三种协议各有一次明确的长度终态，并有断流、非长度的 Responses 未完成或已取消作为对照
- **THEN** 只有明确报告触限的请求取得供应商 `output_limit` 分类，可由对应写作流程评估恢复资格

### Requirement: Continue an active writing job across bounded execution windows

绑定作品的活跃写作任务 SHALL 在同一 Session、同一用户可见 Run 和同一工作区并发保护下跨多个有界执行窗口。每个执行窗口最多处理 200 轮。存在可核对的进展或针对同一目标的有效拆分，且下一步仍在当前作者指令和有效范围内时，Harness SHALL 保存继续所需的进度并自动接入下一窗口，无需作者再发消息。交接 SHALL 保留稳定的任务、会话和 Run 身份，从实际回执、当前稿件和可恢复进度建立有界上下文，跳过已完成且仍有效的动作。完整目标、作者限制和未满足的必要证据 SHALL 能跨窗口保留。重复无进展的请求 SHALL 有限停止。

窗口交接 SHALL 延续仍活跃的本次作者授权和当前有效范围，继续服从原有工具语义、取消、工作区占用和必要证据处理。历史消息、旧登记、摘要、模型候选和普通工具结果 MUST NOT 独立授权后续写入。用户停止 SHALL 同时停止在途工作和后续窗口，区分已提交稿件、已保留的私有写作进度和未保存预览。应用或后台退出后 SHALL 只有在作者于同一会话明确继续并核对当时的稿件和回执后才恢复。删除 Session 或作品 SHALL 清理关联的写作任务状态和私有产物，迟到的结果不能恢复已删除状态。任务结果和诊断 SHALL 使用现有运行状态与停止入口。

#### Scenario: Advance a writing job past the first execution window

- **WHEN** 长篇写作达到当前窗口边界，已有核对过的进度且还存在本次授权内可推进的工作
- **THEN** 后台同一 Session 和 Run 从已保存进度接入下一有界窗口，不要求另一条作者消息、不重放旧调用、不因更换窗口报告整项完成

#### Scenario: Reconcile the draft after stopping or restarting

- **WHEN** 作者停止或后台在窗口结束前退出，之后打开会话，并在另一例明确要求继续
- **THEN** 仅打开会话不会派发请求。明确继续时依据最新稿件、当前指令和有效进度恢复，保留人工变更并跳过仍有效的旧提交

#### Scenario: Delete a job while a window transition is pending

- **WHEN** 有在途模型请求或已准备后续窗口时删除会话或作品
- **THEN** 系统停止任务并移除关联状态和私有产物，待发窗口及迟到结果不创建新状态或提交

## MODIFIED Requirements

### Requirement: Persist model limits while saving a global model profile

保存模型配置 SHALL 为本次表单中的地址、协议和模型解析能力，校验数值后与配置原子持久化。只有匹配的官方 DeepSeek 端点 SHALL 在限定时间内在线查询。智谱供应商 ID 和 Chat 协议匹配且地址与模型构成下列组合时，配置 SHALL 使用官方文档对应的本地兜底，按 `1,000,000` 上下文、`131,072` 最大输出、`provider-fallback` 来源和 `not_supported` 查询状态解析。

- 标准 Chat 地址 `https://open.bigmodel.cn/api/paas/v4` 适用于 `glm-5.2`、`glm-5.3`、`glm-5.3-flash`、`glm-5.3-flashx` 和 `glm-5.3-flashx-legal`。
- Coding Plan Chat 地址 `https://open.bigmodel.cn/api/coding/paas/v4` 适用于 `glm-5.4` 和 `glm-5.3-flash`。

不匹配的智谱地址、协议或模型组合 SHALL 使用通用兜底，包括标准 Chat 地址上的 `glm-5.4`。自定义配置和中转端点 MUST NOT 因同名模型使用这些官方额度。查询不得将凭据转发给不匹配的站点或跨源复用旧 Key，不发送作品、生成请求或原始供应商错误。能力缺失、无效或查询失败 SHALL 保存当前配置适用的兜底并显示来源，不要求另行点击检测。凭据保护或配置写入失败仍不得报告保存成功。

读取既有匹配的智谱配置 SHALL 使用当前本地额度，包括缺少能力字段或保存了旧通用兜底的配置。读取 SHALL 无须重写已保存配置。其他既有无能力字段的配置 SHALL 可用对应本地兜底加载。不在启动、建书或运行时自动查询。活动 Run SHALL 继续用启动时解析的配置。

#### Scenario: Save provider-declared limits without a second action

- **WHEN** 已选 DeepSeek 且地址与协议匹配，用户手填模型 ID 并点「保存配置」，官方查询返回多条模型中的匹配条目及有效额度
- **THEN** 配置保存该模型的上下文窗口、最大输出及供应商来源并在设置页显示，不使用列表第一项替代、不生成正文、不额外要求测试连接

#### Scenario: Resolve documented limits locally for official Zhipu Chat profiles

- **WHEN** 读取或保存官方智谱 Chat 配置，分别检查标准 Chat 的五个匹配型号与 Coding Plan Chat 的 `glm-5.4`、`glm-5.3-flash`。对照包括标准 Chat 的 `glm-5.4`、Coding Plan Chat 的 `glm-5.3-flashx-legal`、其他地址和协议、自定义配置及中转端点
- **THEN** 匹配配置使用 `1,000,000` 上下文和 `131,072` 最大输出，记录现有 `provider-fallback` 来源和 `not_supported` 查询状态，不发起能力查询。匹配旧配置读取时直接使用当前本地值，原配置文件无需重写。对照配置使用通用兜底

#### Scenario: Save with the appropriate fallback when capability discovery fails

- **WHEN** 已知官方 DeepSeek 模型查询超时、失败或返回不合法额度，或者配置是未识别的官方模型/自定义端点
- **THEN** 前者按适用的 DeepSeek 兜底 `1,048,576` 上下文和 `393,216` 最大输出保存。后者按通用兜底 `64,000` 和 `8,192` 保存。两者均标明降级，不宣称已测通写作请求

#### Scenario: Do not query official capabilities with a gateway credential

- **WHEN** 地址是中转网关、伪似官方域名，或其他与所选协议不匹配的路径，即使模型 ID 与已适配的官方模型相同
- **THEN** Writer 不向官方查询端点发送该凭据，不因模型同名套用官方额度，也不阻止有效配置按通用兜底保存。若合规的官方查询返回重定向，Writer 不跟随也不转发凭据，视为查询失败并使用相应兜底

#### Scenario: Replace capability data when changing a profile

- **WHEN** 用户编辑配置并保存不同模型或端点，或在旧版留下的配置上首次保存
- **THEN** 新额度按更新后的配置身份解析，不能沿用不同身份的额度。保持配置 ID 与已有会话引用。同源留空 Key 使用已安全保存的 Key，切到不同来源时不得自动把旧 Key 用于新查询

### Requirement: Plan each model request within saved capability and context limits

Harness SHALL 用同一预算规则规划模型请求：输出由请求用途目标、保存的供应商最大输出、已知适用的协议或模式上限以及剩余上下文共同约束；输入按上下文窗口扣除本次输出和安全预留，并遵守已知独立输入上限。用于上下文装配的预算 MUST 与实际出站请求一致。必要输入装不下时 SHALL 走现有预算阻塞，不静默省略或发送无效额度。普通请求与显式小任务保留独立的用途预算；已有大写作预算选档在能力允许时 SHALL 使用 64 Ki tokens 的新策略目标而非 16,384 固定值。对本轮已有有效整书范围登记、且首次实际携带成功的 `generate-novel` 工具结果的主 Agent 请求，Harness SHALL 在上下文裁配前选择 `long-writing`，并确保完整指引随最终请求一起派发。本 Run 的整书范围有效且指南已实际送达的后续主 Agent 请求 SHALL 继续使用该用途，包括仍在执行的同一任务跨窗口续跑。仅查到候选、加载失败、没有本轮有效整书范围或仅有历史整书记录的请求，MUST NOT 因该 Skill 选择大预算，即使指南已按普通预算实际派发。预算选择不得提前生效 Skill 或改变写入授权、每个执行窗口的 200 轮限制与有效上下文防护。无法装入必须发送的完整 Skill 结果时 SHALL 阻止派发，不发送截断的首次整书指引。

独立章的 `draft`、`append` 和明确授权的 `replace` 正文请求及其片段 SHALL 使用 `chapter-writing` 用途。Harness SHALL 依据当前生成单元的长度目标和会计入输出的推理开销规划请求，并按已保存的模型能力、已知协议上限和必需输入所需空间夹紧。已激活整书目标内的正文和片段请求 SHALL 继续使用 `long-writing` 并服从其原有策略上限。`insert` 沿用局部增补的既有预算和篇幅边界，主 Agent、普通聊天及其他用途沿用各自的预算资格。

#### Scenario: Calculate input using the applicable output target

- **WHEN** 配置声明 `1,048,576` 上下文、`393,216` 最大输出且没有更小适用上限，分别规划普通请求和已有资格提档的写作请求
- **THEN** 普通请求按 `8,192` 输出、`1,039,184` 输入规划，大预算请求按 `65,536` 输出、`981,840` 输入规划（均扣除 `1,200` 预留）；出站字段采用同一规划值，而不是每轮使用 `393,216`

#### Scenario: Clamp requests and keep mandatory input intact

- **WHEN** 受控端点配置的适用最大输出比请求用途目标更小，或必要上下文与安全余量无法在适用窗口内装入
- **THEN** 前者在装配上下文前以较小的输出预算计算输入空间，出站使用实际限额；后者标记 `context_limit`，不发出请求或截掉必需资料，也不改变已落盘内容

#### Scenario: Use the whole-book budget when delivering the skill for the first time

- **WHEN** 本轮整书范围已核对登记，第 N 轮成功读取内置 `generate-novel`，且第 N+1 轮首次随主 Agent 请求派发其完整指引和匹配的调用结果
- **THEN** 第 N+1 轮已经按 `long-writing` 规划和裁配，不等第 N+2 轮；DeepSeek 配置能力允许时实发 `65,536`，更小的配置按既有上限。`skill.applied` 仍只在真实派发时记录；预算和送达均不代替目标激活

#### Scenario: Do not activate or claim delivery for an undelivered skill result

- **WHEN** 只检索候选、加载失败或指南因空间不足或取消未派发；另一场景是无整书范围登记而指南确实送达
- **THEN** 未派发的不记录 Skill 已送达，也不发送半截合格指南；无有效整书登记的实际送达保持普通预算。两者均不因此激活整书权限或进度

#### Scenario: Qualify later when the skill was delivered for reference

- **WHEN** 本轮先按普通预算实际送达整书指南，之后才取得有效整书登记
- **THEN** 从满足资格的后续主 Agent 请求选用 `long-writing`，不追溯修改首次派发记录，不为升档伪造送达或强制重载同一指南

#### Scenario: Plan a standalone chapter independently of whole-book history

- **WHEN** 会话有旧整书记录，本次只授权独立章节的起草、续写或替换；对照为活动整书的正文请求和现稿局部插入
- **THEN** 独立章及其片段按 `chapter-writing` 和适用能力规划，出站额度与上下文裁配一致。活动整书正文继续以 `long-writing` 规划，局部插入继续使用既有预算和局部篇幅边界

#### Scenario: Plan the boolean scope verifier independently of general readback

- **WHEN** 前置检查已通过，进入仅接受 `check_book_scope` 判定的模型请求
- **THEN** 核验采用独立预算用途及适用的供应商推理档，保留核验所需作者证据和原有时限。只有完整有效的肯定判定能够登记范围。失败或触限仍可按核验 span 核对，普通读回请求继续使用自己的设置。

### Requirement: Recover an explicit main-agent output limit through bounded steps

绑定小说的主 Agent 在任一支持协议收到明确的供应商输出触限、且本次有效范围内还有可缩小的工作时，Harness SHALL 以最后有效的上下文、实际回执和当前 `BookTaskScope` 续接。触限响应的整批工具 MUST NOT 执行，包括看似完整的调用。该尝试的暂态文字、原生块及参数不得写入持久对话或回传，不得猜补参数或伪造回执。每次续接 SHALL 使用新的请求身份，在同一 Run 内请求一个可独立核对的小动作，按原用途及模型能力装配输入与输出，沿用原有工具执行规则。Agent SHALL 从当前授权内选择动作；候选无须整书 Skill、旧确认流程或关键词门槛。

绑定小说的主 Agent 收到同样的明确触限，且因尚未登记本轮范围或已登记整书范围而指引尚未送达，无法选择已授权的下一步时，Harness SHALL 在同一 Run、同一逻辑轮从最后有效的上下文提供一次控制阶段续接。请求 SHALL 保留当前作者指令及适用的有效引用，用原模型和新请求身份，按单个控制动作实际需要拟定适用的输入和输出额度，只声明适用的现有控制工具。实发输出额度 SHALL 使用同一有效预算，首次指南送达按既有规则处理。保留的原生往返须配对，必要的前文证据和约束须保留。范围尚未登记时，Agent 可选择一个有必要的工具或 Skill 检索、Skill 加载或 `book_task_scope` 登记调用，也可在作者只讨论或指代不清时给出简短回复。整书范围已登记时，控制动作只用于补足 `generate-novel` 的发现、加载或送达。当完整加载结果已等待派发时，SHALL 复用该结果和匹配的工具往返，按首次实际送达规则选用预算并记录派发。仅加载或检索不等于送达。

控制阶段每个响应 SHALL 至多执行一个本次实际声明的控制调用。包含未声明工具、写入工具、多个调用或无效参数的批次 MUST NOT 部分执行。范围登记 SHALL 沿用当前作者指令与有效引用的既有核对，Agent 自行选择是否登记和登记内容。历史目标、私有断点和半截响应均不能授予权限。控制动作取得有效结果后 SHALL 返回正常循环，沿用现有登记、指引送达、目标激活和写入条件。控制阶段的简短答复可处理讨论或澄清，不能结清仍未满足的写作交付。

同一逻辑轮最多一次额外尝试，与 Messages 坏 JSON 恢复共享。已授权工作再次触限时，只有存在可定位且确实更小的独立动作才可进入另一逻辑轮。控制阶段在同一状态再次触限、重复检索已有结果、候选被拒或无法推进时 SHALL 有界停止。只有新的有效控制进展才可为随后不同阶段提供恢复机会。Harness SHALL 对同一工作单位实施有限的缩小和无进展边界，不能通过更换轮次或窗口重复等价请求，且不自动提额或更换模型。范围不足时不执行写入。无法定位适用的受限动作、必要输入无法装入、取消或持续无进展时，停止受阻工作并保留已提交内容、已核对进度和具体原因。普通目录、委派任务、Writer 本地篇幅保护、控制续接以外的断流、鉴权失败及输入超限沿用各自路径。直接写章或资料生成的明确触限由对应写作工具处理。

控制续接 SHALL 区分等待响应头、等待首个有效载荷、有效载荷后的停滞和绝对总时限。只有协议认可的内容或工具流推进可刷新空闲时限。任一请求都受有界总时限和原取消信号约束。已具备控制续接资格且尚未执行工具的请求遇到经分类的暂态传输中止时，可使用同轮剩余的额外尝试。恢复应缩小请求或按故障类型使用有界退避，保持范围、版本和提交约束。已用完同轮额度、鉴权失败、已知额度耗尽、作者取消或状态冲突时，SHALL 报告实际终态并保留已核对进度。

#### Scenario: Continue an eligible truncated response from the last valid tool results

- **WHEN** 有可独立核对的小动作且小说主 Agent 在任一支持协议明确触限，触限回复中有部分文字及工具候选
- **THEN** 初次回复的工具执行和提交数为零，临时文字清除；从有效历史及回执派发独立的小动作，恢复后的有效工具调用只执行一次

#### Scenario: Repeated output limits or mixed failures do not chain attempts

- **WHEN** 同一逻辑轮先坏 JSON 后触限、先触限后坏 JSON，或恢复尝试再次触限且没有可独立核对的更小动作
- **THEN** 不发第三次同轮请求，不以重复派发掩盖实际终态，原有成功提交保留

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
- **THEN** 完整结果沿用正常工具校验和执行，未完成用例按实际首段、空闲或总时限终止。无效工具参数和部分回复均未执行或持久化。这些续接已用掉本轮额外尝试，Harness 保留已核对进度并给出实际失败原因。

#### Scenario: Recover a whole-book request before the guide is delivered

- **WHEN** 本轮已有有效整书范围，主 Agent 在找到或加载 `generate-novel` 前明确触限。对照场景中，完整加载结果已存在且仍等待实际派发
- **THEN** 续接只能推进尚缺的指引步骤。完整加载结果按匹配的往返实际派发，保留首次送达的 `long-writing` 规则，避免重复加载。Agent 在实际送达后继续通过现有工具激活目标，随后才写入整书产物

#### Scenario: Keep control recovery bounded and free of manuscript writes

- **WHEN** 控制阶段的额外尝试再次明确触限、与坏 JSON 混合失败、在派发或执行前取消、重复无进展，或返回含写入工具、未声明工具或多个调用的批次。对照场景是作者要求讨论或指代不清
- **THEN** 对无效批次零执行，无第三次同轮尝试、未经授权的写入或旧参数重放。讨论或澄清可以收到简短回复，旧目标及稿件保持原状，未交付事项不计为完成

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

### Requirement: Bound rereadable tool results before model dispatch

Harness SHALL 对主 Agent 实际出站的可重读工具资料分别应用单条结果、同一回复触发的整批新结果、历史各轮保留原文的预算，即使整次模型请求仍能装入硬输入窗口也要生效。结果预算 SHALL 以实际序列化的资料体积估算，并服从原有输入预算；不改变模型输出计划、原生往返结构、旧对话原文配额或主循环执行顺序。

新的结果不能完全装入时 SHALL 使用有效分页或明示未携带的可回读引用；旧的可重读资料 SHALL 能去重或退为可定位引用，不能把引用或预览当原文。保留的工具往返 SHALL 保持调用与结果成对、原调用身份与顺序以及协议要求的原生块；需要丢弃旧往返时 SHALL 按完整往返处理。Harness SHALL 优先保留当前作者输入、有效目标及范围、可续办待办、必要 Skill 和能核对已完成工作的提交回执；不能靠把必要控制状态截成不完整片段来装入请求。必要状态仍装不下时沿用原有上下文不足行为，不伪造已送达或重做旧写入。投影 MUST NOT 改写作品、会话原记录或持久回执。

已保存的 Markdown SHALL 复用文档、修订和范围引用。只有无法从版本化来源重读、已完整产生并且确为授权内写作续跑所需的大工具产物，才可由 Harness 保存为书与会话范围内的私有产物，并在模型上下文中使用有界预览及可分页引用。每次回读 SHALL 服从既有输入预算；引用 SHALL 能区分已保留、未携带和已不可用的内容。私有引用不授予写权限、不替代当前证据或正式提交回执，普通读取及其他原始工具结果不因此新增留存。

#### Scenario: Cap a large read batch well below the provider context limit

- **WHEN** 大窗口主 Agent 在一个回复中请求多个长资料页，每条本可单独装入模型窗口，后续还要继续取材
- **THEN** 实际出站的单条与同批可重读部分都在其配额之内；工具结果仍与原调用匹配并保持顺序，未携带的内容可定位回读而不是伪造完整数据，模型实发输出上限不因为投影改变

#### Scenario: Retain useful state without accumulating old rereadable text

- **WHEN** 多轮取得大段原文并产生可核对的写入回执，同版同范围被重复读取，后续请求仍远小于模型硬输入窗口
- **THEN** 历史保留的可重读原文合计受历史配额约束；旧正文可退为含文档、修订、范围的引用，近期原生往返和继续工作所需的任务状态仍有效；原稿、会话记录与真实回执未被投影改写，已完成的写入不重放

#### Scenario: Preserve first whole-book skill dispatch under read pressure

- **WHEN** 合格的首次整书 Skill 结果和若干大读取结果同轮装配，或因必要资料无法装入而没有派发
- **THEN** 能装入时必要指南完整携带、原生往返匹配，仍按已有首个整书 Skill 的预算规划；未派发时不生成已应用 Skill、已送达结果或实际派发预算的证据

#### Scenario: Read back a private generated result in pages

- **WHEN** 写作任务后续需要一项已经完整取得的、无法用版本化来源重读的大工具结果，且继续任务不需要在每次请求携带全文
- **THEN** 其余请求只携带有界预览或引用，当前会话可按预算取得所需页。对照的版本化原文继续从作品回读，另一本书或会话得不到私有产物，未保存或已不可用的引用不被视为已取得原文

## RENAMED Requirements

- FROM: `### Requirement: Recover an explicit main-agent output limit by narrowing once`
- TO: `### Requirement: Recover an explicit main-agent output limit through bounded steps`
