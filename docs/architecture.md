# Fiction Writer 技术导览

写小说不用先读这篇。Fiction Writer 的 AI 写作助手叫 Harness。如果你想知道它怎样读稿、什么时候真的改了文件，或者想亲手做一个写作工具或指南，可以从这里开始。

先记住一个区别：**Tool（工具）是程序能做的动作，Skill（技能）是写给模型看的做事指南。** 比如，「在稿件里找出所有提到铜钥匙的段落」靠工具；「先核对钥匙在哪章出现，再判断读者此时知道多少，没把握就只提疑问」适合写成 Skill。加载指南不会自动读稿、改稿，也不会给模型增加原本没有的工具。

## 桌面应用怎样工作

Fiction Writer 的编辑器可以离线使用，不需要配置模型。手动编辑和 AI 写作从不同的地方开始，但保存作品时都经过同一个工作区服务。

```text
桌面窗口（React 界面，CodeMirror 编辑器）
  │ 通过桌面桥接发消息（IPC：进程间通信）
  ▼
Electron 主进程（管理窗口、转发请求）
  │
  ▼
后台进程
  ├─ 工作区服务：读写本地 Markdown，通知界面更新
  └─ Harness：请求模型、执行工具，写稿时交给工作区服务
```

例如，手动按 `Ctrl+S` 时，界面把当前稿件交给后台保存，不经过模型。用 Harness 时，后台通过 Pi SDK 运行对话循环，由 Fiction Writer 接入模型、决定当前会话能用哪些工具，并执行模型提出的调用。**「稿件保存在本地」不等于「联网 AI 不会收到稿件」**：使用远程模型时，当前请求需要的提示词、稿件片段或工具结果可能会发给你配置的模型服务。

一场持续的对话叫**会话**（Session）；发送一条请求后，后台开展的一次工作叫**运行**（Run），其中模型和工具可以往返多轮。关掉 Harness 面板不等于停止运行；退出整个应用后，未完成的运行会标为中断，不会在下次启动时自动重做未确认完成的操作。

作品在 `data/library/`，会话在 `data/state/sessions/`，诊断日志在 `data/state/logs/`，模型配置和加密的 API Key 在 `data/state/profiles.json`。源码启动时 `data/` 在项目根；Windows 安装时 `data/` 在用户选择的根下，与程序目录 `app/` 同级。界面偏好仍在原 Electron 用户数据目录。配置和书库分别显式迁入，常规启动不读旧配置。

## 跟着一次写章请求走

假设你在小说工作区打开 Harness，说：「按大纲给已有的空白第一章写正文。」一次顺利的运行大致是这样：

1. **找对章、读对资料。** 会话已经绑定这部作品。模型可以用 `tool_search` 找到 `book_get_context`，确认第一章的标识，再读需要的大纲或设定。工具搜索只给出候选，找到的工具会在下一次模型请求中变得可用，并没有在搜索时执行。
2. **写当前目标。** 主 Agent 直接调用 `book_generate_chapter`，写章工具把 `write-chapter` 指南与相关资料交给正文流，不预登记。只准备资料时，Agent 自己写 Markdown 并直接保存，不启动正文请求。
3. **把预览和保存分开。** 生成中的文字可以先出现在编辑器里，但那只是预览。工作区成功保存才算写进稿件，随后会通知界面更新。工具被调用过、对话说「写好了」，都不能代替实际保存结果。

同理，书级记忆也不把聊天、草稿预览变成剧情事实。它可以找回有出处的旧情节，以及作者明确要求记住的约定；**计划中的伏笔不等于已经发生的情节**，已保存的作品才是核对故事事实的依据。详见[书级记忆规格](../openspec/specs/book-scoped-memory/spec.md)。

## Harness 现在有什么工具

下面的工具 ID 主要是给模型调用、给人查代码用的，不是需要作者手打的命令。普通作者直接说想做什么即可。**小说会话和普通目录会话的工具不同**：小说会话的稿件写入走专用工具，不提供通用文件改写和命令执行工具。

