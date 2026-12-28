## ADDED Requirements

### Requirement: Recover complementary findings for the next planning deliverable

绑定小说且委派可用时，父侧规划工具说明 SHALL 区分为下一份材料找回同一 Run 内已接受的互补条目与调查尚未取得的依据。当前已足以支撑拟写事实时，写入说明 SHALL 在未加载 Skill 时也能引导直接采用；确需跨轮找回时，报告工具说明 SHALL 引导按该份材料所需的组合选读，核对下一次请求实际收到的内容。指引 MUST NOT 要求例行翻读整份报告、自动重放、重复确认或改变发现的可见性和预算。

#### Scenario: A complete finding takes precedence over a historical index

- **WHEN** 早先的等待只剩索引，但当前请求中的原档和显式回读条目已经能核对联合伏笔需要的次数、完整复位限制和灯号，出处、版本及写入前提均满足
- **THEN** 父侧工具说明引导直接保存伏笔，不因旧索引、摘要状态或未读取普通详情而建议再次回读、等待或抓页

#### Scenario: Recover related excerpts across a change of turn

- **WHEN** 父请求只剩早先灯号的索引，复位限制仅见于本次等待或通知，两项都来自同一任务且下一份稿件需要同时引用
- **THEN** 指引允许在确需回读时一起找回两项，少量相关条目可用一次 `read_task_report` 的 `view=findings`，大报告可用同一 `taskId` 分别按 `point` 或 `findingId` 定向读取
- **AND** 不默认同时发出覆盖相同内容的列表和逐条查询，不将与稿件无关的其他发现当作必读条件；只有旧索引或同一回复尚未返回的结果不能充当写入依据

#### Scenario: A projected page has not supplied all requested evidence

- **WHEN** 一次组合回读只返回部分条目，或空页给出 `nextFinding` 且 `nextOffset` 没有推进
- **THEN** 指引区分实际到达的完整条目与尚缺的限定；有进展时可按游标续读，空页时可按提示的 `findingId` 和 `limit=8192` 单独读取，不带旧偏移
- **AND** 不把空页判作无资料，不重复确认已交发现，也不把同一任务的代表条目当作全部依据

### Requirement: Direct further investigation at an unresolved planning condition

绑定小说的父侧规划工具说明 SHALL 引导主 Agent 按尚未解决的必要条件选择回读、定向补查或等待；在收到结果后重新判断是否仍需调查。说明 MUST NOT 将一次额外读取失败等同于既有原文失效，也不得禁止必要入口查找、独立复核或实质冲突处理。该指引 MUST NOT 改变普通任务、子任务、工具目录、执行顺序或调度行为。

#### Scenario: Wait for the result that determines whether a fallback is necessary

- **WHEN** 父任务需要找回已交短摘，是否还要抓取同一网页取决于回读能否补齐限定
- **THEN** 指引建议先收取并核对回读结果，不在同一回复中将该网页作为无条件兜底同时抓取；不依赖回读结果的另一项必要调查仍可推进

#### Scenario: Distinguish a direct lookup from a passive wait

- **WHEN** 仅缺复位限制，灯号已有完整依据，且作者允许的原档给出了可直接查询的同版校订入口
- **THEN** 指引允许先定向补查校订，收到依据后合批，不默认同时重抓站点或为展示提前交付而拆批
- **AND** 若该条件只能等指定任务交回，则可先交已有完整依据的独立材料，没有独立工作时直接定向等待；超时本身不代表任务失败

#### Scenario: A failed redundant fetch does not erase supported facts

- **WHEN** 拟写事实已有当前可核对的同版官方原文及引用，额外抓页失败或搜索无匹配，没有新的反证或未尽的独立核验要求
- **THEN** 指引建议回到剩余材料，复用已有依据而非因该次失败默认扩搜、重复抓页或重启任务，不把失败的读取本身当作出处

#### Scenario: An actual conflict or verification obligation remains open

- **WHEN** 回读只给出局部限制、两个来源的适用版本有实质矛盾，或作者明确要求再作独立核验
- **THEN** 指引保留在许可范围内查找必要入口与定向核实的路径，无法核实时明确说明剩余缺口，不拼接不同版本、不越界补查，也不以工具成功或任务终态宣称条件已齐
