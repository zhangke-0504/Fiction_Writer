# optimization-baselines Specification

## Purpose

为作品统计与检索、记忆召回、Agent 写作、中断恢复、桌面交互和 Windows 发行建立可复现的优化基线。先核对 Agent 的自主能力、执行行为和持久化结果，再比较耗时与资源消耗。

## Requirements

### Requirement: Reproduce isolated optimization comparisons

维护者 SHALL 能用同一版本的合成夹具，在独立副本中重跑 B1 作品、B2 记忆、B3 Agent、B4 恢复、B5 桌面和 B6 发行。清单 SHALL 说明输入、扰动、前置条件、运行入口、预期行为、观察点和采样方法。对照 SHALL 分别记录源码提交、夹具与输入指纹、依赖和构建身份、探针模式、设备、运行时、窗口和并发条件。各副本不得共享可变书库、会话或构建输出。

#### Scenario: Calibrate on two copies of the reference

- **WHEN** 用 `V1.0.9`（`6495646`）的两个独立副本运行同一离线场景
- **THEN** 两侧均使用各自产品实现和相同夹具，初始合成稿件与扰动一致，报告行为差分和同版波动，不把差值称为优化收益
- **AND** 加入候选后同机串行交替执行 A/B 与 B/A，保留配对及先后顺序

#### Scenario: Detect mismatched conditions

- **WHEN** 一侧误用另一侧的应用构建、夹具版本不同，或把隐藏窗口和可见窗口样本放入同组
- **THEN** 对照指出不匹配的条件，受影响的样本不参与性能收益计算，也不用于宣称行为等价

### Requirement: Compare observed behavior and durable effects

对照 SHALL 分别核实可用能力、实际请求、工具执行和持久化结果。只允许归一化已知的随机标识、临时路径及非业务时钟差异，保留标识关联、任务归属、业务顺序、原生协议配对、参数、预算、原文、修订、范围、分页和次数。诊断记录、工具候选或最终文件单独一项 MUST NOT 作为完整执行证明。

#### Scenario: Preserve identity relationships across runs

- **WHEN** 两次回放的临时目录与随机 ID 不同，但同一次调用、结果、重试和提交的对应关系不变
- **THEN** 差分不因这些标识值不同而报错；交换调用结果或把子任务的证据归入父请求时能定位到错误交接

#### Scenario: Detect differences invisible in the final file

- **WHEN** 在正常样本的测试观察中移除一次应派发的原文，或在中断样本中重复加入一次相同修订的替换
- **THEN** 比较器分别报告缺失原文和重复提交，即使最终稿件字节相同，也不判定行为等价
- **AND** 不为了比较而对同一目标额外派发模型请求、执行工具或写入文件

### Requirement: Preserve independent Harness execution choices

优化验收 SHALL 优先验证 Agent 在原有工具合同内仍能自主取材、委派、修改、重新规划和回复。脚本只固定一个对照样本的输入，MUST NOT 将脚本或指标变成生产提示、工具顺序、写入许可、审批、配额或停止条件。新增拦截、强制动作、静默降低思考档或可用预算、提前终止均不得以性能收益抵消。

#### Scenario: Edit directly or investigate first

- **WHEN** 对同一作者指令、现稿、有效修订、段落定位和模型条件，分别运行直接修改与先搜索、补查、压缩历史后重读并扩大范围再修改的脚本
- **THEN** 各脚本只与自身基线逐次对照，核对首轮和按需发现的工具、实发范围、调用、回执及终稿；短路径无需额外登记、加载 Skill 或搜索已可见工具，长路径不得被去重或截断
- **AND** 原有修订冲突、文档占用、协议及用户停止保护仍有效；不同合法路径的调用次数有别本身不是退化

#### Scenario: Deliver independent work before a delegated report arrives

- **WHEN** 脚本在只读子任务仍在调查时保存独立材料，或在部分交付后正常说明阻碍
- **THEN** 对照验证未被强制等待、补足可选归因或继续生成，分别记录子任务、Run 终态和实际交付，不把报告当作父 Agent 已读原文

### Requirement: Measure manuscript and memory preparation against current sources

B1 和 B2 SHALL 将首次、同版重复、单文档变更后和淘汰后分组，以直接读取和可重建索引交叉核对结果。区分作品统计摘要、检索匹配摘要及记忆词项命中，分别记录可观察的文档访问、处理、缓存、排队、取消、前台等待及内存。应用层读取次数 MUST NOT 表述为物理磁盘操作次数。

#### Scenario: Compare summary and search with the saved corpus

- **WHEN** 在 100 × 5,000、1,000 × 1,000 和 1,000 × 5,000 UTF-16 码元合成作品上查询统计摘要、多词检索及续页，并用独立反例覆盖空白章、断链、不可读项和外部等大小等修改时间替换
- **THEN** 统计字段、目录次序、正文有无、诊断、完整性、命中顺序、原文范围、修订和游标与当前稿件对照，未检查范围不冒充零命中
- **AND** 即使匹配摘要全部命中，仍单列枚举、元数据检查、全文次数与字节、解析和淘汰；直接读取的耗时不替代普通配置的耗时

