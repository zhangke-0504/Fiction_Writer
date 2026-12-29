## ADDED Requirements

### Requirement: Explain subject and clue creation in the first available material tool definition

主 Agent 首次收到 `book_apply_changes` 工具定义时，工具说明和字段描述 SHALL 明确区分 `operations[]` 内的稳定 `id`、可读名称和同级 `body`。新建主体使用非空 `fields.name` 和 `fields.kind`（`character`、`item` 或 `scene`），新建伏笔使用非空 `fields.title`。定义 SHALL 给出不依赖其他材料的伏笔创建示例。`generate-novel` 的对应指引 SHALL 与工具一致，但首次正确调用 MUST NOT 依赖加载 Skill、查阅可选指南或先发生一次错误。

#### Scenario: Create a clue before any subject or chapter exists

- **WHEN** 绑定空书的主 Agent 尚未加载 Skill，作者只要求保存一条未排期的伏笔
- **THEN** 首次可见的工具示例足以构造带 `type: "clue"`、`id`、`action: "create"`、`fields.title` 和 `body` 的操作，按示例可直接保存并核对真实修订，不要求主体、章节、占位目标或额外模型请求

#### Scenario: Distinguish the subject name from the clue title in one request

- **WHEN** 主 Agent 已写好一张主体卡和一条伏笔，准备在同一调用保存
- **THEN** 可从工具定义区分两项各自的名称字段和主体类型，知道 `fields.name` 不能代替伏笔的 `fields.title`，正文及其所用出处仍随对应项一起保存
- **AND** 该指引不将创建所需字段变成所有操作的必填项，不改变更新、补空、大纲追加、目录操作或可选归因的既有输入约定

#### Scenario: Explain optional links without hiding requested relationships

- **WHEN** 伏笔需关联某主体，但埋设章或回收章尚未决定
- **THEN** 指引说明 `fields.subjectIds` 使用已提交的主体 ID，未确定的排期可省略，同一端的章节与情节点不可同时指定；不得虚构目标，或把省略作者明确要求的关联报告为已完成

### Requirement: Identify correctable material fields without changing write outcomes

当已有文档校验明确定位本次创建主体或伏笔的字段错误时，`book_apply_changes` SHALL 在对应失败项的有界 `error` 中说明模型可用的字段路径和修正方式，保留真实的 `reason`、目标身份和分项结果。说明 MUST NOT 依赖猜测、回显提交值、代填字段、放宽校验或新增写入前置步骤。无法定位到本次输入时 SHALL 保留原有错误语义，不将无效引用、冲突、占用、取消或旧稿读取错误误报为创建字段缺失。

#### Scenario: A display name is not a clue title

- **WHEN** 一项已进入工具执行的伏笔创建只给了 `fields.name` 而没有有效的 `fields.title`，文档校验因此失败
- **THEN** 该项仍为 `failed`、原因为 `input_validation`；反馈明确指出 `fields.title` 需要非空文本，未生成该项目标或提交修订，也不以名称、ID 或正文替代标题

#### Scenario: Give the correct field for a subject error

- **WHEN** 已执行的主体创建因缺少主体名称或主体类型被文档校验拒绝
- **THEN** 对应失败项分别指出 `fields.name` 或 `fields.kind` 的修正方式；类型错误说明可用类型，不建议填写伏笔标题

#### Scenario: Separate a placement conflict from a missing reference

- **WHEN** 一项伏笔对同一端同时指定章节和情节点，另一项引用格式合法但不存在的主体
- **THEN** 前者给出同端排期字段的互斥规则，后者保留 `invalid_references` 及已有引用明细；两者均不得静默删除关系后写入

#### Scenario: Preserve successful items and correct only the outstanding clue

- **WHEN** 混合调用中主体已提交，伏笔因创建字段错误未提交，另一个无依赖的合法项仍能提交
- **THEN** 整次调用保留 `partial_write`，`results` 按输入顺序反映每项状态，`committed` 带实际提交修订，`pending` 指向未提交的失败项；正常预算下下一次父请求可看到失败项的修正提示
- **AND** 主 Agent 可只对仍不存在的伏笔用原 ID 修正创建，引用已提交的主体，最终读盘可核对各项说明与关联；不重放已成功项、不强制重试或触发额外模型回合

#### Scenario: Preserve execution boundaries and existing manuscript protection

- **WHEN** 调用在执行前即被拒绝，或其他操作遇到目标已存在、修订过期、文档占用或取消
- **THEN** 不把未执行候选计为分项校验失败或成功；已执行操作继续遵守既有版本、占用和取消规则，不为修正字段覆盖已有稿件，也不向生产诊断或持久回执添加入参、原始错误或书稿内容
