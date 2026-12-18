## ADDED Requirements

### Requirement: Make the library usable independently of unrelated conversation recovery

应用 SHALL 在作品位置、待发布和待清理状态可可靠判断且文件变化能被核对后，提供可信的书库和可安全进行的目录、正文读取。与这些读取无关的会话历史扫描、AI 模块和显示准备 MUST NOT 阻塞首份可用结果。依赖会话归属、审阅映射、占用或删除恢复的操作 SHALL 继续等待对应的可靠状态。

#### Scenario: Read a book while unrelated session recovery is paused

- **WHEN** 未配置模型的应用正在启动，另一书的大量会话正文恢复被暂停，当前书已确认处于可用位置
- **THEN** 书库能列出真实作品，作者能打开该书、选择章节并编辑，读取切换后可取消，聚焦与首开期间的外部修改仍被核对
- **AND** 早期输入和保存需求保留最新草稿及修订，涉及待审映射的保存按恢复后的可靠状态处理，不会跳过确认或丢失润色范围

#### Scenario: Keep pending publications and deletions isolated on startup

- **WHEN** 存在未完成的副本、TXT 发布或来自个人书库及回收站的待删记录，其中一项会话清理受阻
- **THEN** 半成品不可作为正式作品打开，已发布结果不重复发布，待删目标沿用对应来源的可见性、限制和失败重试，其他作品仍可正常使用
- **AND** 归属不明确时不误删会话或稿件，重启不重放 AI 操作

### Requirement: Preserve independent foreground operations and bounded background progress

后台 SHALL 约束跨作品批量读取并发和连续计算量，分批让出执行，优先处理可独立执行的文档读取、保存、目录、文件变化、审阅决定、停止与退出核对。检索、作品记忆和全书诊断 SHALL 能检查取消并在持续前台负载下获得执行机会。调度 MUST NOT 改变同书提交顺序、关联读写保护、模型期限、工具调用配对或已受理任务的发布与结算语义。

#### Scenario: Navigate and save before bulk work finishes

- **WHEN** 同书双 Run、跨书检索、记忆召回、全书诊断和独立 TXT 传输正在推进，作者连续输入、切换到无关文档并保存
- **THEN** 独立前台读取和保存能在批量工作结束前完成，含最后一次已确认输入的实际修订可读回，模型流与工具回执继续按序处理
- **AND** 在途写入的同一目标、关联操作和确认读回仍按既有顺序执行，传输进度不触发稿件或运行快照刷新

#### Scenario: Keep background work progressing during sustained editing

- **WHEN** 多个作品同时有长时间扫描任务，前台持续有可独立处理的请求
- **THEN** 后台在途读取总量保持在配置的上限内，前台有机会在批次之间执行，未取消且输入范围稳定的各任务均继续推进并最终完成

#### Scenario: Cancel a long scan and close with unsettled work

- **WHEN** 正在处理长章或大量匹配，作者停止一个 Run、取消过期读取或传输，随后在仍有未确认保存时请求退出
- **THEN** 被取消的计算在可中断处停止，释放所占资源且不再发布迟到结果，独立消费者和已经提交的结果不受影响
- **AND** 传输按原发布边界收口，作者保存单独完成核对或进入原有未解决流程，取消传输不代表放弃草稿
