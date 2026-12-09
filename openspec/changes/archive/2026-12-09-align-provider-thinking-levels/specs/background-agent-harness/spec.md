## ADDED Requirements

### Requirement: Resolve model-specific thinking capabilities for built-in profiles

Writer SHALL 根据内置供应商标识、模型 ID、规范化 API 路由和生效协议共同确定思考选项及其原生映射。选项 SHALL 对应该组合支持的不同有效设置。可显式关闭、仅可开关及必须思考的模型 SHALL 分别反映其能力。多个兼容别名到达同一原生设置时 SHALL 提供一个选项。能力未知或无法确认映射时，SHALL 使用模型默认选项并省略未确认的思考控制字段。

适用的官方 DeepSeek 配置 SHALL 复用保存时已有的模型列表查询，从匹配模型读取可信的 `effort.supported_levels` 与 `effort.default_level`。模型目录缺少可用声明时 SHALL 使用已核对的本地能力或模型默认选项。思考档位声明与额度独立验证。发送时 SHALL 使用已解析的配置和能力，无需联网发现。

#### Scenario: Select and dispatch declared DeepSeek Messages options

- **WHEN** 官方 DeepSeek 模型列表为所选 Messages 模型声明 `low`、`high`、`max`，默认 `high`，作者分别选择三个档位发送
- **THEN** 界面标明默认的 `high`，这三项依次派发 `thinking.type` 为 `enabled` 和对应的 `output_config.effort`。枚举别名不增加重复选项

#### Scenario: Use defaults for an unrecognized route or model

- **WHEN** 内置配置出现未收录的模型 ID，或同名模型改用能力未知的地址或协议
- **THEN** Harness 显示「使用模型默认值」，且省略未经确认的思考控制字段

#### Scenario: Offer only supported controls on a built-in route

- **WHEN** 一个已知模型只支持开启和关闭，另一个同供应商型号要求思考始终开启
- **THEN** 前者只提供有证据支持的开关，后者的选项中没有关闭。每个选项使用对应型号的原生字段

### Requirement: Apply the selected thinking option throughout a built-in Harness run

内置配置的 Harness Run SHALL 使用启动时固定的作者思考选项构造主请求、正文直写、工具结果续接、读回、范围核验等控制请求，以及符合既有资格的恢复和补派。适配器 SHALL 发送该选项对应的字段和值，同时保留协议要求的原生思考状态和工具结果配对。系统 MUST NOT 按请求用途或失败状态自动降档或关闭思考。作者在支持的模型上显式选择关闭时，适配器 SHALL 发送对应设置。原有工具可用性、调度、预算、时限、重试和恢复语义继续适用。

#### Scenario: Continue a maximum-effort DeepSeek run through tool use and recovery

- **WHEN** DeepSeek Messages Run 选择最高支持档位，实际发生章节读回和符合既有资格的主请求恢复
- **THEN** 主请求、读回、恢复及后续工具往返以同一档位派发，原生思考与工具结果仍正确配对。失败的工具批次零执行

#### Scenario: Keep the selected level after a long-chapter output stop

- **WHEN** 以最高支持档位生成长章时，供应商报告输出上限，Writer 按现有章节补派和拆分逻辑继续
- **THEN** 后续实际派发仍使用作者所选档位及对应思考字段，原有补派条件、次数、预算和失败语义保持不变

#### Scenario: Report a provider rejection without silently lowering effort

- **WHEN** 供应商拒绝所选最高档位或其映射字段
- **THEN** Harness 按现有错误处理报告真实失败。如有符合现有资格的补派，仍使用作者选项

#### Scenario: Continue staged 50-chapter delivery after a normal Run end

- **WHEN** DeepSeek Messages 最高档位 Run 已依次保存大纲、主体、伏笔或目录的一部分后正常结束，但尚未完成 50 章正文
- **THEN** 这属于可继续的阶段性结束；作者可在同一 Session 明确发送“继续”，后续 Run 沿用同一 DeepSeek 配置与最高思考档，从已提交成果接着处理，不重发初始任务
- **AND** 完整交付需要阶段提交顺序完整、目录为第 1–50 章且 50 章当前非空正文均匹配实际写入回执；作者明确批准提前结束在线流程验收时，单独记录已验证的流程和实际交付，不计为完整交付

## MODIFIED Requirements

### Requirement: Global panel, directory-bound sessions and run options

应用 SHALL 只在小说编辑页提供「AI」侧栏入口和 `Ctrl+Alt+I`。侧栏顶部 SHALL 将历史、新建 `+` 和关闭控件放在右侧，并移除「本地协作」「Harness」标题及历史页内的重复新建按钮。侧栏及关闭控件 SHALL 提供使用「AI」命名的无障碍名称。

侧栏 SHALL 只查询、创建、切换和删除当前 `bookId` 对应的 Session，小说同名时按 ID 区分。打开侧栏时，SHALL 基于当前小说成功加载的完整会话列表判断是否为空。空历史 SHALL 直接显示「新会话」和输入区。已有历史且尚未选择视图时 SHALL 显示会话历史。关闭侧栏前正在查看的当前小说会话 SHALL 可在重新打开时恢复。历史搜索 SHALL 只按会话名称做归一化子串匹配，搜索框 SHALL 显示「按会话名称查找」。零匹配 SHALL 留在历史视图并显示「没有匹配的会话」。

