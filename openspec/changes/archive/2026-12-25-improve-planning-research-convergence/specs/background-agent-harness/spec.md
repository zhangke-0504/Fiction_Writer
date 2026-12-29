## ADDED Requirements

### Requirement: Keep planning feedback responsive after a candidate is saved

仅在显式 `planningResearch` 子任务中，已有合规候选时的调查建议 SHALL 同时反映待查点的处置选择与当前请求实际可见的工具结果。任一点已有候选 MUST NOT 使本批新原文、重复来源、搜索结果、失败或必查点回看均退化为同一条查看候选的建议。工具 SHALL 区分历史记录与本批结果，按点解释候选和先前声明的缺口，不把来源自动归给某一点，也不把没有填写缺口当作已答。

提示 SHALL 沿用既有预算和临时反馈路径，保持有界，给必要原文让位。提示和本地回看 MUST NOT 自动执行工具、增加请求、修改证据与缺口、生成进展、触发父通知或决定终态。

#### Scenario: New source text and a failed lookup remain actionable together

- **WHEN** 一个待查点已有合规候选，本批另有目标站新正文及失败的抓取，交换两项返回顺序，且提示可装入请求
- **THEN** 两种顺序都能提示核对已有候选、检查新原文能否直接支撑所缺条件，并区分失败项；不把整批说成失败，不把主机命中当作已经补齐

#### Scenario: Do not combine freshness and authority from different pages

- **WHEN** 已有候选后，本批只收到一页先前读过的目标来源和一页新的非目标来源
- **THEN** 建议能区分重复实读与新线索，不声称取得了新的目标站依据，不建议仅凭该线索结清官方必查点

#### Scenario: Search outcomes still matter when another point has a candidate

- **WHEN** 已有候选后，后续各批分别出现可见搜索候选、预算裁掉全部候选、明确无匹配、搜索失败或抓页失败
- **THEN** 预算内的建议能按本批结果分别指向定位、按需回看或其他明确入口、说明无法核实等选择；保留对已有候选的处置建议，不把失败或裁剪说成事实不存在

#### Scenario: Act on visible point details without requesting the same view again by default

- **WHEN** 早期报告已退出近期历史，子任务定向回看必查点，本次请求带入了该点的需求、代表结论和版本；前次网页操作是失败的搜索
- **THEN** 提示引导对照刚返回的内容判断是否确认、定向补证或说明未证，不默认再读同一视图，不将先前失败说成本轮搜索结果；条件充分时脚本化子任务能用原 ID 答复，无需重抓

#### Scenario: An empty point view is not evidence of an empty investigation

- **WHEN** 回看只返回空页、不可用结果，或预算未带入任何点的详情
- **THEN** 提示不声称已看到结论或没有已存发现，不据此建议自动结清或结束；已有候选仍可按原方式回看。反馈本身放不下时不挤掉读取结果或追加请求

#### Scenario: Reassess a previously reported gap before pursuing it again

- **WHEN** 一点曾声明缺少重置条件，后来新增合规事实但没有更新该缺口；另一点未声明缺口，任务另有一条未明确归属的备注
- **THEN** 指引要求对照原需求判断旧缺口是否仍成立，不把备注套给每个点，不根据新增事实或缺口缺省自动修改状态；只有实际仍缺的必要条件才建议定向补查

### Requirement: Explain independent point decisions in a single planning report

规划子任务指引和 `task_report` 说明 SHALL 明确各点可独立处置，示范用同一次 `progress` 组合 `answers`、`evidence` 与 `unverified`，说明单点未证与主动结束整个任务的 `partial` 不同。指引 SHALL 允许首次即直接答完、按同任务同点的合规 ID 确认、先交独立事实并留缺，以及按具体线索继续补证。指引 MUST NOT 要求先遍历来源、为确认重报事实、按阅读量停机或等待整题齐备才能答复。

#### Scenario: Resolve independent points now and finish with an honest partial result

- **WHEN** 四点任务的脚本化子 Agent 依据说明在同一次 `progress` 中用旧 ID 确认一点、直接举证回答第二点、为第三点先交事实并列出所缺条件、为第四点明确无法核实的原因
- **THEN** 该次为 2 已答、1 待查、1 未证，后续只需补查第三点，旧 ID 不重复计证；第三点得到明确合规答复后同次 `partial`，无需另发总结请求

#### Scenario: Preserve a necessary late condition without expanding the question

- **WHEN** 已交的标题只能证明名称，必要限制在稍后可查的同版正文中，期间有多次无关阅读或失败
- **THEN** 提示仍允许沿明确入口查限制，不把标题、重复、失败次数或页数当作充分或无解；脚本化子任务能保留名称并另交独立限制，在全部点有明确合规答复的同次报告中 `completed`

