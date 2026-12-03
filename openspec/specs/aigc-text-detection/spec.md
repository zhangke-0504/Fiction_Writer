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
