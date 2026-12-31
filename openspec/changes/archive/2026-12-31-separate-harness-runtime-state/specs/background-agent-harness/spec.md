## ADDED Requirements

### Requirement: Interpret confirmed Session records consistently across live updates and restart

后台 SHALL 对正常追加确认与读取原有 JSONL 使用一致的记录归属、消息位置及有效性规则。重开不重写历史，保留有效记录和已确认的执行资料；旧的未结束 Run 仅在恢复后按中断处理，不自动派发。流式内容、预览和暂存方案 MUST NOT 冒充已确认消息或提交。归属未确定时不得推断待审或占用已失去归属。

同一 Session 的有效记录 SHALL 保持同一作品或普通目录归属。可解析但归属相互冲突的历史 MUST NOT 按最后一行重新绑定；无效消息或运行资料 MUST NOT 占用有效消息位置、覆盖有效运行或阻断其他会话的恢复。

小说会话的 `bookId` SHALL 与工作区采用相同的有效作品 ID 规则。显式提供但不合法的值 MUST NOT 建立或改变归属，也不得视为未提供作品 ID 的普通目录会话。只有省略 `bookId` 且 `cwd` 是合法的绝对目录路径时，记录才可建立普通目录归属。恢复旧历史 MUST NOT 将相对路径补成绝对路径，也不得因合法目录暂时不可访问就否定原绑定。非空历史中没有可确认的有效绑定时，归属保持未知，直至可靠重试。

Windows 普通目录的归属判定 SHALL 同时核对绝对根和根之后的全部路径组件，包括 UNC 共享名之后的部分。目录名中含非法字符或嵌入另一盘符时，MUST NOT 仅凭有效根或归一化后的路径建立绑定。合法根自身的语法字符不得按非法目录名处理。正常保存和恢复使用相同的身份判据；显式提供 `bookId` 的记录仍按作品 ID 规则处理，不降为普通目录绑定。

#### Scenario: Restart after receipt eviction and an incomplete last record

- **WHEN** 同会话写入带附件引用的作者消息、工作笔记、压缩检查点、旧目标、编辑方案及其提交，逐章润色凭据随后被超过 32 份新工具回执挤出近期窗口，重开前存在不完整尾行
- **THEN** 按最后有效记录恢复会话、作者消息位置、附件引用、检查点、有效方案与提交、旧目标和笔记；最近回执有界，逐章润色凭据仍可用，旧目标不会自动执行
- **AND** 只打开历史不发起模型请求、不读取附件正文、不补写历史；不得把不属于当前记录所指运行的回执或不匹配的方案提交计入该状态

#### Scenario: Publish a proposal only with the confirmed terminal record

- **WHEN** 结束 Run 时暂停包含成功终态、正式方案和可见消息的追加，分别使其成功与失败
- **THEN** 暂停时增量视图与完整快照均看不到未确认的成功或正式方案；成功后仅有一条对应消息和一次终态发布，失败时不显示成功、不增加方案消息

#### Scenario: Retry an unreadable Session without publishing a partial history

- **WHEN** 非空历史暂无可用的会话记录或读取暂时失败，另有一次分批恢复在完成前取消
- **THEN** 不按孤儿清除相关审阅或释放待审占用，不发布半份会话；重试取得可靠归属后使用正确范围的新快照，后续增量不遗漏或重复消息

#### Scenario: Keep conflicting Session ownership unknown until a reliable retry

- **WHEN** A 书的会话已有作者消息和待审改动，同一历史中又出现 Session ID 相同、结构合法但绑定 B 书的记录；重启并执行审阅恢复与清理
- **THEN** 归属不明期间不向任一范围发布混合历史，不把 A 的消息、执行资料或附件引用交给 B，不据此清除 A 的待审、释放占用或删除历史。其他会话照常恢复，可靠重试后仅向正确范围发布一次完整视图
- **AND** 同一 `bookId` 的合法目录迁移、标题和缺失标记更新不构成归属冲突；普通目录的等价路径仍属同一目录，换成另一目录或与小说会话混杂时不能借用原历史

#### Scenario: Protect pending reviews when the only recorded book ID is invalid

- **WHEN** A 书的一项待审改动仍占用文档，重启时其非空历史只剩 Session ID 匹配、其余字段有效但 `bookId` 为空串、纯空白或非法非空字符串的记录；分别执行历史恢复、审阅清理和占用恢复
- **THEN** 各试次均不发布该会话，不改写或删除历史，不按孤儿移除这项待审；待审数保持 1，其他会话仍不能抢占。另一份完好历史正常恢复，可靠重试取得原绑定后仅向 A 发布一次完整快照
- **AND** 仅部分行作品 ID 非法时，这些行不参与折叠；同一可靠归属的有效记录仍可用。对照未提供 `bookId` 的合法普通目录、合法迁库及不同有效绑定互相冲突的历史，各自沿用原规则

