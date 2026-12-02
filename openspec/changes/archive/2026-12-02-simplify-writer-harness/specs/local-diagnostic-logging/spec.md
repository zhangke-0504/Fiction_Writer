## MODIFIED Requirements

### Requirement: Delivered writing context is distinguishable from selected sources

实际构建并派发写作模型请求时，诊断 SHALL 按 Run、适用的工具调用和请求 span 区分寻找来源、准备输入、缺失或预算原因、投影和最终派发；只基于实际送交传输层的内容记录类别、允许的模板标识或指纹、必需／可选计数及有界脱敏引用。不得把计划纳入、未派发页、被省略的原文或搜索命中记为已派发，派发也不证明模型采用。有效存在的来源不得因没有投影而标为空。主 Agent 已写好资料的直接提交没有生成子请求，不得生成子请求的预算或上下文派发证据。不得记录原始 System、提示、作者要求、文稿、摘录、工具输入输出及未经脱敏的引用。

#### Scenario: Distinguish prepared sources from actual chapter dispatch

- **WHEN** 写章选择数项材料，部分被裁减或请求派发前因预算失败；另一次普通请求直接提交主体 Markdown
- **THEN** 只在实际流式请求记录传输层收到的资料，未派发及直写均无生成子请求派发证据。材料和文本本身不进入日志

### Requirement: Story edit intent and completed book edits are diagnosable separately

后端 SHALL 能用已有的 Run 和调用关联区分已知的计划／方案、实际工具动作、单项成功或失败、现稿证据及业务结果，不需要登记或语义裁决事件解释直写。模型声明、计划、能力发现、已送达的 Skill、目录写入及 Run 正常结束不构成其它交付的证据。受管批次 SHALL 记录允许的结果类别和脱敏目标关联，可用实际提交事件与回执核对哪些项写入、哪些无需写入、哪些仍未完成。不为诊断而对每次作者输入添加意图分类器。

当明确更新相关资料以反映已写情节时，相关场景的提交与资料实际更新 SHALL 可各自核对；一方提交不得冒充另一方。诊断记录实际使用的安全类别、计数、脱敏关联和允许的修订引用，不保存作者措辞、搜索词、方案全文、剧情、提示或原始参数。原文核对通过稿件和正常受管读取完成。

#### Scenario: Audit a mixed batch with a committed note and a conflict

- **WHEN** 一份资料提交，另一项因当前修订不匹配而失败
- **THEN** 同一 Run 与调用可用实际提交及回执复核每项结果，冲突没有提交，无需范围裁决事件，诊断不含稿件

#### Scenario: A chapter catalog write is not a chapter or a synchronized note

- **WHEN** 计划或目录已提交，但正文未派发或写失败；另一次正文保存但关联说明调整未提交
- **THEN** 可分别核对目录、正文与资料的实写以及缺项，不把活动或目录改动算成其它目标的成果

### Requirement: Model request budget is traceable at dispatch

后台 SHALL 在最终请求体交给传输层时按现有关联记录模型能力来源、上下文窗口、声明或兜底的最大输出、实际请求用途、有限选档依据、最终输入估算和实发输出限额。选档依据与能力来源各自独立；不要求报告已移除的整书登记、指南门控或恢复阶段。预算阻塞且没有派发时不产生派发预算事件。适配器明确派发非思考设置时 SHALL 能核对此设置。记录不是远端确认、实际用量或模型有效上限。只允许有界数值、枚举与安全关联字段，不记录密钥、端点、请求响应原文、原生思考、工具内容或文稿。

#### Scenario: Trace the budget that was actually sent

- **WHEN** 普通主请求或长正文请求按配置约束调整预算后派发，另一个请求装不下必要输入而未派发
- **THEN** 实发 span 能核对实际输入估算、额度、能力来源和用途；未派发只留失败原因，不存在伪造的派发事件

### Requirement: Narrowed output-limit continuation is traceable without content

