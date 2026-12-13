## Why

小说主 Agent 已能显式启动只读子任务，但委派工具未进入绑定小说会话的首轮工具目录，提示还要求先用 `tool_search` 发现。首轮工具可达性修正后，真实整书审查会启动子任务，但宽泛调查反复耗尽读取与请求配额，未稳定交付报告。需要让主 Agent 主动评估常见多章节取材并行机会，给子任务有界的首轮搜索，并在既有配额内保留报告收尾轮次。

## What Changes

- 在绑定小说会话的首轮工具目录中加入 `start_task` 和 `wait_tasks`，并在小说主 Agent 提示中明确要求其主动评估适合并行只读调查的常见场景、适合直接处理的小型编辑边界，以及启动任务后继续独立工作的方式。
- 为绑定小说子任务首轮提供定向 `book_search_text` 与 `task_report`，在不增加配额的前提下把配额收尾轮次限制为报告提交。
- 改善 `start_task` 和 `wait_tasks` 的发现描述，使小说中的并行盘点、分范围查证等表达能找到现有委派能力。
- 用隔离的 DeepSeek 对照任务评估提示/发现调整，分别观察整书生成与局部剧情修改，并按真实报告、稿件提交和耗时判断效果。
- 保持子代理只读和显式委派。附件直接读取、长候选分段交付和并行写入不属于本次实现范围，仅在实验显示明确瓶颈后另行提案。

## Capabilities

### New Capabilities

### Modified Capabilities

- `background-agent-harness`: 增加绑定小说的主 Agent 面向作者的可选并行取材指导，同时保留显式启动、只读子任务和父 Agent 决定等待及写入的现有契约。

## Impact

- 主要代码：`electron/worker.ts`、`electron/agent/task-tools.ts`。
- 现有委派机制和诊断：`electron/agent/run-tasks.ts`、`electron/agent/tool-discovery.ts`、Harness 本地诊断。
- 现有委派行为基线：`openspec/specs/background-agent-harness/spec.md` 中显式只读委派、受限资源和按需报告要求。
- 验证：复用 `tests/e2e/task-delegation.spec.ts` 的基础设施回归覆盖；运行隔离的 DeepSeek 真实任务对照，记录真实稿件提交并人工核对剧情正确性。该对照属于效果验证，不以委派调用数增加作为成功标准。