#### Scenario: Keep an unusable directory binding out of orphan cleanup

- **WHEN** A 书的一个待审项仍占用文档，非空历史中只剩 ID 匹配但无 `bookId` 的记录，分别令 `cwd` 缺失、为空串、纯空白或相对路径。启动并执行会话恢复、审阅清理和占用恢复，再次打开审阅存储
- **THEN** 均不作为普通目录会话发布，不据此删除历史或待审；两次打开的待审数均为 1，其他会话仍不能抢占。完整历史可用并可靠重试后只恢复至原作品，其他完好会话不受阻
- **AND** 同一可靠历史夹有上述坏行时保留有效归属和消息。对照合法但暂不可用的普通绝对目录仍保留原路径，合法小说迁库仍按作品 ID 解析；两种有效身份互相冲突时不取其中一方

#### Scenario: Preserve pending reviews when a valid Windows root hides an invalid directory component

- **WHEN** Windows 上 A 书的一个待审项仍占用文档，非空历史只含会话 ID 相符、无 `bookId` 的记录，`cwd` 分别为 `C:/work/bo?k`、`//server/share/bo*k`、`C:/work/D:/book` 或 `C:/bad?/../book`。按启动顺序恢复会话、清理审阅、恢复占用后再打开审阅存储
- **THEN** 各组均不发布该会话，保留原历史字节；清理前、恢复后和再次打开的待审数均为 1，其他会话不得抢占该文档。不得据此硬删除历史。其他有效会话正常恢复，可靠重试读到原书有效记录后只向 A 发布一次完整视图
- **AND** 若相同坏行夹在有效记录之间，不得改变归属、消息位置或执行资料。正常创建或追加也不得写入这种无效绑定。合法盘符、UNC 和已支持的扩展绝对目录即使离线也可恢复；同一合法 `bookId` 的迁库、不同有效绑定的冲突和确实无主的清理沿用原规则

#### Scenario: Recover valid records around structurally invalid JSON values

- **WHEN** 会话已记录有效的 `running`，夹有缺少文本的用户消息、未知消息角色或空 Run 对象，另有有效消息和另一份完好的会话历史
- **THEN** 恢复不抛出阻断初始化的错误，无效消息不改变首条作者消息、位置及其引用，空对象不抹掉有效 Run；未结束的 Run 仍恢复为 `interrupted`，另一会话正常可用
- **AND** 无效记录不得留下半条关联状态，原历史字节保持不变，保留旧版有效记录和断尾容错

### Requirement: Settle in-flight effects only for their owning Run

后台 SHALL 将在途操作和终态发布绑定到接受它们的 Session 与 Run，区分停止新工作和完成已发生操作的必要收尾。收尾期间仍保持同会话互斥；父 Run 关闭时取消并等待未结束的只读子任务、释放临时报告和来源。迟到的结果 MUST NOT 恢复旧预览、污染下一 Run、追加到其他会话或重建已删除状态。保留同书不同会话并发、普通目录互斥及现有文档占用边界。

一次终态记录交给持久化层追加前，已收到的用户停止或应用退出 SHALL 按原有规则参与终态决定。交付追加后到达的停止或退出 MUST NOT 改写在途记录或另发终态。此边界不提前确认成功，不免除追加失败处理，也不改变命令终止不明的优先级。

#### Scenario: Stop on either side of the replacement

- **WHEN** 分别在替换前可取消点和替换成功后、回执尚未确认时请求停止，同书另一个会话仍在运行
- **THEN** 前者没有该项新提交；后者保留已替换修订，原调用仍可完成必要回执和审阅收尾。两者均清除对应预览，不开始后续窗口，不停止另一会话
- **AND** 收尾中不接受同会话第二个 Run，收尾成功后用户停止为 `cancelled`，应用退出导致未完成为 `interrupted`；命令的终止不明仍按原错误处理

#### Scenario: Stop before, during and after the terminal append

- **WHEN** 正常收尾时，分别在终态记录交付追加前、已交付但暂停确认期间、确认后请求用户停止或应用退出；另测暂停后追加失败
- **THEN** 交付前分别为 `cancelled` 或 `interrupted`；交付后若追加成功则只发布一次已确定的终态，历史与投影一致。暂停期间不发布成功、消息或正式方案，仍保持同会话互斥
- **AND** 追加失败按原保存失败路径收尾，不发布成功或补写第二条终态；真实硬退出时只依据已确认的历史恢复

