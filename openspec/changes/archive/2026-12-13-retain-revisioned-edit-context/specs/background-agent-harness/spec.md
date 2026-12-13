## MODIFIED Requirements

### Requirement: A current author instruction can carry a bounded task through same-session references

当本轮作者明确要求执行或继续，同一主 Agent SHALL 能根据同一作品同一会话的可见方案、待办和已有成果理解它指向的工作。相关历史与笔记是上下文，不是执行指令；本轮作者的否定、只读要求和范围限制优先。缺少机器登记、引用文本参数或历史计数不能单独阻止同一会话的明确请求。指向不明且会实质改变作品时，Agent SHALL 定向核实或说明所需澄清，不默认扩大范围。

新 Run SHALL 对照当前 Markdown、成功回执和有用的断点，跳过仍有效项，重新读取发生变化的目标。不得重放历史写入或凭历史记录修改作者新稿。已保存整书记录不劫持只读、局部或另一个新任务；明确继续原任务时不要求作者重述原目标或使用固定词。

当前 Run 的首个主 Agent 请求 SHALL 在现有会话历史配额内优先保留紧邻的作者方向、上一轮最后一条可放入的可见回复和近期真实提交回执。较早的长消息、已有压缩检查点或会话摘要失败后的摘录回退不能单独挤掉能放入的近期承接信息。保留内容区分原消息角色、明确摘录和实际回执，当前作者要求优先。此承接 MUST NOT 要求新增模型摘要、语义核验、登记或审批请求。

#### Scenario: Continue a precise pending edit without restating earlier details

- **WHEN** 上轮说明了仍待修改的主体和正文，作者在同一会话明确要求继续处理
- **THEN** 主 Agent 根据本轮限制、可见待办和现稿执行合法操作，已满足的项不重做；无额外登记或核验模型请求

#### Scenario: History and proposals do not create independent authority

- **WHEN** 有旧整书记录、未采用的方案或引用它们的参考文件，但作者只想讨论或另行修改某一章
- **THEN** 不开始或继续旧任务，按新指令处理，不把旧授权当作当前工具条件

#### Scenario: Carry the last short reply past an oversized previous exchange

- **WHEN** 同一会话上一组含超长助手消息、数段工具活动、一条可放入的最终短答复和真实提交回执，新 Run 的历史摘要超时回退，或旧检查点已经越过该组
- **THEN** 实际首个主 Agent 请求在原有配额内仍携带紧邻的作者方向、短答复和关联的近期提交事实，回复里形似回执的文字继续作为助手文本处理，未新增摘要或核验请求

### Requirement: Bound rereadable tool results before model dispatch

Harness SHALL 对主 Agent 实际出站的可重读工具资料分别应用单条结果、同一回复触发的整批新结果、历史各轮保留原文的预算，即使整次模型请求仍能装入硬输入窗口也要生效。结果预算 SHALL 以实际序列化的资料体积估算，并服从原有输入预算；不改变模型输出计划、原生往返结构、旧对话原文配额或主循环执行顺序。

新的结果不能完全装入时 SHALL 使用有效分页或明示未携带的可回读引用；旧的可重读资料 SHALL 能去重或退为可定位引用，不能把引用或预览当原文。保留的工具往返 SHALL 保持调用与结果成对、原调用身份与顺序以及协议要求的原生块；需要丢弃旧往返时 SHALL 按完整往返处理。Harness SHALL 优先保留当前作者输入、有效目标及范围、可续办待办、必要 Skill 和能核对已完成工作的提交回执；不能靠把必要控制状态截成不完整片段来装入请求。必要状态仍装不下时沿用原有上下文不足行为，不伪造已送达或重做旧写入。投影 MUST NOT 改写作品、会话原记录或持久回执。

已保存的 Markdown SHALL 复用文档、修订和范围引用。只有无法从版本化来源重读、已完整产生并且确为授权内写作续跑所需的大工具产物，才可由 Harness 保存为书与会话范围内的私有产物，并在模型上下文中使用有界预览及可分页引用。每次回读 SHALL 服从既有输入预算；引用 SHALL 能区分已保留、未携带和已不可用的内容。私有引用不授予写权限、不替代当前证据或正式提交回执，普通读取及其他原始工具结果不因此新增持久留存。

在同一小说 Run，Harness SHALL 能在旧工具往返被缩减后，向主 Agent 复用少量已实际派发的短原文及其文档、修订和精确范围。复用 SHALL 按原文的实际覆盖合并同文档同修订的重叠范围，排除仅有搜索预览、定位引用及未派发内容。短原文与仍通过原生往返携带的历史共用原有历史读取和整体输入预算，已在同一请求中携带的相同覆盖不重复附送。该资料只在 Run 内暂存，作为现稿资料提供。观察到文档修订变化或确定删除时，旧版本 SHALL 退出当前资料，保留中的旧原生往返不能重新引入其当前身份。此行为 MUST NOT 新增工具、运行时写入条件、修订检查请求或额外模型调用。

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

#### Scenario: Reuse dispatched excerpts after their tool cycles are compacted

- **WHEN** 局部修订的主 Agent 已收到同文档同修订的重叠与不相连正文范围，其间还有被截短的结果和搜索预览，之后经过足够多次往返使旧原生工具往返移出上下文
- **THEN** 在现有预算内，后续请求仍可携带已派发的短原文与准确定位，重叠覆盖只复用一次，不相连范围的缺口维持可辨，未派发的后缀和搜索预览不作为原文。现有最新结果及原生配对维持有效

#### Scenario: Replace a retained excerpt when a revised document is observed

