## ADDED Requirements

### Requirement: Read author attachments on demand by session reference

主 Agent SHALL 能按当前会话已保存的作者附件 ID 发现并按需读取 UTF-8 文本的有界原文页，支持按位置翻页或以字面词定位相关选段。结果 SHALL 区分实际原文、可回读的选段引用、下一位置以及真正读到末尾；尚未查完时不报告全文无匹配。选段引用 SHALL 标识实际返回的完整字符范围及该段指纹，不以显示名或搜索预览替代原文。读取 SHALL 支持既有的取消行为，不要求一次加载、发送或持久化整份大附件。

解析 SHALL 使用原作者消息上的同会话引用，独立于模型历史投影；当前会话以外的 ID 或本机路径不能代替该引用。原文件不可读或旧选段已变化时 SHALL 返回可识别的取材结果，不默默采用同名文件或把新片段冒充为旧片段。附件原文、查询词及原路径不写入诊断。新增能力 MUST NOT 改变历史压缩、模型派发或写作调度的通用策略，不因旧附件存在、加载 Skill 或打开会话而自动读取。

#### Scenario: Locate an excerpt well beyond the inline region of a large text

- **WHEN** 作者明确以一份超过内联额度的 UTF-8 文件为参考，所需原文在文件后部
- **THEN** 只读工具可凭附件 ID 和位置或查询返回真实选段及可继续的位置，UTF-8 多字节字符与选段范围一致；未搜索完时可续查，不把文件全文放进模型请求或持久会话

#### Scenario: Resolve the original attachment after old tool turns are removed

- **WHEN** 同一会话有两个同名附件，相关的旧工具往返已从出站上下文移除，作者仍在使用其中一个来源
- **THEN** 按原作者消息的 ID 找到并定向读取正确文件；不依赖旧工具文本，也不按最新或同名附件替换

#### Scenario: Report an unavailable or changed excerpt without substituting another source

- **WHEN** Agent 取用的附件已移走、删除，或原指定范围的文字已改变
- **THEN** 工具区分原引用不可用或选段已变化，不返回代替文本冒充该原文；未选择该来源的会话操作照常运行