#### Scenario: Rerank after a timeline or source change

- **WHEN** 分别独立召回和用写章快照召回，重复查询、从后章返回早章、调整章序或来源修订，并在计算期间更新约定或 Dreams
- **THEN** 核对每轮排名、去重、同分顺序、来源类别、修订、摘录和可见性；不混入未来内容或同名异书数据，不覆盖并发保存的独立更改
- **AND** 分列文档准备、提取与复用、评分、侧车文件处理和前台影响，不用缓存命中推断整轮没有读取

### Requirement: Measure continuous writing and distinguish assembly from dispatch

B3 SHALL 对同一脚本分别观察逻辑轮、执行窗口、主请求、正文子请求、委派和恢复尝试。区分候选装配、脚本模拟交接、实际传输派发和回环服务收包；未派发的试装 MUST NOT 计为已交接证据。离线结果不得作为真实供应商或模型采纳的证明。

#### Scenario: Continue writing through a real execution window

- **WHEN** 运行短程和多章连续写作，并让有新进展的独立长程样本跨越现有 200 轮边界
- **THEN** 按逻辑轮验证同一 Run 的下一窗口保留作者要求、必要上下文和已完成项；记录每次真实工具执行、正文交付及修订，不重复提交
- **AND** 缩小测试窗口、累计 200 次 HTTP 请求或主动提前停止不能替代该长程样本

#### Scenario: Account for trial projections without changing the request

- **WHEN** 历史与工具核算、可选写作块、原文证据或子任务报告反复试装，包含恰好可放、超出边界、中文、补充平面字符和 JSON 转义
- **THEN** 按阶段记录测量次数、累计 UTF-8 序列化字节、装配 CPU 与墙钟及峰值内存，对照最终请求、投影、思考档、输出预留或预算不足错误；估算量不冒充计费用量
- **AND** 本地装配、等待响应头、首个有效载荷、首次预览和正式提交分开计时，未观测阶段不填零

#### Scenario: Distinguish cancellation and replay from new work

- **WHEN** 一次请求在装配后派发前取消，另一次经本地协议夹具触发符合既有条件的连接补发
- **THEN** 前者不确认本次原文或报告交接，后者保留各次实发及其关联，不把网络补发当成再次执行原工具；独立的新工具调用仍可执行

### Requirement: Verify interrupted writes and explicit continuation

B4 SHALL 用独立试次核对派发、私有片段、发布意图、文件替换、持久回执和断点清理的边界。至少实测一次正常提交和一次正式替换后、回执持久化前的异常退出。分别核实当前 Markdown、替换次数、会话、断点与审阅归属；无法证实的事实标为未知。书库可用、归属可核实、完整就绪、按需读历史及持久化重写量 SHALL 分开报告。

#### Scenario: Crash after committing chapter 36

- **WHEN** 前 35 章已保存，第 36 章从空章生成，在核实其正式文件已替换而工具回执尚未持久化时中断测试 Worker，随后重开原合成会话
- **THEN** 对照能识别已落盘的修订与缺失的回执；重开本身不触发自动续写、工具重放或稿件提交，缺少诊断不否定已发生的替换
- **AND** 作者明确继续且现稿仍满足预期发布修订时，不机械重做原正文生成或提交，也不补造原有回执或审阅

#### Scenario: Accept a new revision without overwriting an external change

- **WHEN** 在独立恢复样本中作者明确重写已提交的章节，或退出后先由外部编辑器改变现稿再要求继续
- **THEN** 新指令下基于当前修订的独立修改不被当作重放，外部修改不被旧断点覆盖；对照分别呈现新提交或原合同下的冲突

### Requirement: Distinguish desktop and distribution measurements

B5 和 B6 SHALL 提供独立复测入口，区分源构建、专用测量构建和实际发行产物。窗口可见性、节流、安装环境或实测时钟不同的记录 MUST NOT 混作同一指标。缺少真实桌面条件、候选包或安装验证时明确列为未验证。

#### Scenario: Distinguish editing latency and runtime traffic

- **WHEN** 在 5 万字源码、20 万字分屏、审阅与后台负载下观察输入、预览、切章、滚动、撤销、草稿和保存
- **THEN** 分列事务结束、预览 DOM、Paint、可见绘制、长任务及各进程内存，不用代理指标宣称已验证实际显示或原生拼音
- **AND** 首次选择和完整恢复与稳态旧正文传输、克隆分开；旧正文重复字节为零不表示总 IPC 为零

#### Scenario: Match the exact Windows package before comparison

