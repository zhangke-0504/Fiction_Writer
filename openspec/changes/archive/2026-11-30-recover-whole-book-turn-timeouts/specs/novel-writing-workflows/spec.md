## ADDED Requirements

### Requirement: Reuse verified whole-book progress after a regular agent timeout

进入整书主 Agent 的有界超时续接时，下一动作 SHALL 从当前有效整书范围、完整目标、最新现稿、实际送达证据和确认过的提交回执选择，并沿用既有整书逐项规划与执行要求。活跃目标下 SHALL 只推进尚未完成的一项必要动作；若尚未激活，SHALL 只提供现有逐项规则支持的定向核查或原完整目标的激活动作。已提交且仍有效的文档、已有正文及目标中不需重做的目录 MUST NOT 重复写入。目标范围、章序、版本、锚点、取消和实际提交核对保持不变。只凭目录或大纲不算已有正文，单步成功不算整书完成。

#### Scenario: Resume from a saved outline and partial catalog

- **WHEN** 一次整书 Run 已保存大纲和部分章节目录，随后的主 Agent 请求超时，而完整目标尚未交付
- **THEN** 合资格续接复用现稿与回执，按最新进度选一个未完成动作；不重新建书、不覆写已保存成果、不改变总章数，且不把已保存的目录项计为完成正文

#### Scenario: Keep delivered read evidence after proactive history reduction

- **WHEN** 常规整书请求瘦身移除了旧完整往返，而下一动作仍依赖已读同版范围，或目标文件已被作者改为新版本
- **THEN** 已经送达的同版阅读事实继续有效，只有当前动作必要的原文和证据仍随请求保留或按原有工具规则定向读取；旧版、压缩摘要、搜索结果和未送达的页不得充当新版已读依据或写入授权

### Requirement: Start an explicit whole-book continuation from the saved session goal

同一作品、同一会话有可续接的未完成整书目标时，Harness SHALL 把根据保存状态得到的 `novel.resume` 候选及有关作者证据优先交给同一主 Agent。明确承接原目标的简短自然语言及同义表达 SHALL 支持续跑，不要求固定用语、工具名或重述原任务。主 Agent SHALL 依据本轮指令和会话语境判断候选适用性；当指向明确时，先发起原目标的登记和核验。Harness SHALL 提供无参数的已保存目标选择，选中后将宿主保存的候选交给现有 `book_task_scope` 登记逻辑，不通过再次分页翻读大纲或盘点目录推断任务范围。保存目标本身、候选、旧助手声称及指南 MUST NOT 视为当前写入授权，也不自动替代同一主 Agent 的意图判断。

登记通过后 SHALL 沿用既有指南送达与激活步骤，按最新现稿和回执推进，不缩小原目标、不重做有效成果。作者只读、只讨论、只续办局部事项，或存在不能消解的竞争目标、没有同书可用目标或核验拒绝时，MUST NOT 自动登记或激活旧整书目标，亦不得用逐章写入绕过整书状态。确实需要澄清时 SHALL 指出所缺的指代，不要求已明确的作者再确认。

#### Scenario: Continue without reconstructing an already recorded whole-book goal

- **WHEN** 同一会话从一项中断且仍未完成的整书任务恢复，原目标与大纲已保存，作者发出「继续」或同义指令，语境没有竞争待办且现有范围核验通过
- **THEN** 在不为登记再分页回读大纲的情况下成功登记 `novel.resume`；随后实际送达整书指南、激活原目标并按适用的 `long-writing` 与 600 秒策略派发，推进一项未完成动作并保留原大纲和目标范围

#### Scenario: Saved whole-book history does not take over an unrelated request

- **WHEN** 作者只要求检查大纲、明确续办局部事项、无法消解「继续」究竟指整书还是竞争待办，或既有核验拒绝候选
- **THEN** 依据本轮指令沿用原只读或局部路径，或指出待澄清／被拒的实际原因；不凭旧目标执行整书写入或使用其长写预算
