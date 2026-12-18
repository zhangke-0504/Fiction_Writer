## ADDED Requirements

### Requirement: Rebuild bounded manuscript views from saved files

工作区 SHALL 从当前作品的 Markdown 按需建立有界、可丢弃的目录、修订、引用和正文缓存。目录元数据、全文可读性和引用检查进度 SHALL 分别判断。索引缺失、损坏或被淘汰 MUST NOT 阻止作者打开、编辑和按原规则保存可用文档，也不得要求先完成整书索引或改写原稿。

#### Scenario: Open and save while the first scan is incomplete

- **WHEN** 未配置模型的作者首次打开只有 Markdown 的旧书，目录已有可用条目，整书扫描尚未完成
- **THEN** 作者可以选择、编辑和保存已有章节，目录和当前文档不等待其他普通正文的扫描
- **AND** 未检查的文档不视为无引用，不可读的条目得到局部提示，尚未读全的目录不作为删除依据

#### Scenario: Evict cached data while reading several large books

- **WHEN** 作者连续打开多部大书，近期正文超出字节预算，部分正文或引用数据已被回收
- **THEN** 缓存占用保持有界，仍能按需取得与直接读取一致的内容和诊断，缺失的依赖信息不用于放行提交
- **AND** 既有稿件、草稿、审阅和编辑时间不因淘汰而改变

### Requirement: Reuse only current manuscript revisions in the correct book

索引结果 SHALL 绑定后台实例、作品身份及位置、文档类型和稳定 ID，并在适用时绑定已核实的内容修订。应用 SHALL 拒绝读取期间发生变化、已失效或在新结果之后才返回的旧结果。文件时间、标题、路径相同或收到连续通知本身 MUST NOT 取代必要的磁盘核对。

#### Scenario: Discard a read that crosses a replacement

- **WHEN** 后台正在读取某章，受管保存或外部程序替换该章，旧扫描随后才结束
- **THEN** 旧结果不能覆盖新目录、正文、引用或错误，下一次有效核对以实际文件为准，即使文件大小和修改时间相同

#### Scenario: Invalidate the correct scope after a missed change

- **WHEN** 一批监听事件涉及两份文档，随后又发生无法定位的变更、监听失效、通知断序或后台重启
- **THEN** 两份文档的变更都得到核对，作用域无法确认时扩大核对并补齐缺失结果
- **AND** 聚焦或快照超前要求的新核对不会被尚未覆盖该变化的旧缓存抵消，当前正文与草稿按真实修订处理

#### Scenario: Keep copies and new locations isolated from late scans

- **WHEN** 旧扫描期间作品被复制、移入回收站并恢复，或永久删除后在相同路径重建
- **THEN** 新位置不接受旧扫描的结果或错误，已删除文档不会复活，副本与原书中 ID 相同的文档独立
- **AND** 复制和 TXT 导出仍核对一致的实际稿件，不发布旧缓存或草稿

#### Scenario: Read derived data for a saved revision

- **WHEN** 搜索、作品记忆或审阅请求某份稿件的已保存数据，缓存修订已过期，同时存在未保存草稿或生成预览
- **THEN** 只提供与请求范围和有效修订相符的数据，无法核实时沿用原读取或不可用结果
- **AND** 草稿、预览和过期内容不充当已保存的原文证据，取材范围与审阅归属保持不变

### Requirement: Limit ordinary body saves to the affected documents

对已有章节、主体说明、伏笔说明或作品简介，若可确认只改变单份正文且所需依据有效，自动与显式保存 SHALL 只收集目标及必要引用的依据。热索引下的普通对话修改 MUST NOT 读取、解码或解析无关正文，也不得为每次保存另排整书正文扫描。确定性错误 SHALL 按原规则返回。大纲、属性、结构变化、批次、AI 受管写入、关联撤回、附加守卫或无法证明等价的请求 SHALL 保留完整规划。

#### Scenario: Save one ordinary chapter in a warm thousand-chapter book

- **WHEN** 千章作品的目录、依赖和时间核对已就绪，作者仅修改第 537 章的一句对话，期间没有其他变化或独立恢复需求
- **THEN** 自动保存及同等的显式保存只为该章收集正文依据，暂存后真实复核并在提交后读回该章
- **AND** 包括随后由此引起的监听、诊断和时间核对在内，其余 999 章的正文读取和解析次数均为零，即使其正文缓存已淘汰

#### Scenario: Distinguish body saves from property changes

- **WHEN** 作者自动保存已有主体、伏笔或简介的普通正文，请求附带与磁盘不同的属性，随后又通过表单显式改名
- **THEN** 自动保存只提交正文并保留原属性，表单请求按完整规划处理，不夹带尚未提交的正文
- **AND** 普通显式正文保存与完整规划产生相同的 Markdown 字节和修订，显式清空、大小限制、自动暂缓和空白简介限制保持原有结果

#### Scenario: Preserve full planning for a structural change

- **WHEN** 大纲自动保存即将移除情节点，暂存期间外部编辑器为该情节点新增章节引用
- **THEN** 替换前重新核实关联，返回需手动处理，大纲和新增引用均不被自动改写
- **AND** 对排序、受管批量写入、审阅撤回或待审映射缺少等价依据的请求，保留相关守卫、占用、联动和分项结果

### Requirement: Preserve reference decisions during local planning

单份规划 SHALL 与同一磁盘基线下的完整规划使用相同的 Markdown 和结构化字段规则，按字段、目标类型和身份区分已有与新增无效引用，保留错误顺序及明细。仅凭文件存在、目录头部可读或缓存曾命中 MUST NOT 判断新增目标有效。