后台 SHALL 以同一 Run、逻辑轮或写章单元、适用工具调用及原／新请求 span，关联明确供应商触限、本地时限、实际恢复决策、派发和最终结果，区分主 Agent 请求、写章或其他工具请求。未实际恢复派发不得标作新请求。原请求和实际续接各自的额度、可用总时限及原因可由真正的派发和结束事件核对；坏 JSON、再次触限、重复无进展、撤销或冲突、取消保持各自分类，不依赖整书的登记或指引阶段。

在可观察时 SHALL 区分响应头、首事件、有效载荷推进及实际超时阶段，保留有限耗时、推理设置及计数。没有可观察的阶段就不推断。网页原文或摘录实际送达时 SHALL 能用不含原始链接或网页内容的来源标识核对；只携带可回读链接不计为原文送达。继续保留正文完整片段与正式提交的独立诊断。日志 SHALL 区分明确的供应商额度耗尽、限流、鉴权和传输失败；仅在有确切分类时记录，不保存原始响应、账户资料或凭据。评估、流推进或恢复派发都不证明写入；使用实际受管提交和回执验证。仅使用白名单内的类别、有界计数、耗时与安全关联，不记录原始请求、响应、参数、提示、思考或稿件。

#### Scenario: Distinguish original timeout from a provider stop on recovery

- **WHEN** 主请求进入成功流后到达本地总时限，后续使用新 span 实际派发的续接收到明确长度停止
- **THEN** 原 `timeout` 和后续 `output_limit` 分别可核对，也能识别无续接派发的对照；两次都未执行的工具不计为提交

#### Scenario: Trace a managed write after successful technical recovery

- **WHEN** 首个模型响应明确触限，有限续接返回完整工具调用并实际保存一个独立项
- **THEN** 原请求、续接预算、工具和新修订的提交可按相应关联核对，原截断候选没有执行。没有旧范围核验、控制参数上限或指南激活证据

#### Scenario: Observe progress signals without inferring provider behavior

- **WHEN** 一个可计时的请求返回头、事件及部分内容后超时，或已结算的大工具往返被裁减
- **THEN** 可按已观察的安全耗时和计数区分推进、时限、裁减和真正的派发，不把事件、字节或估算等同于供应商用量或稿件写入

### Requirement: Trace insertion validation and local prose patch outcomes without content

正文插入、定点补丁和资料短文修改 SHALL 用实际工具调用关联通常的参数解析、修订与唯一锚点的执行结果、取消、失败和正式提交。章生成的断流、触限和失效版本各自可辨。进入执行前的参数拒绝与进入工具后的修订、锚点、I/O 失败 SHALL 可区分；不要求记录已废弃的范围登记或强制语义审校，也不能将其缺席猜作失败。若可定位的稿后修改实际执行，只以该次调用和版本化回执判断结果，不以工作笔记或候选判成功。结构不改变时无正式提交。不得记录锚点原文、实际替换、正文、提示、原始参数、输出、内容衍生片段指纹或凭据。

#### Scenario: A stale revision is neither rejected JSON nor a semantic verdict

- **WHEN** 参数解析成功并进入工具，但目标稿件改版；另一次参数不符 schema 未进入工具
- **THEN** 日志区分版本冲突、参数拒绝和另一例实际提交，关联同一调用的现有安全诊断，不出现稿件文本或虚假审校事件

## REMOVED Requirements

### Requirement: Scope registration decisions are traceable without content

**Reason**: 写入前范围登记、引用文本匹配和登记核验模型不再执行。

**Migration**: 新调用按实际工具解析、执行及提交追溯，旧范围日志原样保留为历史，不要求新事件补记旧数据。

### Requirement: Trace whole-book total deadlines and bounded continuation without content

**Reason**: 不再为登记生效的整书设独立截止与恢复链。

**Migration**: 使用通用请求预算、触限和时限续接诊断，保留实际派发、投影、阶段和正式提交的区别。

### Requirement: Distinguish whole-book startup from a rejected control response

**Reason**: 不再存在登记前控制阶段、专用恢复参数门槛或目标激活。

**Migration**: 照常追踪已执行的工具、普通失败及实际新提交；区分只准备的产物、章节目录与正文，不从历史候选补造执行或完成。