| 想做什么                       | 工具 ID                                                            | 使用范围和效果                                                                                                                                                                        |
| ------------------------------ | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 找工具或指南                   | `tool_search`；`skill_search`、`skill_load`                        | 两类会话都能找自己的工具；只有小说会话能查找和加载内置写作 Skill。见[工具发现](../electron/agent/tool-discovery.ts)、[Skill 目录实现](../electron/agent/skills.ts)。                  |
| 列出、搜索、读取文件           | `list_files`、`search_text`、`read_file`                           | 两类会话都有绑定目录内的只读操作。见[文件工具](../electron/agent/files.ts)。                                                                                                          |
| 修改普通目录里的文件或运行命令 | `write_file`、`edit_file`、`delete_file`、`run_command`            | 只在普通目录会话提供，会真的改文件或运行命令。见[文件工具](../electron/agent/files.ts)。                                                                                              |
| 查作品资料、找原文             | `book_get_context`、`book_search_text`                             | 读取当前稿件及版本，按需分页取用。                                                                                                                                                    |
| 保存资料及目录                 | `book_apply_changes`                                               | 直接保存主体、伏笔、大纲和目录，按实际分项回执区分成功、无需写入和冲突。                                                                                                              |
| 流式写章或精确修改             | `book_generate_chapter`、`book_patch_chapter`、`book_patch_asset`  | 保留长章的流式、取消与私有断点；定点修改用当前修订及唯一锚点。                                                                                                                        |
| 润色已有正文                   | `book_humanize_chapter`                                            | 用当前模型润色一章已保存正文，保留原剧情和 Markdown 结构，按修订提交。                                                                                                                |
| 保存或查看续写提示             | `book_work_note`                                                   | 可选会话笔记，不写稿、不是授权，也不是开写条件。                                                                                                                                      |
| 续接整书、回读暂存产物         | `book_resume_saved_goal`、`book_read_writing_artifact`             | 小说会话。前者只在符合条件的续接场景提供；后者凭会话里的产物引用分页回读，不是打开正式稿件。见[循环](../electron/agent/loop.ts)、[暂存产物](../electron/agent/writing-artifacts.ts)。 |
| 查前情、记住或忘记约定         | `book_memory_recall`、`book_memory_remember`、`book_memory_forget` | 小说会话。查询前情，或修改这部作品的长期约定，不改正文。见[书级记忆实现](../electron/agent/book-memory.ts)。                                                                          |
| 查公开网页                     | `web_search`、`web_fetch`                                          | 两类会话的主助手都能使用，需要联网，不改稿。见[网页工具](../electron/agent/web-research.ts)。                                                                                         |
| 把调查交给只读子任务           | `start_task`、`wait_tasks`；子任务用 `task_report`                 | 两类会话都可委派只读调查；子任务可以交报告，不能代替主助手写稿。见[委派工具](../electron/agent/task-tools.ts)。                                                                       |

表里列的是正常会话能遇到的工具，不是模型每轮都会收到的清单，也不是对外的 MCP 或插件接口。写章等内部模型请求还可以用自己的专用工具，例如补读旧章原文的 [`book_read_chapter`](../electron/agent/chapter-readback.ts)。

### 整书规划调查的轮次与交接

绑定小说里，显式 `planningResearch` 子任务当前上限为 8 个逻辑轮次（含收尾），每个新任务独立计数。这是候选值，不是实测最优值，也不是全书的请求次数或耗时上限。同轮可调用多次工具；连接补发和同轮恢复计入实际派发，不另占一轮。普通目录、未带该结构的查稿任务与主 Agent 不使用这个上限。调查提前答完就结束；用尽仍需继续时，保留最后有效报告和已交条目，按最新状态返回未证及待查点（`partial`）；无可交结果则为 `failed`。继续补查须由主 Agent 显式派新任务，不自动复制历史或延长旧任务。