#### Scenario: Deliver late callbacks after close or deletion

- **WHEN** 父 Run 结束后新 Run 已开始，或会话已硬删除，此时旧文本、预览、工作笔记、进度、工具回执或子任务回调迟到
- **THEN** 旧 Run 不再发布终态或改变历史和执行资料；新 Run 不可读取旧委派报告，已删除会话、临时报告和待审信息不复活

### Requirement: Preserve execution choices across logical rounds and transport attempts

Harness SHALL 保留原有模型可见能力、发现时机、提示与预算、主工具顺序、子任务并发和不同通道的窗口规则。请求装配、传输尝试、逻辑轮、工具执行与提交 SHALL 分别计数。工程观测和对照脚本 MUST NOT 改变 Agent 的可选路径或变成 Writer MCP 写入条件。

#### Scenario: Choose either direct revision or investigation first

- **WHEN** 同一作者指令和有效修订下，Agent 分别直接调用已可见的定点修改工具，或先检索、重读、扩大范围后再改
- **THEN** 各自的工具可见性、已派发原文范围、请求配对、实际提交和回执符合各自原合同；短路径不增加规划或事先取证步骤，长路径不因重复取材被阻断

#### Scenario: Keep a retry in its original logical round

- **WHEN** 合法工具执行后下一请求发生符合原条件的连接补发，或同轮发生原有参数或输出恢复
- **THEN** 每次实际派发仍可区分，未执行的候选不生成回执，原工具不重做，不重复确认一次性交接效果；到达原窗口边界时仍按逻辑轮和各通道既有进展规则判断

## MODIFIED Requirements

### Requirement: Bounded durable tool execution receipts

实际执行的主工具及其既有写作子请求工具 SHALL 写入有限的回执，包含调用身份、结果和可确认的提交证据。回执 MUST NOT 把未执行调用变成成功操作，也不得存模型原生思考、供应商密钥、附件内容和原始工具输出。主 Agent 的委派与等待调用只记调用结果，不是子任务完成或业务提交的证据；委派任务内部的查询和报告往返 MUST NOT 写入父会话历史或持久回执，不随重启重建。

主工具回执 SHALL 只统计本次实际调用所属的工作区提交，保留原调用配对和逻辑轮。`commitCount` 计入全部实际提交，`commits` 按提交顺序保留前 24 项；最近 32 份回执的会话窗口不限制逐章润色凭据。回执明细被截断、返回给模型的内容被省略或工具在替换后抛错，MUST NOT 使被替换或删除的旧修订继续作为本次运行中有效的原文或检索覆盖。工具正常返回、稿件实际提交、交付目标满足和回执持久化是不同结果。

主工具执行后若回执追加失败，Harness SHALL 沿用原有不确定错误与停止处理，保留已经提交的文件及仍需核对的进度。MUST NOT 重试原操作、继续执行同轮余下工具、将未确认的追加当作成功或根据诊断补写回执。

#### Scenario: Inspect successes and failures after restarting

- **WHEN** 工具写入成功、部分成功或执行失败后打开同一 Session
- **THEN** 历史文件中的确认状态、实际落盘的文档身份及版本能区分已写和未写操作，且没有自动重放

#### Scenario: A successful start receipt does not prove completion or persistence

- **WHEN** 主 Agent 启动一个稍后失败的子任务并等待，之后重开 Session
- **THEN** 只保留主调用的有限回执且没有业务提交；子任务说明、报告和往返未存入父会话，打开历史不重建或执行任务

#### Scenario: Invalidate a revision beyond the retained receipt detail

- **WHEN** 一次实际调用提交 25 个不同目标，第 25 项在本 Run 已有原文和检索覆盖，调用完成后工具结果又因超限被省略
- **THEN** 该调用只有一份回执，提交数为 25，明细为前 24 项；第 25 项旧修订对应的原文与覆盖也已失效，未受影响的来源不因此丢失

#### Scenario: Keep a partial receipt after an exception

- **WHEN** 主工具保存第一项及其关联变更后抛错，另一未提交项仅出现在计划里
- **THEN** 回执按原合同标明部分成功，只计入实际提交的第一项与关联变更，不把计划、失败项或后续读回的外部修订计入

#### Scenario: Receipt persistence fails after a real replacement

- **WHEN** 两个顺序工具都在本轮合法回复中，第一项的文件已替换，随后注入该主工具回执的追加失败，未请求停止
- **THEN** 保留第一次替换，报告可定位的回执不确定错误并结束本轮运行；第二项未执行，没有自动重做或伪造成功回执。重开本身不派发，后续明确的新修改仍可按现稿处理