### Requirement: Separate planning navigation from dispatched source evidence

仅显式 `planningResearch` 子任务的 `web_fetch` SHALL 提供可选的 `view=links` 紧凑导航，区分正文、导航为主、内容有限和用途不明的情形。页面用途 SHALL 独立于最终来源性质与事实适用性。普通委派、主 Agent、默认正文调用及既有响应限制、错误和取消行为 SHALL 保持兼容。

导航结果 SHALL 保留实际取得页面的出处、引用与范围限制，候选按预算展示去重后的公开地址、可得标题、目标主机匹配和本任务此前是否实读过该地址，区分没有可识别入口和候选未装入。导航 MUST NOT 自动跟随链接、把目的页面记为实读、把目录或第三方声明转为官方证据、增加续窗进展或修改任务状态。

#### Scenario: Navigate a directory without reading all destinations

- **WHEN** 显式规划任务选择导航视图读取一个长目录，候选中包含相对链接、重复地址、已实读地址和新目标入口
- **THEN** 同次读取返回有界的完整候选行，以最终页面为基准解析相对地址，提示还有未展示项；不回传整份目录正文，不新增目的页请求。只有 Agent 随后主动抓取并实际收到的目的页正文才能为该页提供证据

#### Scenario: A third-party source declaration is not a publisher read

- **WHEN** 非目标主机返回一份声明目标站为来源的 Markdown 链接列表，其中有一个匹配第一方主机的候选
- **THEN** 本页仍按实际最终主机分类，候选匹配只用于定位。仅有链接、页面标题或导航回包不能用于结清官方点；候选被预算全部省略时也不声称没有入口

#### Scenario: Preserve narrative text and ordinary web results

- **WHEN** 一个资料页同时包含大量链接和同版限制条件，规划子任务用默认方式读取，主 Agent 与普通任务也各自按原契约调用
- **THEN** 不因链接数量或页面后缀隐藏正文，规划子任务仍能以实发段号交证；其他调用没有规划专用参数、返回形状或额外网络动作

### Requirement: Distinguish a new address from new visible planning content

规划调查反馈 SHALL 分开反映来源地址、版本快照和实际可见文字是否与本任务先前或同批内容相同。重复提示只依据可比范围内的精确内容，MUST NOT 仅凭同标题、相似度或共同页首判重。比较 MUST NOT 合并地址、快照、资格、引文和独立事实，或单独改变既有来源计数与续窗判定。

#### Scenario: Two addresses deliver identical text

- **WHEN** 两个地址交回相同可见文字，其中一个命中目标主机，另一个只作线索
- **THEN** 提示说明地址不同但可见内容重复，不将其宣传为两份独立佐证。两个地址的来源身份、快照定位和引用均保留，不互借资格

#### Scenario: Preserve a changed edition and partial projections

- **WHEN** 同一 URL 后来返回仅有一个否定词不同的版本，或者两个来源只展示了相同页首而其余内容被裁掉
- **THEN** 新版差异可见时能独立定位，不覆盖旧证；仅局部相同不证明全文相同。未发送预览或取消不得污染后续比较，重放不产生新进度

### Requirement: Find original passages across a planning child's dispatched sources

规划子任务 SHALL 可通过 `read_task_source(view=search)` 用一个字面词查找本任务全部或仅目标来源的已派发正文。结果 SHALL 按来源组织，保留各快照的身份、来源性质、原段号、命中标记和按需相邻片段。原单源读法默认仍严格匹配；显式选择宽松模式时，英文大小写、空白及对应全半角差异只用于定位。引文 SHALL 来自原始连续实读区间，MUST NOT 使用变换后的文字、跨越缺段、跨版本拼接、借用兄弟任务或取用未派发片段。

本地搜索和反馈 SHALL 区分查找范围、目标资料不可用、当前范围无匹配、仅非目标命中、已知缺段或截断、定位不可用及命中未装入。搜索、翻页与回看 MUST NOT 联网、生成新证据、增加模型请求、触发父通知或替 Agent 自动处置必查点。

#### Scenario: Find the same facts with one scoped lookup

- **WHEN** 任务已收到多个来源，两个目标快照和一个非目标快照都含有同一个字面词，预算充足
- **THEN** 一次目标范围检索即可找回逐页查找的两个目标命中及其原定位；全部范围可另见非目标线索。只有线索命中时不称其为目标依据，不把没有目标快照解释为检索证明不存在

#### Scenario: Relaxed lookup does not relax quotation

