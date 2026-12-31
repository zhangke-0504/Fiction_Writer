# AIGC Text Detection Specification

## Purpose

规范小说 Session 对已保存章节执行 AI 文本检测。涵盖单章、多章和整书的结果交付、长章分段计分、检测模式选择及网络失败处理。

## Requirements

### Requirement: Discover and score saved chapters in a novel Session

绑定小说的 Session SHALL 能通过 `tool_search` 发现只读工具 `aigc_text_detector`。Agent SHALL 根据作者请求定位单章、指定多章、包含两端的连续章节范围或整书。工具 SHALL 从当前绑定小说读取选定章节的已保存正文并按章节目录排序。Agent 的最终回复 SHALL 展示每个完成检测的章节及工具返回的「AI 率（检测估计）」，并说明目标范围内无正文、失败或尚未检测的情况。检测 MUST NOT 修改作品数据。

#### Scenario: Score one saved chapter

- **WHEN** 作者在小说 Session 请求查看某一章的 AI 率，且该章已有保存正文
- **THEN** Agent 通过现有工具发现和调用流程取得该章的检测结果，并在最终回复中给出该章的检测估计百分比

#### Scenario: Score selected chapters or an inclusive range

- **WHEN** 作者请求查看指定的若干章，或给出起止章
- **THEN** 工具按目录处理请求涵盖的章节，Agent 按目录顺序展示已完成评分，未选中的章节不进入该次结果

#### Scenario: Report every score in a whole-book query

- **WHEN** 作者请求查看整书 AI 率，且小说至少有 100 章已保存正文
- **THEN** 工具检测整书中所有有正文的章节，Agent 的最终回复逐章给出检测估计百分比，单列目标中无正文的条目数量

#### Scenario: Handle a chapter without saved prose

- **WHEN** 目标章节没有已保存的非空正文
- **THEN** 工具报告该章无正文，Agent 在最终回复中以无正文状态呈现该章或将它计入无正文汇总

### Requirement: Score the complete chapter using the same model and aggregation

API 和本地模式 SHALL 使用上游中文 V3 的同一标签口径及按其 tokenizer 划分的相同正文分段。每段 SHALL 在模型输入的 token 上限内，所有分段合计 SHALL 完整覆盖章节正文。每章分数 SHALL 是 AI 类分数按各段正文 token 数加权所得的百分比。对于返回人类胜出标签的二分类 API 结果，AI 类分数 SHALL 取人类标签概率的补值。只有所有分段均取得结果时，工具才 SHALL 将该章报告为已评分。

#### Scenario: Cover a chapter longer than the model input limit

- **WHEN** 一章的正文超过模型的单次输入上限
- **THEN** 工具逐段评分，覆盖完整正文，并以各段正文 token 数加权计算该章的一个分数

#### Scenario: Leave a partially processed chapter unscored

- **WHEN** 工具无法取得某章其中一段的分数
- **THEN** 该章报告失败并保留此前已完整评分的章节结果

### Requirement: Select one detector mode and activate local mode after download

「常规」中的检测方式 SHALL 缺省选中 Hugging Face 公开免费 API。作者选择本地但模型尚未可用时，Writer SHALL 立即开始准备；需要下载时立即发出首次下载请求，并在同一页显示下载状态、进度及适用的重试反馈。模型文件 SHALL 保存在项目根目录或所选安装根目录下的 `data/models/aigc_text_detector/`。下载成功且模型可加载后才 SHALL 切换并保存本地模式。每次查询 SHALL 使用开始时生效的唯一一种方式，应用重启后 SHALL 恢复已保存的生效方式。

#### Scenario: Download and start using the local model

- **WHEN** 作者第一次切换到本地模型，且文件还未就绪
- **THEN** 设置显示下载进度，下载期间使用 API，模型可加载后后续检测使用本地模型

#### Scenario: Keep API mode if the download does not finish

- **WHEN** 本地模型下载或加载失败，或作者在本地模型准备中切回 API
- **THEN** API 保持生效；发生失败时在设置页显示失败原因及诊断 ID，主动取消时不显示失败，之后到达的准备结果也不会覆盖作者已切回 API 的选择

#### Scenario: Use the downloaded model after restarting offline

- **WHEN** 本地模型已下载并生效，作者重启 Writer 后在无网络时发起检测
- **THEN** 检测工具加载已下载的模型进行评分

### Requirement: Retry transient failures before local model download headers

本地模型下载在收到响应头前遇到已识别的暂态网络错误（包括连接超时）时，Writer SHALL 在同一次准备操作内自动等待后再试，首次失败后最多重试两次。「常规」页 SHALL 在简体中文和英文中区分正在重试与最终失败，不因重复选择本地而并发下载。收到 HTTP 响应后的错误、文件写入失败、版本校验失败或加载失败 MUST NOT 自动重试。Writer MUST NOT 以固定的整文件总时限终止仍在传输的下载。

#### Scenario: Recover from a transient connection timeout

