## ADDED Requirements

### Requirement: Load conversation content only for the requested view

应用 SHALL 独立取得当前作品的会话摘要、选中会话的消息和编辑区需要的运行状态。正常读取书库、设置或会话列表 MUST NOT 传输无关聊天正文。首次取得完整摘要前 SHALL 保留加载或失败状态。摘要 SHALL 足以按原规则展示和检索会话、区分空历史与尚未选中的已有历史。

#### Scenario: Open a list with empty and named sessions

- **WHEN** 作者打开包含多个会话的作品侧栏，首份摘要延迟或失败，重试后返回一个空会话和一个首条作者消息恰为「新会话」的会话
- **THEN** 等待和失败期间不误判为空历史，成功后能按既有标题、语言、顺序和运行状态显示完整列表，仅按归一化名称搜索
- **AND** 选择一项时只加载该会话的对话，另一项的状态变化仍能更新对应摘要

#### Scenario: Leave a conversation while its history is loading

- **WHEN** 作者快速换会话、切到同名的另一本书再进入设置，旧历史和错误最后到达
- **THEN** 迟到结果不能改变新选择、混入另一会话或打开侧栏，设置页不为后续流式通知拉取聊天正文，后台运行继续

### Requirement: Update visible conversation elements without reprocessing hidden history

侧栏关闭期间，应用 MUST NOT 因运行变化反复排序隐藏列表、重组历史工具活动或解析隐藏的聊天 Markdown。重新打开 SHALL 保留本次应用中当前书的会话或列表选择、未发送的输入、附件、模型偏好及阅读位置。连续流式更新 SHALL 复用未变化的已完成消息和分组，保持回复排版、工具活动顺序和滚动行为。

#### Scenario: Hide a draft and keep editing during concurrent runs

- **WHEN** 同书两个 Session 和另一书的 Run 同时输出，作者带着未发送文字与附件关闭侧栏，在另一章继续输入和保存
- **THEN** 隐藏聊天的排序、分组和 Markdown 解析均无新增工作，活跃状态、当前文档待审、占用及相关提交继续更新
- **AND** 重新打开能看到原选择和输入状态，首发被拒时已创建的会话 ID 仍可用于重试

#### Scenario: Follow the end or continue reading older activity

- **WHEN** 连续工具调用产生开始和结果，随后回答分片补齐 Markdown 表格和段内换行，作者已展开旧工具组并向上阅读
- **THEN** 仅变化的工具组和回复随内容更新，旧组保持展开和原有顺序，阅读位置不被拉到底部
- **AND** 作者返回末尾后继续跟随，已保存回复与流式回复最终一致且只显示一次

### Requirement: Apply versioned runtime changes once at a known history boundary

使用增量协议且订阅基线连续时，后台 SHALL 仅为所需视图提供变化内容及必要的标识和状态，MUST NOT 重复克隆或传输已确认的历史正文。历史 SHALL 有明确的消息边界及对应的实时状态。增量 SHALL 标识来源、适用范围、基线和结果版本，按身份和版本衔接，MUST NOT 按文字相似度去重。合并 SHALL 保留追加顺序和清空、替换、正式消息、错误、取消、删除及终态的效果。

#### Scenario: Keep steady traffic independent of accumulated messages

- **WHEN** 在 1、10 和 100 个会话的作品中分别建立有效基线，增加已确认历史数量后按相同脚本输出相同新片段与进度
- **THEN** 排除首次载入、主动请求和必要恢复，每组在正常增量路径均无全书历史快照、无已确认历史正文重传或重复克隆，顺序和最终状态与同一时点的完整快照一致

#### Scenario: Finish a run while its history is in flight

- **WHEN** 选中会话的历史尚未返回，后台提交正式回复并结束，一条消息同时出现于历史和后续更新，另有两条文字相同但身份不同的消息
- **THEN** 先前与新增消息各按原顺序出现一次，两个独立消息均保留，已结算的流不再显示，其他会话持续输出不阻止本次历史就绪

#### Scenario: Reset a reply and reject late fragments

- **WHEN** 同一 Run 的回答清空重试，随后追加或替换、进度更新、正式消息和终态相邻到达，旧流片段最后到达
- **THEN** 旧内容不会接到新回答，进度可合并到最新值，最终结果、工具活动和错误均与后台一致
- **AND** 持久化失败、取消或中断不显示为成功，新一轮运行不接受旧 Run 的片段

### Requirement: Recover scoped views without losing global changes

应用 SHALL 独立跟踪同一后台实例的全局通知顺序和各视图已经应用的版本。缺失、乱序或基线不符时 SHALL 停止拼接并取得可核对的状态。后台来源改变、全局断档、快照超前或全局事件超出保留范围时 SHALL 同时恢复运行与工作区。协议不兼容或无法接续时 SHALL 能退回完整快照。恢复 MUST NOT 重启任务、重放工具、提交或撤回。

#### Scenario: Notice a missed file change through another book

