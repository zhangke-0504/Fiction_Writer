## Context

Writer 的小说 Session 已通过 `tool_search` 动态声明绑定作品的 `LocalTool`。`WorkspaceService` 提供稳定文档 ID、章节目录和保存后的 Markdown 正文。工具结果沿现有 Harness 链路交给 Agent，最终回复仍由 Agent 在同一 Session 中生成和保存。

上游已克隆到 `design/other_projects/AIGC_text_detector`，参考提交为 `c745a14`。公开 Space 的中文 V3 接口已用合成中文匿名试测。它返回二分类的胜出标签与对应概率。官方权重使用 `BertForSequenceClassification`，每次输入最多 512 token，模型仓库发布的是 PyTorch 权重。[Space 实现](https://huggingface.co/spaces/yuchuantian/AIGC_text_detector/blob/191c98291f204cae3e52db965ab0f944c9005067/app.py) · [中文 V3 模型](https://huggingface.co/yuchuantian/AIGC_detector_zhv3/tree/47695ff451b32c225dd938f4f478f7fdc6aa6bb0)

## Goals / Non-Goals

**Goals**

- 用同一个 TypeScript 工具处理已有正文的单章、任意指定多章、连续范围及整书检测，最终回复逐章出分。
- 让作者在「常规」选择线上或本地检测，并管理自动续写。两种检测方式共用中文 V3 的评分口径。
- 用《星烁》的独立副本验证正常 Session 从作者消息到最终回复的完整链路。

**Non-Goals**

- 独立 MCP 服务、关键词路由、审批流程、专用批任务引擎、自动润色和自动触发检测均在本变更范围之外。

## Decisions

### 1. Agent 定范围，工具批量评分

在 `electron/worker.ts` 的绑定作品目录注册只读 `LocalTool` `aigc_text_detector`，给现有工具发现提供用途和常用别名。Agent 理解作者当轮意图和 Session 上下文，必要时用现有目录工具定位章节。工具参数用明确的范围表达选定章节 ID、目录中的起止章（包含两端）或整书。由 `WorkspaceService` 在调用开始时解析目标与章序，一次调用可处理整批，空章单独计数。正文直接从 Workspace 到检测器，工具结果只含章标识、分数、统计和必要失败原因。`design/` 中的克隆仅供开发参考。

整书结果优先使用紧凑的章号和百分比，另列无正文、失败和未处理数量。每个出分结果对应一次完整的章节检测。既有 Harness 工具结果和最终输出预算即可承载至少 100 章的紧凑结果。用现有 Run 取消信号停止后续分段、网络请求和本地推理调度。Agent 继续沿用普通的上下文和工具选择能力。

### 2. 两种方式计算同一种估计分

使用固定版本的中文 V3 tokenizer。API 模式从安装包加载小型 tokenizer 资产，可以从初次启动起完整分段。按段落或句子打包并以实际 WordPiece token 数检查长度，长段继续拆分，输入总长度含模型起止标记最多 512 token。同一章的每段正文恰好覆盖一次，两种方式使用同样的分段和权重。Space 返回 `AI` 时取原分数，返回 `人类` 时取 `1 - score`；本地对两类 logits 取 softmax 的 AI 类分数，使用上游的标签顺序。按各段正文 token 数加权，再格式化为章节百分比。任一段缺失时，该章没有完整分数。

公开 API 走 Worker 现有的 Electron 网络能力，调用 Gradio 的 `/predict_zh`。线上模式会向该服务发送待分段评分的正文。对连接、超时或响应中断等网络失败，首次尝试失败后再试三次。第四次仍失败时，停止向该服务提交剩余分段，在同一个结构化结果中保留已完成章并把失败原因交给 Agent。额度、鉴权和服务返回错误按实际原因反馈。作者取消时终止等待和后续重试。查询开始时取当前生效方式，整次查询沿用该方式。

### 3. 随包提供 ONNX 图，权重下载完成再切换

在发布环节用固定上游修订导出 ONNX 计算图和匹配的 tokenizer，保留 Apache-2.0 声明与来源修订，用合成样本对比上游及转换模型的评分。安装包包含计算图、TypeScript 加载逻辑及 Windows x64 推理运行时。ONNX 图引用外部张量数据，应用按需从 Hugging Face 下载上游同一权重的固定 Safetensors 转换版本。首次下载进度按已下载字节显示，有总大小时可显示百分比。以 Windows 安装包冒烟测试验证原生运行时可加载。

Worker 使用 `resolveWorkspacePaths` 的 `dataRoot`。模型在 `data/models/aigc_text_detector/`，源码运行对应 `D:\my_projects\personal\Fiction_Writer\data\models\aigc_text_detector\`。安装运行时，作者所选安装根目录中的 `data/` 与 `app/` 同级。生效方式保存在 `data/state`。通过已有 typed bridge 读取并更新偏好及下载进度。缺省使用 API。选本地且模型未就绪时立即下载，进度与生效方式独立，模型下载完且可加载后再持久化本地方式。下载失败时反馈原因并保留 API，作者切回 API 后，晚到的下载完成也不覆盖其选择。已可用的模型可供下次直接切换。

### 4. 用隐藏 Session 验收真实范围

从精确匹配的《星烁》分别复制 `星烁_detector_1`、`星烁_detector_2`、`星烁_detector_3`，遇到已占用序号顺延。复制完整稿件目录，给副本新作品 ID 和书名，保留书内文档 ID、正文、结构及引用。验收实例只打开隔离副本，并为每种场景创建新 Session。复制和检测前后用正文指纹和稿件清单核对原书及副本的完整性。验收后以未占用的作品 ID 和书名将三份稿件副本留在书库供对照。

复用 `tests/e2e/star-writer-live.spec.ts` 的 Playwright Electron 和 RPC 模式，使用 `FW_E2E=1`、独立 `FW_TEST_ROOT` 和 `FW_E2E_SHOW_WINDOW=0`，或直接通过 Writer 应用接口验证。从 `session.start` 发送三条正常作者消息，分别查单章、查多章与查整书。所有纯检测 Session 使用指定的 `AuKeys_DeepSeek` 已保存模型配置，按配置 ID 绑定。它负责理解意图、调用工具和输出结果，检测工具按「常规」的当前方式评分。建议真实稿件验收用本地检测，公开 API 单独用合成文本做真实请求验证。

测试侧对照被请求的章、派发给 Agent 的检测结果及 `runtime.snapshot` 中持久化的最终回复，检查章序、目标覆盖、分数一致性及空章状态。单章查第 1 章，多章查第 2 至第 5 章。整书验收逐一核对副本中全部 90 章已保存正文的分数，并核对其余 438 个空目录条目的汇总数量。作者确认该范围满足真实验收。独立的 104 章夹具覆盖百章以上的长结果链路。

## Risks / Trade-offs

- 公开 Space 是共享推理服务，完整长章可能产生多次请求 → 用合成文本验证线上链路，用同模型的本地模式验证真实整书，分别记录实际结果。
- 模型的章级评分受段落划分和小说文体影响 → 两种方式使用相同 tokenizer 和加权规则，以「检测估计」呈现百分比。

## Migration Plan

沿用旧版自动续写偏好键，显式保存的 `true` 或 `false` 继续生效，缺少可识别偏好时默认开启。旧版自动存下的 `false` 与作者显式关闭共用同一个值，统一保留。新增检测偏好缺省使用 API，模型目录独立于稿件和程序文件。