打开空历史的侧栏和点击顶部 `+` SHALL 使用同一个新会话输入界面。提交首条消息时 SHALL 创建持久化 Session 并用其 ID 启动本轮。创建成功但启动被拒绝时 SHALL 保留输入、参考文件和已取得的会话 ID，允许向同一会话重试。小说 Session SHALL 固定绑定创建时的作品 ID，后台 SHALL 从当前书库解析该作品的实际工作目录。运行、工具和移入回收站时的运行清理 SHALL 使用同一个实际目录。普通目录 Session SHALL 固定绑定创建时的绝对目录。待删恢复和旧会话清理由会话生命周期规则处理。回收站中的小说 Session SHALL 保留历史，在发起运行时报告作品不可用；恢复小说后可按原 Session ID 重新打开会话，不自动发起运行。其余作品不可用的小说 Session SHALL 保留可读历史和既有缺失标记，并在发起运行时报告作品不可用。书库完成小说永久清理后 SHALL 移除该小说的会话。离开编辑页 SHALL 关闭侧栏，已开始的运行由后台继续持有。旧普通目录 Session SHALL 保留后端存储。标题 SHALL 源于该 Session 第一条已保存的非空作者消息，规整并限定显示长度，后续消息不改名。

发送前 SHALL 支持选择已配置模型、该配置适用的思考选项及参考文件。内置配置 SHALL 按模型能力展示已确认可用的选项。首次选择该配置或切换后原选项不适用时，SHALL 选择已声明的默认档位。默认档位未知或能力不可调节时，SHALL 提供「使用模型默认值」。自定义配置 SHALL 沿用 `low`／`medium`／`high` 选择、默认 `high` 及无法映射时的现有提示。已接受的 Run SHALL 固定所选模型配置、思考选项、能力映射、目录及附件。Harness SHALL 以同一个自然语言发送入口处理讨论和任务。界面及发送请求 MUST NOT 要求对话、单章、整书或继续工作流的模式参数。选中章节如传入，只作为该绑定作品的当前上下文。

#### Scenario: Open the Harness only for the current editor

- **WHEN** 用户在书库或设置页按快捷键，或从一本书的编辑页切到另一本同名小说的编辑页再打开侧栏
- **THEN** 书库和设置页都不打开侧栏，新侧栏仅使用当前小说的 Session，旧书的运行继续

#### Scenario: Open the sidebar while session history is loading

- **WHEN** 用户打开侧栏时，当前小说的首份会话快照尚未返回
- **THEN** 侧栏在等待时显示加载状态，收到快照后按完整会话列表打开历史或新会话，读取失败时显示错误

#### Scenario: Start typing in a novel with empty history

- **WHEN** 用户用「AI」或快捷键打开没有已保存会话的小说侧栏
- **THEN** 可直接看到「新会话」的输入区。作者可以主动浏览空历史。未发送便关闭和重新打开时，历史仍为空，重新打开后可直接输入。未配置模型时，输入区提供模型设置入口

#### Scenario: Create a session on its first send

- **WHEN** 用户在已有历史的小说中点击顶部 `+`，完成输入并发送首条消息
- **THEN** 显示与空历史默认打开时相同的新会话界面。发送前历史保持原条目，发送时为当前小说创建一条会话并用该会话启动本轮

#### Scenario: Retry a rejected first send

- **WHEN** 首次发送已创建会话并取得 ID，但启动被拒绝，作者修正问题后再次发送
- **THEN** 侧栏保留输入及参考文件、显示启动错误，并使用已取得的会话 ID 重试

#### Scenario: Search current novel history by session name

- **WHEN** 当前小说有会话，用户先输入匹配会话名称的片段，再输入仅出现在会话目录中的片段
- **THEN** 第一次显示名称匹配的会话，第二次在历史页显示「没有匹配的会话」

#### Scenario: Name sessions from the first author input

- **WHEN** 用户在同一本书开启两个 Session，发送不同的首条消息，随后继续对话或重启应用
- **THEN** 两者显示可区分的首条作者输入标题，不使用共同的书名或之后的消息重命名，旧 Session 也能按历史推导标题

#### Scenario: Select a provider, effort and referenced file

- **WHEN** 用户在侧栏中用某条模型配置开始一轮，附加一份有效的本地文件，再在运行中切换页面和配置选择
- **THEN** 本轮只按发起时的配置、思考选项及其映射、工作目录和附件运行，后一轮才应用新选择。缺失的当次所选文件等既有选择错误仍在发送前报告；有效的本地文本仅超过内联正文大小时，作为引用接受，不因此拒绝发送

#### Scenario: Discuss a book without writing any files

- **WHEN** 用户在绑定小说的侧栏发送「先聊聊怎么把《奥德赛》改编成十章小说，别写文件」
- **THEN** 不需要选择对话模式。Agent 提供建议，不执行写入，不启动整书生成