- **WHEN** 当前作品的一次文件提交推送丢失，下一条带号通知来自未订阅正文的另一作品，或新的运行视图游标先越过该提交
- **THEN** 无需切页或聚焦即可核对当前目录、所需文档、待审、运行和匹配预览，已修改的草稿保持冲突保护
- **AND** 连续且可确定属于其他作品的通知照常消费，单独收到它不触发当前作品的文件回读

#### Scenario: Recover a discarded or out-of-order delta

- **WHEN** 全局通知连续但选中会话的变化缺段、倒序、重复，或慢消费者已超出近期增量的保留范围
- **THEN** 跳过已确认版本，无法连续应用时重取可信基线，最终消息、状态与完整快照一致，独立的保存确认仍能完成

#### Scenario: Reconcile the last change without another push

- **WHEN** 摘要游标越过尚未送达的最后一条运行通知，之后没有新事件，或回退快照恰好遇到终态持久化暂停后失败
- **THEN** 所选历史、预览和待审主动追平，本次失败不会短暂显示为已确认成功，摘要游标不能代替其他视图的已应用版本

#### Scenario: Reconnect or return after the backend changes

- **WHEN** 前端重载时原 Run 仍在运行，随后后台重启且旧实例的高序号结果晚于新实例返回，或对端只支持完整快照
- **THEN** 前端可接回仍在执行的原 Run，来源切换后仅采用新实例的有效事实，未完成的旧运行标为中断，不再显示旧预览，历史和已落盘改动无需重新执行

### Requirement: Track the current chapter preview independently of chat selection

应用 SHALL 独立于侧栏选择和可见性接续匹配当前作品、章节、Run 及基线修订的预览，保持章中插入、替换和清空的原文语义。作者草稿、修订改变、停止或终态使预览失效时，迟到更新 MUST NOT 恢复它。预览 MUST NOT 作为稿件、保存确认、待审提交或已读证据。

#### Scenario: Switch between two streaming chapters during an insertion

- **WHEN** 同书两个 Run 分别在甲章中间插入和为乙章生成正文，侧栏关闭或选中另一会话，作者切章并在源码、分屏和预览间切换
- **THEN** 每章只显示适用的只读未保存内容，甲章原尾段恰好保留一次，一章清空重试不清除另一章的有效预览

#### Scenario: Stop or replace a preview while a draft exists

- **WHEN** 作者已有草稿、外部程序替换基线或生成已停止，迟到片段仍抵达
- **THEN** 旧预览不会覆盖草稿、重新进入生成状态或触发保存，实际提交后仍按磁盘读回及冲突规则显示

### Requirement: Preserve session ownership during deferred recovery

后台 SHALL 在依赖会话的操作前取得可靠的归属、运行和所需历史，保留旧日志最后有效记录、断尾容错和未完成 Run 的中断语义。尚未加载或无法读取的记录 MUST NOT 被作为会话不存在、可清理审阅或可抢占文档的依据。

#### Scenario: Restore a legacy session before its first dependent action

- **WHEN** 旧日志带有不完整尾行、未结束的 Run、附件和已确认回执，作者在后台恢复期间请求查看或继续该会话
- **THEN** 会话仍绑定原作品，标题与历史按有效记录恢复，原 Run 标为中断，历史中的附件、检查点及回执按既有规则可用，只有明确的新请求才能继续运行

#### Scenario: Delete a session during a delayed history read

- **WHEN** 待清理作品的会话归属暂不能确认，或选择的会话在旧历史读取结束前已硬删除
- **THEN** 前者保留必要记录和重试机会，后者的迟到结果不重建会话、待审或占用，其他作品历史不受影响

### Requirement: Bound the manuscript text retained during search

全文检索 SHALL 限制同时持有的正文和派生数据，复用可核实的同版计算，保持两种查询各自的范围、顺序、分页、覆盖状态和派发证据。分批和缓存淘汰 MUST NOT 缩小请求范围或拼接不同修订。未完成或已取消的扫描 MUST NOT 把未读范围报告为无命中。

#### Scenario: Compare legacy and scoped pages across many chapters

- **WHEN** 对同一批含重叠词、密集命中、补充平面字符和无命中长章的稿件，分别执行旧单词查询和多词章号范围查询，连续翻页并缩小派发预算
- **THEN** 单词查询按原文档顺序返回定位预览，范围查询按各文档轮次和目录顺序返回归并命中，章命中分布、UTF-16 定位、逐字摘录与直接检索一致
- **AND** 续页从实际派发位置继续，定位预览与被裁掉的原文不算已读，增加文档数不要求同时保留全部正文

#### Scenario: Revisit changed or unreadable sources

- **WHEN** 深页取材期间原先零命中或不在当前页的章节被替换、重排、删除或无法读取，或用户在扫描中停止
- **THEN** 仅使用可核实的版本，保持可区分的未读范围、不完整结果或取消状态，已经失效的检索覆盖不冒充当前证据