- **WHEN** 首次下载尝试在响应头之前因连接超时失败，而后续尝试能够下载并加载固定版本模型
- **THEN** 设置显示正在重试，期间 API 保持生效；下载验证及加载成功后，才切换并保存本地模式

#### Scenario: Exhaust retries without switching modes

- **WHEN** 初次尝试和两次重试均在收到响应头前遇到可重试的暂态网络错误
- **THEN** Writer 不发起第四次自动尝试，设置显示可理解的失败原因及诊断 ID，API 保持生效，作者可手动再次尝试

#### Scenario: Cancel during retry backoff

- **WHEN** 作者在等待重试期间切回 API，或应用在此期间正常结束模型准备
- **THEN** 等待被取消，不发出下一次下载请求，不报告下载失败，不切换到本地模式

#### Scenario: Do not retry a post-header failure

- **WHEN** 下载收到失败的 HTTP 状态，或在接收响应体、文件写入、校验或加载时失败
- **THEN** Writer 不自动发起新的下载请求，清理不完整的临时文件，API 保持生效，并在设置中显示该失败及诊断 ID

### Requirement: Diagnose local detector model preparation with bounded metadata

Writer SHALL 把本地模型准备记录到现有后端诊断日志，用同一诊断 ID 关联准备、各次请求、重试和可观察的终态。适用时 SHALL 记录尝试序号、最近到达阶段、HTTP 状态、耗时、已收字节数和安全错误类别，并区分等待响应头、传输或写入、校验、加载及保存选择。已取消操作 SHALL 区别于失败；复用现有权重 MUST NOT 伪装成下载。日志 MUST NOT 包含原始 URL（含签名下载地址）、响应体、网络凭据或原始异常文本；界面失败原因亦 MUST NOT 透出可能包含此类信息的原始异常文本。未观测到的重定向跳点 MUST NOT 当作故障归因。

#### Scenario: Correlate a connection failure with the settings feedback

- **WHEN** 自动尝试均在收到响应头前因连接超时失败
- **THEN** 可用设置页显示的诊断 ID 在后端日志关联请求、重试和失败终态，看到尝试次数、耗时、阶段及安全超时类别，无响应状态和传输字节不得被伪造为已观察到的结果

#### Scenario: Distinguish a response from a completed download and load

- **WHEN** 一次下载收到成功的响应头，但响应体中断、校验失败或模型无法加载
- **THEN** 日志保留已看到的状态和已收字节数，终态明确失败的阶段而不报告本地模式已生效，也不记录签名地址、原始异常或响应内容

#### Scenario: Prepare from a cached model without a network attempt

- **WHEN** 作者选择本地且可复用已下载的有效权重
- **THEN** 准备终态反映模型加载及本地模式生效，不记录虚构的请求或重试

### Requirement: Retry API network failures and surface the reason to the Agent

API 模式发生网络请求失败时，工具 SHALL 在首次失败后最多再重试三次。若三次重试仍全部遇到网络失败，工具 SHALL 停止提交剩余输入，将网络不可用的原因及已完成的章节结果交给 Agent，由 Agent 在最终回复中报告。工具 SHALL 沿用 Run 的取消信号。在 API 模式和本地模式之间 MUST NOT 自动切换。

#### Scenario: Recover after a network retry

- **WHEN** 某段的 API 请求因网络失败，随后一次重试成功
- **THEN** 工具使用成功的结果并继续处理目标章节

#### Scenario: Exhaust network retries after some chapters have scored

- **WHEN** 一部分章节已经完成评分，后续 API 请求的首次尝试及三次重试均因网络失败
- **THEN** Agent 的最终回复展示已评分章节，并说明剩余内容因检测 API 网络不可用未完成

#### Scenario: Cancel an in-flight detection

- **WHEN** 作者在检测过程中停止当前 Run
- **THEN** 工具停止后续检测和网络重试，取消按现有 Run 停止流程处理

### Requirement: Prepare only the requested saved chapters for targeted scoring

在当前绑定作品的有效目录与可读事实足以确认目标时，指定 ID 或含两端章号范围的检测 SHALL 只为目标取得完整已保存正文，不重新读取无关文档全文。首次评分前 SHALL 确认所有批次的目标成员、章序和实际正文修订仍属于同一有效选择。仅在相关章节依据不足时补核所需范围，仍无法确认时沿用完整准备或不可用反馈；完整回退也须符合相同的一致性要求。范围选择从初选到首次派发 SHALL 只依赖可能成为合法章节的成员。不能构成合法章节身份的目录项仍按原完整读取的局部错误处理。已确认仅涉及非法文件名的变化 MUST NOT 单独触发重新选章或中断合法目标的评分。显式 ID 选择只依赖所请求的成员（含暂缺项）及其排序与内容；章号范围还须核实可能移入或移出的成员。无关资料的诊断 MUST NOT 单独触发全书全文读取。优化 MUST NOT 混合不同修订、切换检测方式、重复派发已执行的评分或改变整书检测范围。

