## ADDED Requirements

### Requirement: Dreams checks for book session updates while Writer runs

Writer SHALL 在启动就绪后异步整理一次，并在上一轮结束 30 分钟后再次检查，只在应用运行时继续。检查 SHALL 遍历当前个人书库，不要求作者打开各书或 Session。一部作品没有可用的已选模型配置或没有新增可整理的对话时，Dreams SHALL 不为该书请求模型；没有新增对话时也不写记忆文件。首次整理 SHALL 纳入已有未整理的会话，未进入本批的对话留到后续检查。后台整理不得阻塞书库打开或现有会话。

#### Scenario: Start with existing book sessions

- **WHEN** Writer 启动且一本书已有未整理的会话及可用的已选模型配置
- **THEN** 不用进入该书即可在后台整理；没有选定可用配置的书不发起请求，书库和编辑照常可用

#### Scenario: Consolidate new dialogue without restarting

- **WHEN** 启动轮结束后，作者保持 Writer 打开，并继续同一本书的 Session
- **THEN** 后续定时轮整理新增对话，不用重启；之后没有新增对话的检查不请求模型、不写记忆文件

## MODIFIED Requirements

### Requirement: The main agent requests book memory on demand

小说 Harness MUST NOT 在首次主模型请求前从用户措辞猜章，或预先查询并注入作品记忆。主 Agent SHALL 按需发现并调用 `book_memory_recall`，按任务需要传入查询和已定位的 `chapterId`；工具 SHALL 返回在当前作品范围内的有界结果，区分已保存前情、计划、长期约定和 Dreams 笔记。指定目标章时不返回其后的正文；未指定目标章时不得把全书正文默认为前情。写章工具已经获知明确章节 ID 后，在该动作内按章取材不受此限制。Dreams 笔记不自动加入写章取材。

#### Scenario: The agent finds prior evidence by calling the memory tool

- **WHEN** 作者在小说中请求核对早期线索或写一个早于现稿揭晓的章节
- **THEN** 首次主模型请求不携带后台预取的作品正文记忆；需要记忆时，由同一 Agent 发现并调用召回工具，得到带来源的前情，且没有越过显式目标章的剧情事实

#### Scenario: No chapter selection is not permission to preload the entire book

- **WHEN** 作者只询问作品约定，主 Agent 调用记忆工具但未传 `chapterId`
- **THEN** 工具可返回作品约定，但不把任意章节正文当作前情；主 Agent 可在需要时另行定位目标章

#### Scenario: Recall a Dreams note in a new session

- **WHEN** 该书已有对应的梦记，主 Agent 在同书的新 Session 按需查询作者的写作偏好
- **THEN** 召回工具单独列出 Dreams 笔记，不把笔记当作显式约定或此前正文，也不要求作者重新交代

### Requirement: The main agent manages durable conventions without phrase gates

由主 Agent 理解作者是否希望长期保存、更正或移除约定，并按需调用对应的记忆工具。`book_memory_remember` / `book_memory_forget` MUST NOT 用正则或关键词重新判定作者意图，也 MUST NOT 要求约定文字逐字出现在本轮作者消息中；呼叫中可传入忠实整理后的约定。工具只做作品绑定、有效参数、长度和数量限制、记录 ID 与存储结果等功能校验；不得引入额外审批、范围登记或模型许可复核。普通聊天不自动成为作者显式保存的长期约定；Dreams 可将其中可复用的内容保存为独立笔记。

#### Scenario: Paraphrased author intent can save, update and forget a convention

- **WHEN** 作者用不含固定动作词的表达要求保留一条长期写作习惯，主 Agent 传入经整理、并非作者句子的逐字摘录，随后按作者意思更新或移除该记录
- **THEN** 在绑定作品按传入参数实际保存、更新或删除，重开该书会话可看到正确结果；不要求复述原句、调用范围登记或再批准，普通讨论未触发记忆写工具时不形成显式约定