- **WHEN** 词形在大小写、连续空白或全半角上不同，另一个匹配只能通过跨缺段、同 URL 的不同版本或未派发文字得到
- **THEN** 旧严格读法保持原行为，宽松定位能映射到连续已读原文并保留原字形和段号；后一类不命中。无论哪种定位，改变字形的引文均不能替代逐字依据

#### Scenario: Give a scoped next step after repeated misses

- **WHEN** 一批本地查找均无匹配，另一批同时有有效命中和不可用段号，部分来源已知被截短
- **THEN** 前者说明只查了哪些范围及其局限，仅在派单范围内仍有必要路径时才建议换定位或核对具体入口，否则可如实说明未证；后者保留可用命中并区分不可用项。两者均不宣称全网无此事实，不按失败次数停机

### Requirement: Recover every saved finding for one planning point on demand

显式规划子任务 SHALL 能用 `read_task_source(view=findings, point)` 分页查看同任务指定点的全部已接受发现。每个条目 SHALL 绑定自己的 ID、结论、版本、来源性质、适用性、资格和原短摘。原 `view=points` 与单点简写 SHALL 继续提供紧凑的需求、状态、代表项和缺口，提示可按需展开；不把全部发现自动塞进请求、报告回执或父历史。查看不等于确认、父请求派发或正式采用。

跨来源检索和单点展开 SHALL 遵守现有预算和任务生命周期，按完整可见行推进游标，零行保留原位置，范围变化时不可静默漏行。任务结束后不得通过子任务本地视图访问旧数据，父任务原有同 Run 报告读取规则不变。

#### Scenario: The decisive condition is not a representative finding

- **WHEN** 同一点有七条发现，决定性限定在中间一项，首末代表项不够，且早期结果已退出近期历史
- **THEN** 可按点找回七条及各自资格，无需重抓；遇到同段独立事实和错版线索也不丢失、不提升资格。充分时可按同点合规 ID 确认，不新增发现

#### Scenario: Resume a tight page without skipping evidence

- **WHEN** 跨来源结果或单点发现只装得下一行，下一次零行，再以充足预算从游标继续
- **THEN** 每次只越过完整返回的行，零行不记为无匹配或无发现；同一结果集翻页无漏项、无重复，范围改变时保持稳定续读或明确提示重新定位

### Requirement: Flag context-poor passages without adjudicating a planning claim

规划回看或调查反馈 SHALL 对可能缺少上下文的纯数字、孤立标签或标题提供有界提示，引导核对同一快照相邻已读原文、改引直接依据或缩小结论。提示 MUST NOT 自动扩大引文、按长度拒绝事实、改变既有发现身份及资格、强制多读一页、阻塞报告或影响写入。

#### Scenario: A short number can identify a value but not explain a rule

- **WHEN** 单独两位数字可以支持编号，另一项结论还需要主体、版本及生效条件
- **THEN** 编号仍可按原规则交证；对更宽的结论提示核对上下文，只有确实已读的连续原文可另作依据，不替换已有短摘或将相邻段自动算作支撑

### Requirement: Distinguish planning boundaries from source eligibility and coverage

显式 `planningResearch` 派单 SHALL 支持可选 `boundary`，用 `mode` 区分 `open`、`listed`、`linked`，可用 `entries` 列明有界的公开资料入口。未指定时 SHALL 兼容开放取材并遵守派单文字中的限制。边界只指导调查方向，不是网络访问控制；MUST NOT 从目标主机、版本、若干网址或网页里的指令自动推断或修改边界，不改变工具权限、可引用性、资格、进度或终态。

规划反馈 SHALL 区分列明正文尚未实读、实读不完整或覆盖未知、列明正文已完整实读。范围统计只依据本任务实际派发的正文及其范围，保留本批混合结果与历史覆盖的区别；MUST NOT 把清单覆盖当作语义充分、链接已核实或所有路径穷尽。提示仍为有界、可省略的临时数据，不在父历史、持久回执或生产诊断中增加清单、点名、查询或原文。

#### Scenario: Respect a finite list without turning absence into a negative fact

- **WHEN** `listed` 指定的原档和增补已完整实读，一个必查点仍无直接依据，另一点有合规候选
- **THEN** 提示允许先交独立事实并用 `unverified.reason` 说明指定资料内的具体缺口，不默认换词扩大公网搜索，不宣称事实不存在，也不替 Agent 确认或结束任务

#### Scenario: Preserve a real path to a late condition