`wait_tasks` 默认有进展即返；小说会话可传 `until="settled"` 等所选已知任务全部结束，仍受本次 `waitMs` 约束。准备时可先交独立材料。整书开写前，主 Agent 应核对全部相关调查的终态、必要依据和最终规划写入回执，之后再决定首章。这个顺序是写作指引，不是写入工具的拦截条件。

排查时按 `runId`、`taskId` 对比 `task.accepted.roundLimit` 和 `task.finished.roundsUsed`。`reason=task_budget` 是本项轮次耗尽，区别于等待到时、请求失败和作者取消。用 `lane=task` 的 `turn` 和 `spanId` 分别数轮次和实际派发。`task.wait_finished.activeCount` 只覆盖本次所选范围。用 `task.summary_dispatch` 核对终态摘要（无报告时看状态和原因），用 `task.finding_dispatch` 核对原文交接。结合 `tool.result_sent` 和 `workspace.document.committed` 对照选择首章调用的**主请求**，不要只看较晚的 `lane=draft` 或预览。缺少记录时不能推定已交付。

## 内置 Skill

| Skill                                                       | 什么时候用                                                                                               |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| [`write-chapter`](../skills/write-chapter/SKILL.md)         | 起草、续写或重写指定章节，也能指导插入新段落。关注叙述视角、与前后文的衔接，以及伏笔在本章可以透露多少。 |
| [`story-consistency`](../skills/story-consistency/SKILL.md) | 核对人物、场景、伏笔和大纲的关系。比如改了一次登场安排，再检查相关资料是否还对得上。                     |
| [`generate-novel`](../skills/generate-novel/SKILL.md)       | 从头写或补完一整部小说，沿用已有稿件，按实际保存的章节继续推进。不用于只写点名的一章或只讨论方案。       |
| [`humanizer`](../skills/humanizer/SKILL.md)                 | 润色已有章节，减少模板化表达，保留原剧情和人物口吻。由本轮润色工具完整加载，不自动应用到普通写章。       |

`skill_search` 查找名称和简介，`skill_load` 返回已注册 Skill 的工作流指令。内置资源位于 [`skills/`](../skills/) 下。开发用的 `.codex/skills/` 不参与 Harness 运行。

### 可编辑的写作指南

在「设置 → 写作指南」中调整创作技法。后台的 [WritingGuideStore](../electron/writing-guide-store.ts) 将总开关与单篇选择保存到数据根的 `state/writing-guides/settings.json`，将作者保存的 Markdown 放在同目录的 `overrides/`。没有覆盖时读取随包默认文件。主动清空会保留空文件，恢复默认才移除覆盖。切换开关不会删除内容。

- 六篇使用同一个文件栏。恢复本篇会直接清除当前覆盖和当时的草稿，恢复全部需确认。第六篇使用独立的 `outline-template.md`，旧版素材指南的覆盖文件留在磁盘，不参与读取或恢复。文件项和编辑区右下角只估算单篇文本，随草稿实时更新，不受开关影响。实际装配还要计算适用说明等开销。
- 主 Agent 规划整书时可以用 `skill_load(name=generate-novel)`。单独生成、扩写或重拟大纲时，可以用 `book_get_context(type=outline, documentId=outline, includeOutlineTemplate=true)` 取得现稿和修订，无需先加载整书 Skill。成功交接工作流或有效大纲页（含新书空大纲）后，只在下一次主请求按余量附加一份模板和规划说明。两入口同批去重。普通查询和直接保存不主动附加，未选用时不为此补发请求。
- 写章工具在起草、续写、插入和重写的正文请求中只选择前五篇。工作流、取材与输出额度确定后，[按篇装配](../electron/agent/guide-context.ts) 在剩余预算中优先选择完整的自定义指南。开关或保存从下一次新请求生效，原样补发沿用同一快照。
- 指南正文不进入 Skill 结果、工具历史、摘要或记忆。按实际请求的 `spanId` 检查 `writing.guide` 的篇目及状态。`dispatched` 表明已交给传输层，模型是否采纳与稿件是否保存要分别核对。

