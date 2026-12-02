## ADDED Requirements

### Requirement: Bounded loading of long built-in Skill instructions

小说会话的 `SkillCatalog` SHALL 支持加载已注册内置 Skill 的完整非空正文，去除元数据及首尾空白后最多 64,000 个 UTF-16 代码单元。超出上限 SHALL 拒绝而不是截断后作为加载成功；仅放宽正文长度，不改变名称白名单、检索元数据约束、通用工具结果限制或配置的模型请求预算。加载成功与实际派发 SHALL 分开报告。

#### Scenario: Load the complete body of a long registered Skill

- **WHEN** 小说会话加载有效且已注册的 Skill，其正文长于 20,000 且不超过 64,000 个 UTF-16 代码单元
- **THEN** 返回完整正文，包括原来上限以后的内容；不把资源读取等同于模型已收到指令

#### Scenario: Reject oversize content and unregistered paths

- **WHEN** 已注册 Skill 的正文为 64,001 个 UTF-16 代码单元，或调用方用未注册的文件路径尝试加载
- **THEN** 分别按现有 Skill 错误处理，既不返回截断指令，也不从任意路径加载文件