- **WHEN** `listed` 中仍有未读的指定增补，或 `linked` 已读入口明确指向与所缺条件有关的同版附录
- **THEN** 即使先前多次查找未命中，仍可定向读取该资料；入口本身不算目的页实读，不要求遍历无关页面，只有实发正文才可用于相应交证

#### Scenario: Leave open research open

- **WHEN** 旧派单未填边界或显式选择 `open`，列有官方主机及示例地址，并出现另一可查的同版第一方线索
- **THEN** 原有查证能力仍可使用，不能仅因示例地址均已读而提示范围已穷尽；仍按最终出处、实读片段和版本适用性核实

#### Scenario: Incomplete or undispatched coverage is not a complete list

- **WHEN** 有限清单缺失或无法完整表达、重定向无法可靠对应、抓取失败、仅见导航或引用、正文截断或投影缺段，又或请求在派发前取消
- **THEN** 不声称已完整覆盖，不以不确定性扩大权限；如有必要可在范围内补查，确实无法取得时可说明实际限制。预览、重放及兄弟任务不能虚增覆盖，不跨不同版本拼齐范围

### Requirement: Give planning readers a bounded navigation hint on a body read

规划专用默认正文读取 SHALL 在原预算内提供轻量 `linkHint`：`available` 表示已识别可见入口，`noneVisible` 表示在完整检查的当前范围内未识别入口，`unknown` 表示无法可靠判断。提示 SHALL 独立于页面用途、来源性质和事实资格，只复用同次解析与实际派发的摘要。MUST NOT 为生成摘要追加网络或模型调用、自动跟随链接、缓存未派发正文或完整候选列表、改变原段号或把摘要当作证据。普通网页工具不增加该字段。

#### Scenario: Avoid re-navigating an ordinary page without a lead

- **WHEN** 规划任务已完整收到一份没有可识别入口的纯文本或 Markdown 正文，之后又回看该来源
- **THEN** 可知该范围内未见入口，建议优先利用原文，不默认对同页重抓 `view=links`；这不是全站无入口的证明，也不阻断 Agent 有理由的重新读取

#### Scenario: Do not hide an uninspected HTML navigation region

- **WHEN** HTML 默认正文没有显示链接，但跳过的导航区含必要入口，或读取与投影限制使入口情况不能确定
- **THEN** 无可见正证时返回未知或在预算不足时省略提示，不推定无入口。明确选择 `view=links` 仍能核对其可读取范围；候选被预算全部裁去不同于没有候选

#### Scenario: Keep a mixed page usable and its hints scoped

- **WHEN** 混合页既有可引用正文又有可见入口，另一个地址或后续读取展示相同正文但链接不同
- **THEN** 保留可用正文和入口提示，不因同文、同址或历史摘要替新一次读取判定链接情况；新旧观察冲突时不声称入口已穷尽。未送达或取消的摘要不可回看，任务结束后随本地来源释放

### Requirement: Guide report-first batches and individually supported planning findings

规划子任务说明、`task_report` 字段描述与调查反馈 SHALL 引导先判断已有事实能否独立交付，再判断剩余点的具体核实路径。应示范在同一次模型返回中先报告已经实读的事实、再读取另一项必要资料。直接 `answers` 和 `evidence` 中每条新 `claim` 的指引 SHALL 要求自身连续原文直接支撑其全部断言，不能借同点其他发现补足本条引用。MUST NOT 增加语义审核、强制报告频率、自动执行或新的联合答案协议。

#### Scenario: Report now and fetch an outstanding condition in the same turn

- **WHEN** 两个独立点已有充分原文，第三点缺必要条件且有明确入口，子任务同轮先提交 `progress` 再定向抓取
- **THEN** 第一次报告只用此前已派发的依据，已答点与新增发现可在第三点仍待查时保存。后续抓取结果须实际派发后才能用于下一份报告；无需额外安排专门的报告轮或父请求

#### Scenario: Do not manufacture progress for confirmations or finished tasks

- **WHEN** 子任务只用同点合规 ID 确认旧证，或本次已能处置全部点
- **THEN** 旧 ID 不新增发现、不重复产生阶段通知；全部明确答完可当次 `completed`，仍有明确未证且整项结束可当次 `partial`。不强制中报、不启动终态后的读取或总结请求

#### Scenario: Keep a new condition separate from a previously established fact

- **WHEN** 同点已有原档证明使用次数，刚收到的增补只说明重置条件
- **THEN** 报告示例保留次数的原 ID，仅用增补交付重置事实；核齐两项才能判断整点已答。新条目不能把次数写成增补支持的结论，代表 ID 也不是整点所有出处的集合。仍按已有接受、去重和资格规则执行，不自动改写或拦截条目