### 章节关联和伏笔

写章时使用作品已保存的大纲。已有目录时，在章节格写 `[第2章](chapters/真实章节ID.md)` 或 `<!-- chapter:真实章节ID -->`，也可在章节小节下单独放置标记。先写大纲时可以放一个唯一的 `<!-- beat:check-ticket -->`，建章时将 `check-ticket` 加入该章的 `beatIds`。旧表按目录序号和唯一的章名临时取用。改名、重排或同名造成歧义时，检查真实关联，读取不会替作者改稿。

例如把车票伏笔关联到第 2 章和第 8 章。卡片可按下面的格式写。

```markdown
## 可见线索

验票员把票角举到灯前。

## 回收真相

揭示事实：票角的压痕标出了站台。
```

把第 5 章才发现的压痕安排在第 5 章规划中。其他资料引用真相时，可在该独立段落前加 `<!-- reveal:真实伏笔ID -->`。分段与完整命题标注能保护对应内容，无法识别任意改写、暗示或未标记的结局。旧卡可继续保存，混写表象和谜底的卡在回收前不会整段送入正文。写完后重写早章时，词典的「读者已知」可能已更新，须按当时的实际前文判断。

排查时按 `runId`、`callId`、`spanId` 和目标文档指纹核对 `writing.context.plan`。查看 `kind` 区分章节标记、链接、情节点、旧表、词典和伏笔阶段。`selected` 是准备的资料，`skipped` 表示未命中、冲突、缺段或尚不可见。按每次交接的 `dispatched` 和 `budget` 区分实际采用的输入与预算省略。计数按资料片段汇总，独立核对 `writing.context.source` 和 `workspace.document.committed` 的修订，不能把补发次数、计划回收或提交次数当成已完成章数。

### 两组十章整书验收

使用 Node.js 24 先执行 `npm run build`，再运行 `npm run test:outline -- --preflight`。预检在独立 Electron 实例核对本机唯一的 `ds_for_test` 连接、其中的 `deepseek-flash` 模型行和默认指南，不请求模型。常规测试仅使用本地服务，`npm run test:outline` 无参数时跳过。

以下两条命令每条都会产生一次真实整书任务的费用。仅在明确要执行对应试次时使用。两次之间保持构建、配置与指南默认文件不变。

```powershell
npm run test:outline -- --live off
npm run test:outline -- --live on
```

两次使用相同的[合成指令和验收规则](../scripts/outline-trial.ts)。每次都会在 `data/state/outline-live/` 下新建独立书库和会话，终端会显示试次代号。用 `npm run test:outline -- --audit <试次代号>` 离线复核已有结果，无需再生成。只保留经审阅的脱敏结论，勿分享本地书库、配置、原始日志或会话。

核对两份 `report.json` 中的 `build` 和 `conditions` 是否一致，检查每组的单次运行、模型路由、指南派发、章节计划、伏笔阶段、写入回执和最终修订。关闭组的 `coverage` 统计明确关闭的次数，开启组统计实际发送的完整篇目。每篇全程缺少对应证据就保留缺口。第 5 章的推进可能来自本章计划，`progress` 只能证明有回收前的线索可用。逐章验读叙事是否完整，核对第 2 章埋设、第 5 章推进、第 8 章首次揭示和第 10 章主线收束。

## 想自己做一个？

目前没有从设置里安装自定义 Tool 或 Skill 的入口。下面是**从源码试改**的两条路。先拿一部测试小说练手，不用自己的正式稿件。

### 改写作方法：从 Skill 开始

如果想扩展工作流，比如让模型专门检查小说有没有突然换视角，可以新增一个 Skill 并复用现有的阅读能力。下面是 `skills/pov-check/SKILL.md` 的例子。