### Requirement: Task completion is independent of the run lifecycle

对可确定的任务目标，Harness SHALL 依据当前稿件和可核对的实际提交区分完成、已满足无需写入、部分完成和未完成。计划、工具尝试、预览、私有片段或 Run 正常结束 MUST NOT 单独成为交付证据。复合任务中的独立问题分别核对，即使它们使用同一工具、同一章或属于同一批；目录及大纲的保存不算该章正文。已知失败或未写入的必要目标继续列为待办；已满足且当前仍有效的项不重做。部分成功为 `partial`，尚未满足的明确交付不显示为已完成。混合整书与局部目标分别结清，不将一方交付当作另一方完成。

失败、取消、中断和任务结果 SHALL 分别可辨识。恢复需要对照现稿与提交修订；仅当前作者指向旧待办才继续。结果和已知阻碍 SHALL 在现有运行状态、工具活动和诊断编号中呈现，不增加任务卡、进度条或固定章数比例。旧会话和旧进度仍可读，不迁移为新进度面板或重写历史。

同一 Run 内普通写作与各维护任务 SHALL 按可核实的独立目标合并结果，不依赖它们报告结果的先后。必要目标仍有缺口且已有独立交付为 `partial`，没有已核实交付为 `incomplete`；可确定的目标都已满足时区分有对应提交的 `fulfilled` 与无需写入的 `no_write_needed`。后续有效结果只能结清能确认属于同一目标的缺口。没有可判定的交付目标时 MUST NOT 凭正常回复、历史笔记或任意写入新增完成结论。

交付结算 SHALL 依据可核实的子目标和当前有效的结果，不依赖参数属性顺序、同一工具重试或原调用的变更编号。对能按目标字段、追加内容或明确清除的关联核对的修改，后续等效操作或充分的现稿回读可以结清对应缺口；无关、过期或不足以证明目标满足的证据不得冲销。仅有章数、缺少交付类型的可选工作笔记 MUST NOT 自行建立目录或正文交付结论。

本轮仍适用的明确目标 SHALL 在结算前保持可核对，即使已成功提交或曾被确认满足。当前有效的证据明确推翻某项成果时，SHALL 只将该项恢复为未满足，保留真实提交与其他独立成果；再次核实满足后仍可结清。没有观察到某个字段不等于已确认其缺失。不得因结算改变已经结束的 Run 或补写历史。

同一作品、文档和修订的多次有效回读 SHALL 按子目标合并可证实的效果，结果与回读顺序及重复次数无关。后到的较窄投影 MUST NOT 抹掉同版已确认的内容；不同修订的片段不得拼成一份满足证据，迟到的旧版观察不得覆盖当前结论。

对同一仍适用的目标，Harness SHALL 区分本轮是否有对应提交、最近尝试是否成功和当前效果能否确认。后续冲突 MUST NOT 改写原提交或回执。已有现稿核对确认该提交仍有效时，重复失败不得单独推翻该成果或将交付降为 `no_write_needed`。一旦充分证据已推翻旧成果，后续版本未覆盖该目标时 MUST NOT 回退到旧成功；未覆盖不同于已确认不满足，两者都不能充当已完成的证据。

任务结论 SHALL 只反馈已知结果，不决定下一步。在原有窗口、恢复与停止规则之外，MUST NOT 因结果、完成率或观察到的进展强制 Agent 登记目标、获取额外证据、等待无关委派、重试、继续或结束，也不能禁止对同一文档的新独立修改。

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

#### Scenario: Settle a maintenance job and ordinary writing in either order

- **WHEN** 同一 Run 内一项批量维护有已完成项和一项未解决的冲突，另一个明确的目录目标已完成；分别交换两个来源报告结果的顺序，Agent 正常解释阻碍
- **THEN** 两种顺序均为 `completed` 和 `partial`，维护缺口仍可定位，已完成目录不被重做，不强制继续或等待其他无关工作

#### Scenario: Close only a proven outstanding target

- **WHEN** 两个独立问题涉及同一文档，后续回读或再次操作有可靠依据证明只解决了其中一个
- **THEN** 只结清对应问题，不因文档 ID 或工具名相同抹掉另一项；之后另一项也被核实满足时，旧失败不永久阻止本轮正确结算

#### Scenario: Settle the same requested effect regardless of argument order