Windows 在末次复核期间或复核结束后、首次派发前可能同时发出文件和父目录通知。若目录通知仍不足以排除合法章节变化，允许在既有上限内重新准备；仍不能确认时 SHALL 返回冲突且不派发评分。不得把这项例外用于跳过复核或重复已执行的评分。

#### Scenario: Score a subset after evicting bodies

- **WHEN** 千章作品只有正文缓存被淘汰，指定单章、乱序且重复的多个 ID 或连续章号范围，目标中含空白章或请求中有不存在的 ID
- **THEN** 后台不为这次检测重读无关正文，去重后按当前目录顺序仅将有正文的目标完整送入既有评分流程，保留空章数量、适用的空章章号和缺失 ID；无对应章节的范围仍按原错误反馈

#### Scenario: Keep an ordered partial result after a scoring failure

- **WHEN** 目标中有需分段的长章、空白章和后续非空章，检测在某个长章的一段失败
- **THEN** 保留已完成章节的有序分数和原错误类别，失败章不产生部分分数，`failedChapter` 和 `remaining` 与原完整路径相同，不重做已完成的评分；用户取消仍按取消处理

#### Scenario: Resolve a changed selection before dispatch

- **WHEN** 目录已选定但取得正文时目标章已重排、被替换或不可读
- **THEN** 在调用评分后端前按有效来源重新确定目标或沿用原完整读取的不可用结果，不把旧章号配给新正文，未保存草稿和生成预览不参与评分

#### Scenario: Replace two targets across the last batch boundary

- **WHEN** 按范围选第 1–5 章，并发为 4；前四章准备完毕后先替换第一章，再替换第五章，章号不变，监听尚未通知。另以相同目标 ID 列表复验
- **THEN** 在首次后端调用前重新取得一致输入，不能发送旧第一章和新第五章的组合；确认不了一致输入时不派发。准备期间的重查不重放已执行的评分

#### Scenario: Recheck membership of an earlier batch before the first score

- **WHEN** 第一批已准备，第一章在评分前移至第七章，强读已核实新顺序；另一变体将原范围外的章节移入范围
- **THEN** 第 1–5 章范围按有效目录重新选择，排除已移出、纳入已移入的目标；显式 ID 则仍按 ID 选取并以新章序评分。后端实际收到的正文、顺序和调用次数均与稳定后的选择一致

#### Scenario: Ignore unrelated diagnostics when selecting an intact chapter

- **WHEN** 千章作品的章节目录与目标事实有效，仅正文被淘汰，新增损坏的主体或不可读的伏笔资料，分别按稳定 ID 和单章范围检测第 537 章
- **THEN** 每次只实读目标这一份稿件全文并按原方法完整评分，无关错误仍可在其原有诊断入口看到；不得因全书诊断非空而回读其他 999 章
- **AND** 作为反例，章节目录缺失或相关章序无法核实时须补核或按原合同处理，不能把未核实的范围当作空范围

#### Scenario: Isolate an invalid chapter filename through final verification

- **WHEN** 六章均可读，章节目录另有不能作为合法文档 ID 的 `external note.md` 或 `手稿.md`，分别按章号范围 2–2、第二章 ID 和整书请求评分
- **THEN** 前两种请求各只派发一次第二章的完整已保存正文，整书仍按序评分六章。无效项保留工作区局部诊断，不生成分数，不使最终复核报整书错误
- **AND** 合法 ID 但无法确定章序的项不得按非法文件名忽略；仍须补核或返回原有不可用反馈，取消仍按取消处理

#### Scenario: Preserve an explicit selection during unrelated chapter additions

- **WHEN** 只指定第二章 ID，准备时连续新增两章，均不属于所请求的 ID，目标身份、章序、可读性和正文修订保持不变
- **THEN** 第二章正常评分且只派发一次，不能因两次无关清单变化耗尽准备尝试而报冲突
- **AND** 若新增的是先前请求但缺失的 ID，或按章号范围选择时新增成员实际落在范围内，首次派发前须重新确认成员、顺序与缺失反馈；原路径为同名目录、现已换成可读章节文件时同样适用

#### Scenario: Ignore invalid filenames added while preparing a range

- **WHEN** 六章均可读，按范围 2–2 评分。在准备期间的两个检查点依次新增 `external note.md` 和 `手稿.md`，末次复核已覆盖相关通知并确认合法章节未变
- **THEN** 无需因这两个新增项重新准备，第二章完整已保存正文只派发一次，工作区仍显示两条局部诊断。按第二章 ID 选择仍只评分第二章，整书仍按序评分六章
- **AND** 若非法名改为合法章节名且实际移入范围，须在首次派发前纳入；合法名但章序不明、目录不可读或取消不能按非法名跳过

#### Scenario: Keep a stable target after repeated metadata refreshes

- **WHEN** 第二章准备期间两次只修改文件时间，每次都先读取导航再强读，确认成员、章序、可读性与字节修订均未变
- **THEN** 范围和显式 ID 选择均正常完成，每次请求只评分该章一次，不因这些属性变化耗尽准备尝试；实际输入持续变化时仍不得派发混版评分