#### Scenario: Resume a novel session after relocating its book

- **WHEN** 原小说和旧会话历史复制到新数据目录，且旧会话记录仍指向旧书库
- **THEN** 继续同一 Session 时保留原作品 ID、会话 ID 和消息，运行与工具使用当前书库的作品目录作为工作目录，即使旧目录依然存在

#### Scenario: Preserve ordinary and unavailable session bindings

- **WHEN** 新目录加载无作品 ID 的普通目录会话，或加载作品暂不可用且不满足启动清理条件的小说会话
- **THEN** 普通目录会话仍使用原绝对路径。小说会话的历史可读，企图继续运行时报告作品不可用，即使旧路径依然存在

#### Scenario: Move and permanently purge a relocated book with an active session

- **WHEN** 一个已搬迁的小说 Session 正在运行，用户从当前书库删除对应作品，之后在回收站确认清理
- **THEN** 系统先停止该作品的活跃运行并将作品移入回收站，保留所有关联会话及其历史
- **AND** 确认清理后，系统按作品 ID 硬删除关联会话，包括仍记录搬迁前工作目录的会话，再删除回收站中的作品目录，不删除搬迁前的目录

#### Scenario: Switch between models with different thinking options

- **WHEN** 作者从支持 `max` 的内置配置切换到另一个只支持关闭和启用的模型，或切换到能力未知的配置
- **THEN** 选择器更新为新配置可用的选项，同时选中已声明的默认项或「使用模型默认值」

### Requirement: Recover an explicit main-agent output limit through bounded steps

绑定作品的主请求收到明确供应商 `output_limit`，或已进入成功流后触及适用的明确本地总时限时，若该逻辑轮尚未执行工具、Run 未取消、存在可装入的有效上下文且仍有派发额度，Harness SHALL 支持在同一逻辑轮从最后有效状态实际续接一次。两类恢复和 Messages 坏参数重取共享一次应用层续接机会；连接补发使用同轮既有剩余额度。窗口更换不重新赋予机会。已核对无待办时不得多派发。

不完整终止的整批工具 SHALL 不执行，即使暂态调用看似完整。失败输出及原生参数不得放入后续模型历史、正式正文或持久对话。续接使用新请求身份，保留本轮作者指令、必要资料、原生协议配对与已发生的提交，视预算压缩旧的已结算往返。新响应完整结束后 SHALL 适用通常的工具声明、参数和实际执行条件，不因恢复额外限制为某个阶段、指定动作、单调用或输出额度的固定参数比例。Agent 选择处理较小单元或其他可推进工作，不改变原交付目标。再次失败、无额度、上下文不可用或取消时 SHALL 有界结束，保留稿件和真实分类，不执行或重放失败请求的工具。

对包含大量可重新获取的网页结果的请求，续接 SHALL 优先减少历史网页原文、保留可核对的来源指针与最近相关摘录，给出按小步继续的提示。内置配置的续接及后续主请求 SHALL 沿用当前 Run 固定的作者思考选项，并保持该协议有效的原生工具和思考状态。现有输出额度、重试及续接机会上限继续适用。

#### Scenario: A full write follows a length stop after several web reads

- **WHEN** 主 Agent 已读多个网页，下一轮明确触限，随后续接返回完整的普通写入调用
- **THEN** 续接保留作者指令、可引用来源及完整的工具配对，减少旧页面正文，并在内置配置上沿用作者选项。截断的旧调用不执行，合法新调用照常执行

#### Scenario: A complete normal tool call follows a length stop

- **WHEN** 主 Agent 收到明确长度停止，随后在本轮正常续接中返回符合常规合同的写入调用，其参数超过旧控制预算的八分之一
- **THEN** 原截断批次零执行；新调用适用普通参数和写入条件，不因额外恢复规则拒绝，并可通过真实提交验证

#### Scenario: Distinguish local timeout from recovery failure and cancellation

- **WHEN** 正常流到达本地总时限，后续一次实际续接又失败；或停止发生在续接前或中
- **THEN** 终态和诊断分别保留原超时与续接的真实结果，不转换成登记失败，不额外补派，不丢弃先前提交

#### Scenario: An executed tool failure remains a normal tool result

- **WHEN** 完整合法的主请求所调用的工具已有执行结果，而工具因冲突或子请求超时未写入
- **THEN** 结果归到实际调用并交还同一 Agent，不把它当作主请求未执行工具而重新播放批次

#### Scenario: Recover later work after observed progress

- **WHEN** 触限后的拆分动作产生可核对进展，后续的独立工作在同一 Run 再次触限，而且存在更小动作
- **THEN** 系统再次从新的进展点拆小，先前小动作的结果和已提交稿件不被重做

#### Scenario: Repeated output limits or mixed failures do not chain attempts

- **WHEN** 同一逻辑轮先后遇到坏 JSON 和输出触限，或续接再次触限
- **THEN** 已派发的应用层恢复最多一次，报告实际终态并保留原有成功提交