```markdown
---
name: pov-check
description: 检查章节叙述视角是否跳转，只列疑点，不改稿。
---

1. 只查作者点名的章节。先用 `book_get_context` 读相关原文；需要定位关键词时用 `book_search_text`。
2. 找出叙述突然进入另一个人物内心，或人物知道了此时不该知道的信息的地方。
3. 每个疑点列一小段原文和理由；证据不足就标「待核对」。不调用写入工具。
```

文件顶部两条是目录信息：`name` 要和文件夹同名，`description` 说明何时用它。把 `pov-check` 加到 [`electron/agent/skills.ts`](../electron/agent/skills.ts) 的 `names` 名单，再在 `aliases` 给它加上「视角检查」「串视角」等好搜的词。**只放一个文件夹不会自动注册。** 参考 [`skills.test.ts`](../tests/skills.test.ts) 验证找得到、也能按名称加载。用 `npm run dev` 重新从源码启动后，可以问：「请用 pov-check 检查第二章，只列疑点，不改稿。」新增的 Skill 不会自动插进每次写章请求。

### 增加一个程序动作：写 Tool

例如想准确数一小段文字里「灯」出现了几次。这种结果适合交给程序，不用让模型猜。从一个只处理传入文本、不碰文件的工具开始。下面是 `electron/agent/count-phrase.ts` 的示例：

```ts
import { object, str, type LocalTool } from './local-tool.js';

export const countPhraseTool: LocalTool = {
  name: 'count_phrase',
  description: '统计传入文本里某个词语的出现次数，不读取稿件。',
  discovery: { purpose: '统计词语出现次数', aliases: ['数词频', '数某个词'] },
  schema: object({
    text: str('照原样提供的一小段文字', 4000),
    phrase: str('要统计的词语', 80),
  }),
  async execute({ text, phrase }) {
    return { count: text.split(phrase).length - 1 };
  },
};
```

- **它是什么？** `name` 是工具 ID，`description` 告诉模型什么时候用，`discovery` 让它能按常用说法搜到。`schema` 是填参说明：要给哪段原文（`text`），要数哪个词（`phrase`）。`execute` 才是实际做事的代码。这个例子只统计传入的那一段，按原样匹配，不计重叠；它不代表整章词频。
- **在哪里接上？** 在 [`electron/worker.ts`](../electron/worker.ts) 引入 `./agent/count-phrase.js`，在小说专用工具清单组装完之后、加入网页工具之前加 `tools.push(countPhraseTool)`，小说和普通目录会话的主助手就都能找到它。把 ID 加到 [`tool-discovery.ts`](../electron/agent/tool-discovery.ts) 的 `readTools`，让搜索结果把它标成只读；这个标签不会自动把工具交给子任务。
- **怎么知道它真的跑了？** 先用 [`tool-discovery.test.ts`](../tests/tool-discovery.test.ts) 的方式测试能搜到它、搜索并不执行，再用「请用 `count_phrase` 数『灯灭了，另一盏灯亮了』里的『灯』」试一下。工具应返回 `{ count: 2 }`，可以在本地测试里直接验证。试用时展开 Harness 的「工具活动」，确认 `count_phrase` 已完成，不只看模型最后一句回答。

## 想继续看源码

- 界面怎样把读写请求交给后台：[桌面桥接](../src/bridge.ts) → [主进程](../electron/main.ts) → [后台入口](../electron/worker.ts) → [工作区服务](../electron/workspace.ts)。
- 模型怎样调用工具和收到结果：[Harness 循环](../electron/agent/loop.ts) · [模型连接](../electron/agent/provider.ts) · [Harness 规格](../openspec/specs/background-agent-harness/spec.md)。
- 正文怎样从预览变成正式稿件：[章节生成](../electron/agent/draft.ts) · [小说写作流程规格](../openspec/specs/novel-writing-workflows/spec.md) · [桌面写作回归测试](../tests/e2e/local-whole-goals.spec.ts)。

[中文 README](../README.md) 有启动步骤，[AGENTS.md](../AGENTS.md) 有贡献规则和诊断方法。