- **WHEN** 指定 Setup 与程序目录的文件数符合预期，但包内版本、EXE 版本、架构或产物来源不符
- **THEN** 报告不匹配，不以文件数或最新文件名确认发行基线；匹配时分别记录最终 Setup 的 SHA-256、签名状态、字节数、归档和程序目录清单及大小
- **AND** 静态资源核对不代表安装、离线功能、本地原生库加载、升级、卸载保留数据和偏好、首次打开或首次 AI 使用已验收

### Requirement: Keep measurement isolated and reports content-free

测量 SHALL 在采集前说明样本单位、起止点、分组、允许波动或校准方法。报告 SHALL 先列自主能力与行为差异，再列工作量、时延、异常、覆盖限制与取舍。测试专用观察 MUST NOT 改变普通构建的模型请求、数据格式、执行策略或发行资源。

#### Scenario: Report sample sizes and adverse outcomes

- **WHEN** 初筛只有三次可比操作，或发布热点已有至少 30 次同条件成功操作
- **THEN** 前者报告中位数和范围而不推算 P95，后者报告 P50、P95 和最大值；两者均列成功、失败、取消、超时和不可比数量及原因
- **AND** 样本不足或波动未校准时只给出观测和限制，保留异常记录，不选择最好的一轮宣称收益

#### Scenario: Isolate probes and redact success and failure reports

- **WHEN** 对照含唯一合成敏感标记的成功、失败和取消样本，随后关闭探针重跑普通构建
- **THEN** 输出仅含允许的版本、条件、类别、计数及摘要，无稿件、原始请求或参数、个人路径、配置、凭据、原始诊断或异常堆栈；普通构建不依赖测量文件
- **AND** 观察点失配或探针干扰明显时单列受影响结果，以无探针端到端复测核实，不把未采集值解释为零成本

### Requirement: Bind B6 to the actual Windows release inputs and payload

B6 SHALL 分别核实两侧的指定提交、发行构建输入、依赖与版本、架构、压缩条件、签名状态和最终 Setup 的 SHA-256，并将每侧绑定到其实际内嵌归档、匹配程序文件及对应版本的发行检查。B6 静态核对 MUST NOT 启动安装程序、修改待验程序或把缺失证据当作一致。

#### Scenario: Reject a dirty packaging input or mixed build

- **WHEN** 提交和版本号匹配，但副本的打包配置、安装脚本、发行检查、前端或资源存在未纳入该提交的构建输入变化，或传入其他构建的归档或程序文件
- **THEN** 核对报告不匹配，不将该样本用于收益或等价性结论；文件数量相同不能消除差异

#### Scenario: Verify the archive even when the intermediate file is gone

- **WHEN** 已指定最终 Setup 和匹配的程序负载目录，打包中间归档未保留
- **THEN** 维护者能从该 Setup 取得实际内嵌归档，验证唯一的负载字节及其成员相对路径、数量、内容摘要与目录一致；不接受从目录重新压缩的替代品作为来源证明
- **AND** 无法确认唯一负载、边界异常、成员缺失、多余或字节不同均不能生成验证通过的记录

#### Scenario: Evaluate the old and new releases under their own checks

- **WHEN** 基线按原发行合同包含非目标原生库，候选按新合同只交付目标库
- **THEN** 每侧分别通过所选版本自己的发行检查，保留旧版实测清单作为参照；不为候选沿用旧版的宽松检查，不修改基线来掩盖差异

### Requirement: Attribute Windows footprint differences to actual file changes

B6 SHALL 分开报告最终 Setup、内嵌归档、解包负载和实测安装后程序大小，并对照归档内外的逻辑文件标识、存放状态及内容摘要。仅在对照条件可比时归因于文件选择；估算、不同条件的观察和未验证项 MUST NOT 计入已实现收益。

#### Scenario: Distinguish removal from relocation and replacement

- **WHEN** 同版候选移除非目标原生文件，同时 ASAR 清单或容器摘要发生变化
- **THEN** 差分分别列出新增、移除、移位、内容变化和容器开销；解包文件与对应 ASAR 引用只计一次。只有完整检查两层后才能报告非目标集合为空
- **AND** 文件从解包目录移入 ASAR 不算移除，同名目标文件内容被替换、业务资源丢失或额外依赖变化均需单列，不能仅凭 Setup 变小判定等价

#### Scenario: Separate physical size and installation evidence

- **WHEN** 核对两份 Windows 发行包，并在其中一侧只取得解包目录而没有实际安装
- **THEN** 分别报告实测字节数、可比条件和差异；版本、架构、压缩或签名条件不同的结果单列，固实归档不推算逐文件压缩贡献
- **AND** 仅有静态清单不能证明原生推理、首次打开或首次 AI 使用。若另外运行过已核验的生产负载，单列该环境实测；真实安装后大小、安装后功能、升级和卸载仍为未验证。实际安装时另核对归属标记与卸载程序，程序大小不含同级用户数据
