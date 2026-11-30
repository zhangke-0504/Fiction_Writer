## ADDED Requirements

### Requirement: Trace whole-book total deadlines and bounded continuation without content

后台 SHALL 在适用的实际派发上记录使用的总时限，并把响应是否已进入成功流、明确本地总时限终止及作者取消与相同请求 span 关联。超时续接 SHALL 用同一 Run、逻辑轮及原始 span 记录有界决策、停止原因与已派发的续接 span；未实际派发不得标为已派发。本要求不要求为常规主 Agent 增加首载荷或空闲时限。历史瘦身的实发记录 SHALL 能用实际出站输入估算和有界缩减计数判断投影是否生效。诊断只使用白名单中的安全标识、枚举、耗时和聚合计数，MUST NOT 记录提示词、正文、原始工具参数/结果、原始响应、思考内容、端点或凭据。派发和恢复成功不替代工具执行与正式提交证据。

#### Scenario: Trace an original timeout separately from recovery dispatch and save

- **WHEN** 一个适用的整书请求触及本地总时限，一例随后有实际派发，另一例在派发前受阻
- **THEN** 可在原 span 核对实际总时限和 `timeout`，仅第一例有对应续接的实际派发证据；任何写入仍需独立核对工具回执与文档提交

#### Scenario: Measure proactive projection without logging removed content

- **WHEN** 常规整书请求在宽上下文窗口下发出经瘦身的历史
- **THEN** 可用同一派发 span 的有界计数和输入估算核对缩减，不记录被移除的内容，也不把估算记为供应商用量

### Requirement: Distinguish whole-book startup from a rejected control response

诊断 SHALL 使用白名单中的安全枚举、布尔值、计数、耗时与宿主关联标识，在同一 Run 区分有无可供考虑的续跑候选、控制阶段所采用的出站投影、原触发原因、续接响应未进入工具执行的原因和真实范围登记终态。SHALL 以实际派发的 span 核对输入估算及必要的有界删减计数，并分别关联范围调用、核验、`skill.applied`、`novel.goal` 与正式写入。候选、工具拒绝或核验派发不得冒充登记，登记、指南送达或激活不得冒充写入。MUST NOT 记录作者原话、引用、文稿、原始提示／工具参数、供应商原始响应或凭据。

#### Scenario: Locate the exact stage that prevented a saved goal from resuming

- **WHEN** 登记前的明确输出触限触发续接，模型返回未声明读取动作；对照请求成功登记并进入原目标续跑
- **THEN** 前者可关联 `output_limit`、恢复派发和未声明调用拒绝，不出现虚假的登记或写入证据；后者可分别核对实际范围登记、指南送达、激活与之后的 `long-writing`／600 秒派发及独立提交证据

#### Scenario: Diagnose or repair registration arguments after an interrupted request

- **WHEN** 首次请求超时或触限后，登记前续接返回的调用被参数估算上限、JSON 解析或 schema 拒绝，且部分候选可依据已保存目标修复
- **THEN** 日志 SHALL 区分参数失败原因及是否修复，可在同一续接 span 对齐估算长度和适用上限。实际核验结果另有证据。首发超时不得被归为供应商输出触限