#### Scenario: Preserve an old broken link while rejecting a new one

- **WHEN** 作者改动已有断链的显示文字或重复同一正文链接，之后又在正文新增一条只曾在属性中出现的无效引用
- **THEN** 首次编辑不因旧断链被拒绝，新增正文引用按新错误报告，拒绝该次提交且不改写其他文档

#### Scenario: Resolve only the necessary targets

- **WHEN** 作者新增到某主体的链接，目录中看似有该文件，但实际 ID 不匹配、全文不可解析或文件已经消失
- **THEN** 核实必要目标，按完整规划给出相同的无效引用结果，不能以目录命中直接放行
- **AND** 恢复可读且身份正确的目标后，新增有效链接可正常保存，删除链接不改写被引用文件

### Requirement: Advance indexed state only from actual commit results

两种规划 SHALL 共享同书写入顺序、既有前台读取边界、替换前目标全文修订或缺失检查、审阅与实际读回。仅可在正式执行前退回完整规划。系统 SHALL 按实际提交项更新或失效索引，分开记录本次提交修订与磁盘当前版本。索引失败 MUST NOT 引起重放、错误的成功通知、已提交项丢失或提前清除草稿。

#### Scenario: Preserve a conflicting target despite a warm cache

- **WHEN** 新内容已暂存，外部程序只修改原文件属性、删除目标或先创建预期缺失的同路径文件
- **THEN** 替换前检查真实文件，冲突项保留外部内容或缺失状态，清理临时文件，不产生该项成功修订或提交通知，未确认文字仍可复制

#### Scenario: Track the committed prefix without replay

- **WHEN** 批次中第一项成功改变稿件，下一项冲突，或已提交项的索引更新失败
- **THEN** 只按实际结果更新回执、通知、待审状态和编辑时间，未提交项不推进修订，已提交项不再次执行
- **AND** 无法更新的索引从实际文件恢复，失败或未执行项不以计划内容进入索引

#### Scenario: Observe a second replacement before readback

- **WHEN** 受管替换刚成功，外部程序又覆盖目标，随后才取得路径指纹并完成保存读回
- **THEN** 本次回执保留实际提交的修订，该修订不与外部文件指纹配对作为当前版本
- **AND** 核对能发现外部修改，作者的最新输入与原基线保留，不显示已保存或自动覆盖外部文件

#### Scenario: Keep editing while a local plan is executing

- **WHEN** 第一章自动保存在实际替换前暂停，作者继续输入并切到第二章，随后发起退出
- **THEN** 无关的第二章前台读取可继续，同目标和确认读回仍受保护。已排队的结构操作或显式保存不会因单份规划放宽等待边界
- **AND** 旧提交只核对自己的快照，后续输入及待审范围保留，未解决的保存不能静默退出

### Requirement: Refresh file diagnostics from changed dependencies

工作区 SHALL 只重算可确定受影响的文档和依赖，保留指向缺失目标的来源。影响范围无法确认时 SHALL 通过可取消的延后扫描补齐，完成后与直接扫描得到一致的局部错误、断链和重复情节点诊断。未完成、取消或过期的结果 MUST NOT 宣告全书正常或覆盖有效结果。

#### Scenario: Repair a broken link without an independent watcher event

- **WHEN** 作者从正文中移除最后一处断链并自动保存，已匹配的本地提交通知未触发整套刷新，独立监听事件尚未到达
- **THEN** 当前文档的旧断链提示得到清除，无关文档的提示保留，普通切章不触发全书重算

#### Scenario: Restore a missing or unreadable target

- **WHEN** 外部操作使一个被多份文档引用的目标消失、改 ID 或变得不可读，随后按原身份恢复可读
- **THEN** 相关来源先显示断链，恢复后清除已修复的错误，重复目标按原规则去重，未改的无关正文无需重读

#### Scenario: Reconcile changed and duplicate beats

- **WHEN** 大纲中的情节点经历新增、重复、移除和恢复，期间旧诊断被取代或部分反向依赖已淘汰
- **THEN** 正确更新重复 ID 和章节、伏笔字段的关联错误，覆盖不足时补扫，迟到的旧结果不能恢复已消失的错误
- **AND** 补扫期间目录和正文保持可操作，取消后不妨碍有效提交

### Requirement: Reuse verified file facts for library time reconciliation

书库 SHALL 在确认文件清单、修订和核对范围有效时复用相同的读取结果，并沿用实际稿件变化的时间规则。目录枚举失败、局部解析失败或尚未检查的文件 MUST NOT 被当作已删除。时间记录缺失、损坏或写入失败不得阻止可读作品打开或改变已完成的提交结果。

#### Scenario: Avoid counting a managed save twice

- **WHEN** 一次保存改变了正文，随后收到重复通知，文件仅被触碰时间戳，又发生同内容保存及非稿件文件变化
- **THEN** 只为实际变化更新一次编辑时间，已核实且适用的清单和修订可复用，其他作品的时间保持不变

#### Scenario: Recover a missing or damaged history

- **WHEN** 旧书缺少有效历史记录，或稿件提交后历史文件写入失败
- **THEN** 旧书仍可打开，历史恢复时按已有文件和已确认的变更核对时间，不把读取时刻当成编辑时间，也不重放稿件写入

#### Scenario: Reconcile an external change after a failed scan

- **WHEN** 已有有效历史记录的作品在应用关闭期间被外部删除一章，重启后首次枚举失败，随后完整核对成功
- **THEN** 失败扫描不产生虚假删除或编辑时间，成功核对后识别实际删除并更新排序，后续重复通知不再次计时
