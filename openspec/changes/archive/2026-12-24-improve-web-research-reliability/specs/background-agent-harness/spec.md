## ADDED Requirements

### Requirement: Classify observable public web tool outcomes

主 Agent 与已有网页工具权限的子任务 SHALL 使用一致的结果分类。`web_search` SHALL 区分取得候选、明确无匹配、识别到验证页、无法识别结果页与实际 HTTP 状态错误；`web_fetch` SHALL 区分取得正文、不可读类型、无可提取正文与实际 HTTP 状态错误。两者 SHALL 区分超时、连接或读流失败和 Run 取消，保留原有工具成功结构、通用错误类别、响应限制与取消语义。失败说明 SHALL 简短地指出实际观察，不推断未见的状态、跳转或限制原因。工具 MUST NOT 自动重试、更换服务、尝试绕过验证或跟随搜索候选继续调查。

#### Scenario: Distinguish real search hits from an explicit empty search

- **WHEN** 本地响应分别包含可识别的结果、重复或无效链接，以及完整、明确表示无匹配的页面
- **THEN** 前者返回去重且有界的有效候选，后者成功返回空列表；两者均不代表已经读取候选页面正文

#### Scenario: Do not turn an unexpected page into a negative finding

- **WHEN** 搜索收到带明确验证标记的成功响应、结构未知的成功响应，或读取上限处仍无法判定是否有结果的截断响应
- **THEN** 验证页和无法识别的页面返回可区分的失败，均不返回无匹配；验证标记不会因候选已达收集上限而被忽略

#### Scenario: Report the observed status without inventing a challenge

- **WHEN** 搜索分别收到 HTTP 202、403、429 或 5xx，并在状态分支结束，未解析出验证页
- **THEN** 每次均保留 `http_error` 和所见状态，不能只凭状态码宣称看到了验证页；每次显式调用仅发起一次工具请求

#### Scenario: Distinguish fetch failures from a readable destination

- **WHEN** 指定页面分别返回 HTTP 错误、不可读的媒体类型、没有正文的 HTML 和经正常跳转后可读取的文本
- **THEN** 前三者分别给出带实际状态的错误、类型不支持和正文缺失说明，不生成引用；最后一种保留有界文本、真实最终 URL、citation 及适用的截断标志

#### Scenario: Propagate cancellation independently of network failure

- **WHEN** 传输分别在响应前失败、读流中断、工具时限耗尽，或被 Run 取消
- **THEN** 连接和读流失败保留 I/O 类原因，超时独立可见，Run 取消按原信号传播，不当作站点失败、空结果或可继续交证的正文

### Requirement: Distinguish projected search candidates from no matches in planning feedback

显式规划取材的反馈 SHALL 根据本次实际可见的工具结果区分仍有候选、候选全部被预算裁掉、搜索明确无匹配、搜索失败及抓页失败。反馈 SHALL 允许 Agent 按需改读已知第一方入口、回看实读原文、先交已证事实或保留未证缺口。无匹配和失败均 MUST NOT 被表述为目标事实不存在，也不得由反馈自动执行工具或增加模型回合。

#### Scenario: Projection drops all or only some candidates

- **WHEN** 一次命中搜索经预算投影后为 `limited: true` 且 `results` 为空，另一次仍保留部分候选
- **THEN** 前者提示本次未带入候选而非无匹配，后者仍可定位候选；两者都不产生实读网页证据，不计作新查询

#### Scenario: Continue from a known source or preserve the gap

- **WHEN** 脚本化子任务搜索失败但已有一个可核对的第一方入口，另一个任务只得到明确无匹配或不可读页面
- **THEN** 第一项可由 Agent 显式读取该入口并按原规则交证，第二项可说明未证并部分结束；不要求反复搜索、提交猜测或阻塞其他材料