- **WHEN** 一项明确的目录交付已完成，主体改名成功，但修改同一主体说明时冲突。随后用当前修订补好说明；分别保持和调整参数对象的属性顺序，另测作者自行补好后 Agent 已回读到完整的目标说明
- **THEN** 补好前为 `partial`，三种试次在所有目标均有有效证据后都为 `fulfilled`，重开后的结论与当时一致。两种写入的实际提交和回执相同；作者自行修复的试次没有为此增加 Writer 提交或重试
- **AND** 仅改名、只读到被截断的说明或证据已失效时，不能据此结清说明；同文件内其他未解决的独立问题仍保留

#### Scenario: Reopen only the effect contradicted by the current manuscript

- **WHEN** 本轮明确要求准备一章目录、更新某主体名称和说明。目录已提交，两个字段冲突后均已补写成功。结算前作者将其中一个字段改回原值，Agent 已完整回读有效现稿；分别撤回名称或说明
- **THEN** 两种试次均可正常结束为 `completed`，任务为 `partial`，只有被撤回的字段未满足。保留目录、另一字段和原提交回执，不把作者的操作算成本轮写入，重开保持已确认的结论
- **AND** 对照未撤回、仅改无关字段且已核实两项目标仍成立、或本轮内再次补好被撤回字段的试次，均为 `fulfilled`。没有目录等其他有效交付且全部明确成果均被推翻时为 `incomplete`，不因曾有提交而报告部分完成

#### Scenario: Preserve same-revision evidence across narrower rereads

- **WHEN** 目录已交付，名称和说明的写入冲突后作者已自行补好两项。对同一修订分别执行完整定向回读、完整回读后再读仅含名称的元数据、先读元数据再完整回读，并重复较窄的回读
- **THEN** 每组都能核实两项目标，任务均为 `fulfilled`；只有目录产生本轮提交，不增加写入、要求重读或改写旧回执
- **AND** 仅有名称、说明只读到不完整前缀，或完整说明只在已失效的旧版中得到确认时，不能据此结清当前说明。对照已回读到新修订的反证后又收到旧版结果，旧版不改变本轮结论

#### Scenario: A narrower read of a new revision cannot revive a contradicted result

- **WHEN** 本轮已交付目录并在 R1 写好主体说明，作者在 R2 撤回说明且 Agent 已完整回读。随后作者只修改其他属性得到 R3，Agent 仅取得 R3 元数据或说明的截断前缀，未核实说明已恢复
- **THEN** 两种试次都保留目录和原提交回执，说明仍待核实，任务为 `partial`，重开不变。既不把 R2 的内容当作 R3 的现稿，也不凭 R1 成功或 R3 未覆盖该字段认定完成
- **AND** 同版窄读不抹掉 R2 反证。完整回读 R3 仍为撤回内容时保持 `partial`；完整回读确认目标已重新满足时为 `fulfilled`。另测相同观察迟到或交换交接顺序，不靠最后一次回调决定结论

#### Scenario: Keep a proven submission when a duplicate attempt conflicts

- **WHEN** 本轮有明确的目录交付目标，所需目录已存在，结算可复用现有目录核对中的文档修订。只有一处指定资料需要修改。第一次写入成功，第二次用旧基线对同一目标作相同修改发生冲突，现稿仍与第一次提交修订一致；分别用已有修订核对和完整回读确认
- **THEN** 两组均为 `fulfilled`，第一次提交仍归原调用，第二次仍报告冲突且零提交。重复尝试不产生第二个目标，不因缺少额外回读改报 `incomplete`，也不因回读本身没有写入改报 `no_write_needed`
- **AND** 无重复尝试或按当前修订返回 `unchanged` 的对照同样为 `fulfilled`。本来已满足且本轮没有对应提交才为 `no_write_needed`。若现稿明确推翻成果或失败的是另一必要目标，则按各项实际结果结算，不以旧提交抵销缺口

#### Scenario: A chapter count alone does not prove a delivery

- **WHEN** 当前工作笔记只有提要和 `chapters: 20`，没有 `delivery`，书中没有章节，本轮仅改名一份无关资料且无其他可判定交付目标
- **THEN** 允许保存笔记、修改资料并正常结束，保留实际提交，但 `taskOutcome` 未设置。不得推定已完成二十章、强制补填笔记或派发额外请求
- **AND** 如另有可判定的独立任务仍按其实际结果结算；明确要求目录或正文时分别按目录和非空正文核对

#### Scenario: Do not manufacture a goal for discussion

- **WHEN** 会话有历史工作笔记，本轮只讨论改写方向，未产生可判定的交付目标
- **THEN** Run 可以正常完成，不凭旧笔记补出交付结论，也不派发旧待办或要求登记目标
