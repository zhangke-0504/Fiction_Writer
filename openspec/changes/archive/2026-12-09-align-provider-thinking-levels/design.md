## Context

`src/Harness.tsx` 固定提供 `low`、`medium`、`high`。`electron/agent/provider.ts` 的 `settings()` 主要看模型 ID 和协议。部分读回、控制或恢复请求会选用低档，长章触及输出上限也可触发降档。部分 DeepSeek Messages 正文直写、单工具和恢复请求会关闭思考。DeepSeek Messages 的续接需要正确回传同一 Run 中服务端给出的思考及工具调用块。

起草时核对的 `ds_for_test` 是官方 DeepSeek Messages 上的 `deepseek-flash`。DeepSeek 的模型列表文档给出启用思考时的 `effort.supported_levels` 和 `effort.default_level`。本地 DSH 的 `packages/llm/llm-deepseek/src/serialize.ts` 可参考 Messages 编码，Pi 的 `packages/ai/src/models.ts` 和 OpenClaw 的 `packages/ai/src/model-utils.ts` 可参考如何从模型能力派生选择项。Writer 中每项映射以匹配的供应商协议为依据。 [DeepSeek 模型列表](https://api-docs.deepseek.com/zh-cn/api/list-models/) · [思考模式](https://api-docs.deepseek.com/zh-cn/guides/thinking_mode) · [Anthropic 兼容接口](https://api-docs.deepseek.com/zh-cn/guides/anthropic_api)

## Goals / Non-Goals

**Goals**

- 让九家内置供应商的选择器与最终请求使用同一份按模型和路由解析的能力。
- 删除内置 Harness Run 的自动降档和自动关闭思考逻辑，使作者选项贯穿普通请求、工具往返、控制和恢复。
- 用 DeepSeek 100 章真实用例发现阻塞，逐项尝试根因修复并留下复盘记录。

**Non-Goals**

- 自定义配置、连接检测、独立行内补全和后台梦想整理沿用各自既有的选档行为。
- Harness 主循环、工具调度、任务分派、预算、时限、重试和恢复资格、跨窗口续跑及取消语义保持原样。

## Decisions

### 1. 按模型和路由维护能力

用 `providerId`、有效模型 ID、规范化 API 路由和生效协议解析能力。一条记录包含稳定选项 ID、显示标签、顺序、已知默认项及各选项的原生字段映射。区分有多个档位、仅可开关、思考必开、已知无调节能力及能力未知。只展示确实行为不同的选项。供应商会归并到同一有效档位的兼容别名使用同一个选项。有官方依据的模型别名也须在对应路由和协议内解析。

优先复用 DeepSeek 保存配置时已有的 `/models` 查询。按匹配模型解析可信的思考档位声明，并与协议可序列化的档位核对。目录缺失时使用已核对的本地条目。思考能力与 token 额度分别验证。旧配置可直接用本地映射加载，启动和发送均可离线解析。其他云供应商使用可核对来源的本地条目。Ollama 对已识别本机线路按已知模型能力建条目，未识别的模型标签或自定义线路回到模型默认。 [Ollama 兼容接口](https://docs.ollama.com/api/openai-compatibility)

首用或切换至原选项不适用的配置时，选中该模型声明的默认项。默认项未知或没有可控档位时提供「使用模型默认值」，由该端点决定行为。显式关闭单独列出，前提是对应模型和线路支持。发送适配器直接使用同一能力解析结果构造协议请求，不增加按用途覆写选择的策略层。旧会话中的 `low`、`medium`、`high` 和 `default` 仍按原记录读取。收到过期或无效的显式选项时沿用现有运行选项错误处理，保留草稿和附件。

### 2. 由协议适配器编码作者选项

选择器只传稳定选项 ID。Run 启动时固定配置、选项和映射。协议适配器处理最终字段，保留现有鉴权、原生工具配对和同一 Run 的思考状态。`default` 省略可选的思考控制字段。

| 内置供应商       | 实现时核对的请求行为                                                                                                                                                                           |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DeepSeek         | Chat 使用 `thinking.type` 和 `reasoning_effort`。Messages 使用 `thinking.type` 和 `output_config.effort`。Responses 在已确认兼容的路由使用 `reasoning.effort` 和 DeepSeek 自己的原生续接格式。 |
| OpenAI API       | Responses 的 `reasoning.effort` 与 Chat 的 `reasoning_effort` 各按模型支持集合映射。官方 Responses 保留已支持的无状态加密推理续接。                                                            |
| Claude API       | Messages 按模型区分自适应思考和思考预算。只有相应模型支持时才使用 `output_config.effort` 或允许关闭。                                                                                          |
| 智谱 GLM         | Chat 区分标准与 Coding Plan 型号。按模型核对 `thinking` 与 `reasoning_effort`，覆盖强制思考和别名归并。Messages 另按兼容接口核对。                                                             |
| Kimi             | 按模型和线路区分开关、始终启用以及原生思考档位。Chat 与 Messages 各用对应字段。                                                                                                                |
| Qwen             | 混合思考与仅思考型号分别核对。Chat 核对 `enable_thinking` 和适用的思考预算等参数，Messages 单独核对。                                                                                          |
| 火山引擎（方舟） | 按模型和线路核对 `thinking`、`reasoning_effort` 及兼容映射。不能识别的推理接入点 ID 使用模型默认。                                                                                             |
| Gemini           | 以 Writer 已用的 OpenAI 兼容线路核对 `reasoning_effort` 到各代模型思考等级或预算的映射，并保留工具调用的原生签名。                                                                             |
| Ollama           | 按本机兼容线路及模型核对显式开关、命名档位与仅默认行为。相同模型名在其他线路上重新解析。                                                                                                       |

为每个公开的选项记录型号、文档依据和可复现请求体。能力未知的路线展示模型默认。 [OpenAI 推理指南](https://developers.openai.com/api/docs/guides/reasoning#reasoning-effort) · [智谱深度思考](https://docs.bigmodel.cn/cn/guide/capabilities/thinking) · [Kimi 推理模型](https://platform.moonshot.cn/docs/guide/use-kimi-k2-thinking-model) · [Qwen 深度思考](https://help.aliyun.com/zh/model-studio/deep-thinking) · [方舟 Chat Completions](https://www.volcengine.com/docs/82379/1494384) · [Gemini OpenAI 兼容接口](https://ai.google.dev/gemini-api/docs/openai)

在验收前删除内置 Run 的内部覆盖，包括读回、控制和恢复的低档选择，长章触限后的自动降档，以及 DeepSeek Messages 在正文直写、工具结果或恢复历史中的自动关闭思考。把既有最小写作单元的补派判断与降档解耦，保留原有触发条件、预算和次数。每次实际补派仍使用作者档位。显式关闭仍由作者在支持的模型上选用。

### 3. 用最高支持档位验收真实整书

添加默认跳过、由 `FW_LIVE_THINKING_ACCEPTANCE=1` 显式启动的 E2E。在线只用本机已保存的 `ds_for_test`，通过现有凭据保护路径使用。其余八家内置供应商用本地请求体和工具往返夹具验证。

在一部新的隔离空白小说中附加 `design/20261201/沈衡角色设定.md`，在正常 Harness 选择器中选择配置支持的最高档位。用能力解析结果核对 `deepseek-flash` 对应的最高项及最终 Messages 字段。通过正常输入框发送一次初始请求 `基于此文件生成章节数为100章的一整本书。`，按既有规则在同一 Run 内跨窗口继续。模型需要作者决定后续情节时，可以保存已完成的章节并提出具体问题。由作者在同一会话补充内容并明确继续，后续 Run 沿用同一配置和最高档位，从已提交正文接着写。

整书通过需要目录恰好含第 1 至 100 章。100 个不同章节 ID 均有非空正式正文，最终修订可与本次验收各 Run 的实际写入回执及 `workspace.document.committed` 对照。逐轮记录实际交付和剩余工作。单轮自动化测试会记录正常结束时的阶段性结果。若需要作者回复，实际续写在同一会话通过正常输入框验证。章节占位、流式预览、重复写入和 Run 状态均不计入正式交付。

按 `runId` 和 `spanId` 核对实际发生的正文直写、工具结果续接、读回、控制和恢复是否使用最高档位，并记录业务结果。未发生的路径记为未观测。需要复现问题或验证修复时，用同一 DeepSeek 配置和档位在隔离工作区补测对应路径。字段探针只记录请求接受情况，业务通过需有真实流程证据。另增加 50 章顺序交付案例：使用同一附件及 `ds_for_test` 最高档，经正常 Harness composer 顺序生成大纲、主体、伏笔、50 章目录和 50 章正文。每次 Run 正常结束但阶段未完成时，在同一 Session 以作者身份回复并继续；只有阻塞性错误终止推进才判失败。自动化整书验收以当前文档、阶段提交顺序、唯一章序及与写入回执匹配的全部 50 章正文核验。作者可明确提前结束并接受本次在线流程，另行记录已证实的交付量与未观测路径，不将其记为整书交付或自动化用例已通过。

### 4. 定位、修复并记录验收阻塞

用实际失败步骤、请求终态和工具结果区分阻止写作推进的故障与可继续的阶段性结束。模型询问作者后续情节并等待作者明确续写属于正常流程。对确认阻止验收推进的 Bug 定位原因，拟定修复方案并尝试。优先改善工具实现、参数或结果的表达、工具描述、写作 Skill。根因是协议字段或原生续接状态时，修复对应适配器。修复必须保持既有工具可用性和模型行动空间，包括工具选择、作业规模与推进方式。

修复应针对问题源头，保留 Harness 现有运行机制和模型行动空间。禁止增加审批、校验门、强制拆分、工具过滤和任务规模限制。若确认是 Harness 既有实现错误，可最小范围修正以恢复原定行为，并说明为何工具、Skill 或适配器修复不足。需要改动主循环、预算、时限、派发次数、恢复资格或续跑机制的方案，记录证据和影响并标记为待解决。验收失败也继续沿用作者选择。

首次遇到问题时在 `design/20261208/align_provider_run_test/` 建立对应的 `blocker-<序号>-<短名>.md`，同一问题的每次尝试都追加到该文件。记录具体现象、最小复现步骤、已提交章数、相关安全诊断标识、根因或假设、考虑的方案、改动位置、验证结果和剩余影响。失败的尝试也记录。Markdown 由实施验收的人维护，仅记录必要摘要与关联标识，凭据、原始日志、附件正文、模型完整响应和稿件留在原处。

每次修复先验证直接受影响的步骤。需要验证整书是否恢复时，在干净隔离小说中用原始输入和相同最高档位再跑整书，独立核对最终提交。仍未解决的问题按实际结果记录和报告。

### 5. 从派发诊断核对实际档位

复用 `model.budget_dispatched` 的 `runId`、`spanId` 和用途，补齐作者选项 ID、最终派发档位和映射状态。区分省略字段的模型默认、显式档位和显式关闭。仅使用有界枚举与安全关联标识。完成判断另外关联 `model.finished`、读回或恢复记录、工具回执和正式修订。

## Risks / Trade-offs

- 供应商可能调整模型或兼容接口。档位按版本和线路核对，能力不明时显示模型默认。
- 最高档位可能使短控制请求超过现有时限或输出预算。按实际终态定位根因，并检查既有恢复能否继续推进。
- 100 章用例有真实费用和运行时间。在线用例单独执行，常规回归全部离线。修复可先用定向回归验证。

## Migration Plan

先实现能力解析、选择器、协议映射和派发诊断，直接删除内置 Run 的自动改档。完成离线回归后，运行 DeepSeek 100 章验收并记录、分析和尝试修复实际阻塞。最后报告整书完成情况、已验证路径及剩余问题。已保存配置和历史由现有读路径兼容加载。

## Open Questions

实施阶段需确认最高档位下的实际耗时、触限与恢复情况，并用对应复盘文件跟踪发现的问题。
