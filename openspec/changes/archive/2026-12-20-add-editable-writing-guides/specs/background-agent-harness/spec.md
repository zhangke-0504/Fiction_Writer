## ADDED Requirements

### Requirement: Offer the outline template on the next planning request

小说主 Agent SHALL 能在整书规划或定向创作大纲前选用 `outline-template`。工具说明须让 Agent 知道两个入口及各自用途。恢复 `skill_load` 仅按 `name` 加载，移除 `topics` 与五类素材选择。成功加载 `generate-novel` 且工作流指令在下一主请求中实际保留时，SHALL 选中模板作为该请求的可选参考。仅检索 Skill、加载其他 Skill、历史结果及旧任务状态均不触发。

`book_get_context` SHALL 提供可选布尔参数 `includeOutlineTemplate`，默认关闭。仅本轮主 Agent 定向读取 `type=outline`、`documentId=outline`、不带 `index` 并显式选择该参数为真时，实际保留的有效大纲页才选中模板。参数不得改变原读取内容、修订、分页、结果配对或原文证据。单独规划大纲无需先加载整书 Skill。

两个入口 SHALL 以本批成功且实际保留的工具结果为依据，合并去重，只对紧随的一个主逻辑请求有效。不得依据作者措辞或书名匹配任务模式。模板正文 MUST NOT 进入初始系统提示、工具定义、Skill 指令、工具返回或会话预处理。普通目录、只读委派、压缩和记忆整理请求均不继承指南。没有信号时仍允许合法写入，不为附加模板追补生成。

#### Scenario: Select the template for whole-novel planning

- **WHEN** 主 Agent 在整书规划前按名称加载 `generate-novel`，工作流结果保留，模板启用且预算充足
- **THEN** 紧随的主请求携带一次有效模板和适用说明，不带五篇正文指南。工具返回仍只含原有注册名与工作流，后续无新选择的主请求不沿用模板

#### Scenario: Read a blank or paged outline before generating it independently

- **WHEN** 主 Agent 单独生成、扩写或重新规划大纲，定向读当前大纲并显式选择模板，实际保留新书的完整空大纲或带原文的完整页、部分页，且模板可用并装得下
- **THEN** 下一主请求同时获得大纲页、真实修订及一份模板。有效部分页即使经投影重新构造也能选用。模板不占据回读范围，后续分页需重新显式选择

#### Scenario: Skip unrelated or missing handoffs

- **WHEN** 没有其他有效入口，仅普通查看大纲、选择为假、请求摘要或索引、批量列资料、读其他文档、检索技能、加载一致性 Skill，或相关结果失败、修订变化、延期、仅余引用或被省略
- **THEN** 不读取或附加模板，不在后续请求补发，也不影响原工具结果。仅继续已有正文时不因整书历史自动重新选用模板

#### Scenario: Deduplicate simultaneous signals without retaining the template

- **WHEN** 同一批成功加载整书 Skill 并多次在大纲读取中选择模板，其中至少一个有效来源被保留
- **THEN** 下一主请求最多附加一份模板和一份说明，按有效来源关联。没有新选择时，工具往返保留、压缩或跨窗口继续均不带入模板

### Requirement: Fit complete optional guides after normal request budgeting

主请求和写章请求 SHALL 先完成原有历史、必要工作流、工具、资料、已入选原文、记忆、附件、输出额度与安全预留的规划。生成路径总开关关闭时 MUST NOT 取用任何指南正文，单篇停用时 MUST NOT 取用该篇。两态使用相同的静态工具定义，不因作者编辑、开关或指南大小改变首轮历史配额。

正文请求只在前五篇中选择，候选去重后 SHALL 优先已保存自定义篇目，再考虑默认篇目，同类采用目录顺序。空白和不可用的篇目跳过。逐篇按完整请求估算，含适用说明和分隔符，遇到不适配的篇目继续尝试后续篇目。入选的完整正文按目录顺序呈现。规划请求只尝试第六篇，模板全文与其专用说明必须一同装入或一同跳过。不得为装入指南截断文件、降低输出、额外压缩历史、挤掉原有资料或新增模型请求。基础请求本身超限仍按原有规则处理。

最终参考仅在实际请求装配时临时加入。Harness MUST NOT 将指南正文写入工具历史、会话、压缩摘要、工作笔记、书内记忆或断点。新逻辑请求按最新已保存设置和内容选择。要求原样重发时 SHALL 复用同一请求，改变预算的恢复仅在同轮候选快照中对仍有有效来源的参考重新适配，不重复执行业务动作。

#### Scenario: Keep a smaller custom file when a larger one does not fit

- **WHEN** 一篇超大自定义文件装不下，后面一篇较短自定义与一篇默认分别能装下但不能共存
- **THEN** 保留较短自定义全文一次，不出现超大文件片段及默认篇。与无指南的同基线请求相比，原文、工具配对、历史投影和输出额度不变

#### Scenario: Omit the entire template without reducing the author’s available context

- **WHEN** 规划入口有效，但总开关或模板开关已关，模板为空白或不可读，或剩余额度只能容纳模板的一部分或缺少说明的全文
- **THEN** 主请求保留原有投影、工作流、大纲原文、修订与输出额度，既无模板片段也无说明，不改用旧素材指南。开关关闭时不读对应内容

#### Scenario: Compare first turns and continued windows

- **WHEN** 用相同模型、会话历史和可见工具，分别关闭指南和启用很长的自定义指南，随后连续生成多章
- **THEN** 选择前首次主请求的历史配额与压缩结果相同，每个实际正文请求只尝试当次适用的篇目，后续主请求不累积正文参考

#### Scenario: Preserve the dispatched snapshot while allowing later changes

- **WHEN** 请求送出后作者关闭指南，原请求需要原样网络补发或按新预算恢复，随后进入下一章
- **THEN** 原样补发保持原有效内容，需要重新预算时只重算本逻辑轮的可用子集。下一章的新请求跳过指南，先前写入不重放