- **WHEN** 同一 Run 中已有多个文档的原文被保留，然后现有工具结果或提交回执显示其中一份文档出现新修订或被删除
- **THEN** 受影响文档的旧片段退出当前资料，其他文档短原文仍可复用，重派发旧工具结果不恢复其当前身份；原有工具调用与写入行为继续适用。新 Run 或另一会话从其自己的读取开始

### Requirement: Proactively reduce settled history in regular whole-book requests

长篇运行中的常规主 Agent 请求 SHALL 在宽窗口内仍主动缩减已经结算的大型或重复往返，不依赖整书范围登记或指南送达才减少输入。处理已结算的旧工具往返时保留完整协议配对、必要近期结果和可回读引用。网页读取与搜索结果计入现有读工具预算；裁减后 SHALL 区分网页原文、摘录和仅来源引用。当前作者要求、完整目标及其出处、所用指引、必要稿件、最新未派发结果和实际回执仍按需要可用。投影不重写持久历史或回执，不引入单独摘要请求，不把投影省略部分冒充实际派发。必要输入仍装不下时报真实预算原因。

跨阶段复用近期已派发的小说片段 SHALL 服从现有历史读取配额及当前阶段的必要输入。新阶段需要的大纲、主体、伏笔、目录、正文或适用指南应按现有流程取得。较早片段可按需退为可回读定位。此复用遵循作者指定的交付范围和现有写作入口，包括分阶段准备并继续写章，以及从空白作品直接推进整书生成。

#### Scenario: Reduce settled work without losing context for the next artifact

- **WHEN** 主 Agent 在宽窗口的长 Run 中已经完成多批读稿与工具往返，准备处理下一份产物
- **THEN** 出站上下文不重复携带已结算的大结果，保留可回读定位和完整原生配对；当前指令、需要的正文与回执仍可定位，工作不重新开始

#### Scenario: Preserve current-stage context while progressing through a book

- **WHEN** 作者分阶段要求大纲、主体、伏笔和目录，随后继续生成正文，或在空白书里直接要求整书生成，期间有已派发旧原文和当前阶段的新读取
- **THEN** 当前作者要求、适用 Skill、新结果、所需原文和真实回执依旧可用，较早片段按现有预算让位；已提交资料、目录和正文沿用稳定 ID 和现有写入路径，准备阶段按作者范围完成，直接整书生成仍可交付实际正文

## ADDED Requirements

### Requirement: Search multiple literals across chapters and return exact excerpts

绑定小说的主 Agent SHALL 能用现有 `book_search_text` 一次在可选的连续章号范围内检索多个字面词。范围用当前目录章号，含两端，采用稳定章节 ID 表示实际来源。词项按任一命中匹配。现有单词查询、类型与单文档筛选及续页继续受支持。范围、词项和调用时机由模型选择，搜索服从当前作品绑定。

扩展的搜索结果 SHALL 按文档和修订归并重叠命中，保留命中定位，并在现有读取配额内直接提供有界的逐字原文。精确原文 SHALL 独立标明文档类型、ID、修订、实际原文 UTF-16 范围和对应正文。命中范围、搜索预览和原文范围 SHALL 可区分。现有精确修订可使用实际派发的同版原文，沿用原有修订与锚点行为。没有独立回读动作不得成为写入条件。`book_get_context` SHALL 继续提供作品目录和定向读取。

搜索 SHALL 区分实际扫描范围、匹配结果的实际派发页与实际派发的精确原文。扫描未完成或存在未读取文档时 MUST NOT 将未检查范围报为无命中。仍有匹配结果或预算未携带原文时 SHALL 提供可继续分页或回读的定位。被裁减内容 MUST NOT 计为已派发原文。

#### Scenario: Search several terms over a chapter interval in one call

- **WHEN** 主 Agent 在绑定作品中用一次文字搜索指定连续章号和多个字面词，有相邻或重叠命中
- **THEN** 结果只匹配所选范围，按章归并重叠片段，在同一结果给出准确命中定位、文档修订和可供现有补丁使用的短原文；旧版单词调用仍保持原有用法

#### Scenario: A partial search result exposes its actual coverage

- **WHEN** 指定范围含未读取文档，或多数命中与原文无法一并派发
- **THEN** 后续请求能区分已经扫描、尚未扫描、命中仍有后页以及实际派发原文的范围，并可以按有效位置继续查询。未派发原文不被视为已读

### Requirement: Keep scoped search coverage visible within the current Run

Harness SHALL 在现有预算内向本 Run 后续主 Agent 请求提供紧凑的近期检索覆盖，包括查询词、有效范围、扫描进度、命中或无命中状态、已派发页和续页位置。覆盖遵循文档修订和目录范围的实际来源。观察到修订、删除或目录顺序变化时，已过期的记录从当前覆盖中退出，其他有效项仍可提供。已经派发的精确搜索原文 SHALL 按实际范围进入现有短原文复用，预览及被裁掉的文字维持可定位状态。

检索覆盖为模型可用的上下文。它 SHALL 随 Run 结束释放，无需持久会话迁移或额外模型请求。模型 SHALL 仍能按需重复、缩小或扩大检索或读取。覆盖记录 MUST NOT 新增工具调用或稿件写入的强制条件。

#### Scenario: See what was searched after older cycles are compacted

- **WHEN** 同一 Run 中已扫描一段章节范围，部分命中派发了精确原文，随后旧工具往返被压缩
- **THEN** 后续主请求可看到相关搜索的范围、状态及续页定位，并按现有预算复用实际派发的短原文。最新工具结果和必要写作上下文继续优先

#### Scenario: Retained search coverage follows observed chapter changes

- **WHEN** 同一 Run 已有完整和部分检索记录，后来观察到某章新修订、删除或目录顺序变化
- **THEN** 缩减或更新受影响的覆盖，其他有效项可继续使用。旧精确原文保留其原始修订，模型仍可随时按当前需要检索
