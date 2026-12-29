# 写章响应头与首载荷时限：离线验证与 Gemini 试点

两个试点互斥，均复用下文的四题、12 对、派发和时间上限与隔离规则。只有显式传入 `--live` 才会实际发出模型请求；生产策略不随试点变化。

生产环境的正文流默认与响应头试点 B 组一致：响应头 60 秒、获头后首载荷 60 秒、空闲 60 秒、总时限 300 秒。为复现实验，响应头试点 A 组和首载荷试点两组仍使用 30 秒响应头时限。

## 响应头 30 / 60 秒对照

```powershell
npm run trial:chapter -- --headers
npm run trial:chapter -- --headers --offline
# 仅在另行授权后执行一批，可能收费
npm run trial:chapter -- --headers --live
```

- `--headers` 只延长 B 组正文流的响应头等待。A 为 30/60/60/300 秒，B 为 60/60/60/300 秒，依次是响应头、首载荷、空闲、绝对总时限。无窗口入口和预算与下文相同。目录前缀为 `chapter-live-headers-` 或 `chapter-offline-headers-`，报告 `phase: headers`。不能与另一个试点拼批。
- 直接比较原流 `headersMs`。无头的 `headers` 超时仅记录 `requests[0].headersLowerBoundMs`（观察至终止的时长），不纳入收到头的分位数。头后增量仍单独测量，不能用首预览时间代替响应头或首载荷。
- `lateHeaders` 表示 B 组原流在 30 至 60 秒之间获头，恰在边界的样本另列；`lateProgress` 表示这些请求随后确有有效增量，`lateDelivery` 还要求 HTTP 200、正常终态、无替代生成及唯一提交与最终修订一致。B 组 `extraHeaderWaitMs` 是首发在 30–60 秒新增窗口中实际观察到的头前等待合计（包括等到截止仍无头的请求，每次最多 30 秒），不是章级净成本。
- `pairedDeliveries` 分列双成功、仅 A、仅 B 和双失败（零次类别可省略）。时差只在两臂均有对应数据时计算。B 在 30 秒后写成不证明同题 A 原本一定能写成。

## 首载荷 60 / 120 秒对照（不带 --headers）

问题是：收到 HTTP 响应头后多等最多 60 秒，能否让慢启动的**原始整章请求**完整写成，减少拆段与等待？生产默认仍是 60 秒。实验不是给普通会话设置超时的入口。

## 离线复现

在仓库根目录使用 Node.js 24 和已安装的锁定依赖。以下命令不需要模型配置，不发外部模型请求：

```powershell
npm run trial:chapter
node --import tsx --test tests/chapter-deadlines.test.ts tests/chapter-pilot.test.ts tests/writing.test.ts
npm run trial:chapter -- --offline
```

无参数或 `--plan` 仅打印固定顺序和上限。第一项测试文件在可控时钟下让 GenAI SSE 流分别延迟 59、61、90、119、121 秒，并检查一直静默的流能否被计时器主动取消。`--offline` 则用内存中的固定 SSE 回复跑完整书库、工具和提交路径。**夹具的耗时、字数和用量不代表真实供应商**。正常结果为 `mode: offline`、`cut: null`、`validPairs: 12`、`conclusion: fixture_only`。

## 真实试点（另行授权，可能收费）

仅在确认允许本批次的外部发送和费用后，才在 Windows 运行以下命令。无须启动桌面 Writer，无须打开浏览器或操作窗口：

```powershell
npm run trial:chapter -- --live
```

- 使用本项目本机已保存的唯一 `gemini_for_test` 连接，须只有一行 GenAI 模型并允许 `xhigh`。无窗口 Electron 用系统加密存储解析该连接；不更换活动供应商，不将密钥写入命令、报告或样本目录。缺失或歧义时先修复配置，不自动换模型。
- 真实发送范围是四个合成题面及写章所需的合成资料、随包写章指令和五篇默认正文指南。每轮每题跑一对，三轮串行，AB、BA 各六对。每个单元新建独立书库和会话。外层脚本只调度一次写章工具；实际正文、必要的分段规划和恢复均由同一供应商处理。不会生成整书、联网查资料或重放用户会话。
- 固定 `xhigh`、相同题面输入和首发输出上限 8,320。只有正文流头后首载荷时限 A/B 分别为 60/120 秒；头前 30 秒、空闲 60 秒、单请求总计 300 秒不变。片段沿用该臂时限，篇幅和输出预算仍按原规则计算。执行期间不要切换连接、更改配置、指南或工作区源码。
- 整批最多 **24 个整章首发、96 次模型实际派发、2 小时**。连接补发、断流重取、分段规划、片段均占总额。第 96 次仍可在剩余时间内完成。额度不是金额上限，实际费用取决于网关计费。
- 按 **Ctrl+C** 请求中止并等待进程退出和报告写完。到时、中止或失配不补抽、不续批。强杀或断电可能丢失报告和清理机会。再次运行命令是新批次，不能拼作同一批。无报告不能判定未发生派发。

## 如何复核

终端会打印本次目录：`data/state/chapter-offline-<随机值>/` 或 `data/state/chapter-live-<随机值>/`。只在本机查看 `<配对号>-<A或B>/library/<书ID>/chapters/first.md` 和同单元的 `state/sessions/`。不要提交、上传样本、会话、原始诊断或配置。`report.json` 是单独的脱敏摘要，复核后才分享。

1. 核对 `mode`、构建标识 `build`、`cut`、`originals`、`sends`、`validPairs`。`cut` 非空表示提前结束（时间、人工停止、额度、条件变化、服务不可用或执行错误）。检查 `pairs` 中的 `partial`、`unstarted`、`unknown`、`mismatch`。只比较可信配对；差值为 B 减 A，缺失指标保持 `null`。
2. `rows[].requests` 按实际派发排序；`index` 从 1 开始，`from` 指能关联的原请求序号。`policy` 是本次正文流阶段值，`readback` 分段规划没有该策略。`waitMs = firstPayloadMs - headersMs`，零有效；`first_payload` 超时只给已观察下界 `waitLowerBoundMs`。`firstEventMs`、正文预览、思考或总耗时都不是这个差值。
3. `lateProgress` 仅看 B 组原始首发头后超过 60 秒、在 120 秒内首次进展的情形，恰落在边界的值另标 `atBoundary`。`lateDelivery` 还要求原流正常结束且未借助替代生成，工具回执、唯一提交和非空磁盘修订相符。`delivery: confirmed` 可以来自恢复，不能单独当作延长等待的收益。`commits` 大于 1 必须单查。
4. 比较两臂首次后端预览、正式提交的中位数、最近秩 P90、最大值及样本量 `n`，并逐个查看 `slowOrBoundaryPairs`。`clearedBeforeCommit` 标识预览曾在落盘前被清理。提交率、300 秒内提交率和拆段率以该臂实际首发数为分母，300 秒只是统计窗口。`estimatedInput` 是估算；`usageTokens` 是每次可见的最后一个 GenAI `totalTokenCount` 之和，有缺失则汇总为 `null`，不作为账单。
5. 本地逐章对照 `scripts/chapter-deadlines/plan.ts` 中对应 `topic` 的起点和停点，特别查看拆段接缝。在独立的本地复核副本按配对号和臂记录 `review` 的 `repeatedOpening`（重写开头）、`repeatedJoin`（接缝重复）、`omission`（漏情节）、`unfinished`（未完稿）。有问题填 `true`，明确无问题填 `false`，未核验留 `null`；不粘贴正文，不自动调用模型审稿。

没有晚到原流成功、缺对或截尾时不能宣称两臂等效。即使出现 `late_delivery_observed_review_required`，也不能据此断言某次 A 请求一定可救；仍需复核慢样本、拆段成本、等待尾部、质量与写入安全。扩大试验或调整生产参数是独立决定。

离线夹具与此前的整书首章试写均不计入真实配对。每次真实运行独立解读，不能根据上一批的超时猜测本批结果。

## 空白小说到第一章：整书会话对照

这是另一条入口，**不是**上述 12 对的固定单章试点。两组用相同的书名、简介和原始指令，分别执行一次真实的 `book.create`、`session.create` 和 `session.start`。实际主模型自行调查、委派和规划，可能分批建立目录，不要求先凑齐 200 个目录项。每组首次写章工具提交正文并持久化回执后，核对章号为 1、修订相符、正文非空，再请求停止。目录、预览和断点不触发停机；异常提交中止并标为未通过。不得将整书规划耗时或两组自主产生的不同材料解释为头前等待差。

使用 Node 24，在仓库根目录执行。仅 Windows 本机隐藏 Electron，使用项目 RPC，不需要点击界面：

```powershell
npm run build
npm run trial:whole-headers -- --offline
# 仅在作者明确授权发送该输入与真实费用后：
npm run trial:whole-headers -- --live <本机私有输入文件路径>
```

- 输入文件使用无 BOM 的 UTF-8 JSON，字段 `title`、`summary`、`prompt` 均为非空字符串，按原文提供，不含首尾空白。保存在 Git 忽略目录，不把输入、稿件、原始日志、连接或凭据提交到仓库。
- 离线模式只用本地 GenAI 夹具验证空目录、写章和停止，不代表网关或写作质量。真实模式从当前项目已保存的唯一 `gemini_for_test` GenAI 模型行选择 `xhigh`，开放正常 Harness 网络调研能力。不要同时启动其他试验或修改构建、指南和配置。
- 只运行一对，顺序 A → B，响应头分别 30/60 秒，正文首载荷、空闲、总时限固定 60/60/300 秒。每组 48 次实际模型派发、60 分钟上限，含主、子及恢复请求；网页请求另计。Ctrl+C 请求中止。不会自动补抽或扩批。
- 本机输出在 `data/state/whole-headers-{offline,live}-*/`。先看 `report.json` 和各组的 `summary.json`，再对照会话工具回执、第一章文件及同一 worker 的修订。停机目标为 `verified=true`、`stop=chapter`、`firstOnly=true`、`dispatchesAfterCommit=0`。分别检查每次起草的原请求、恢复或再次调用；最终写成不能替代首发结果。用量仅累计可见字段。退出后清理临时模型连接及加密状态文件；异常终止检查残留，不自动重启。

### 连续写到第 10 章

在整书对照命令的模式参数前加 `--ten`；原有不带此参数的首章模式不变。仍发送作者的原始整书指令，不改成十章任务。两臂顺序为 B（60 秒）→ A（30 秒），每组从新书、新会话独立开始。每臂最多 64 次实际模型派发、60 分钟，不因失败或章节不足自动补跑。

```powershell
npm run build
npm run trial:whole-headers -- --ten
npm run trial:whole-headers -- --ten --offline
# 仅在明确授权后运行，真实模型和网络调查可能产生费用
npm run trial:whole-headers -- --ten --live <本机私有输入文件路径>
```

- 离线夹具先建 11 个目录项，只写前 10 章。真实会话不预建任何资料，交由主 Agent 自行推进。每次持久化写章回执后，核对稳定章号、身份、非空修订；第 1–10 章齐备即触发停止。同章重复回执不会多计。越界、异常修订或重复正式交付不能算完整验收。
- 实验目录前缀为 `whole-headers-{offline,live}-ten-`。查看 `targetOnly`、`receiptMatches`、`dispatchesAfterCommit` 和 `verified`。先看 `drafts[].firstAttempt` 的原始整章请求，按 `order` 关联后续工具重试，另列分段与其他派发；同一章重试后成功不等于首发成功。失败章若无成功提交可供关联，章号可能未知，不按猜测补齐。
- `lateCount` 指 B 的原始整章首发中在 30–60 秒内（不含边界）获头的次数；`lateDelivered` 还要求该原请求成功、无替代生成且提交证据与终稿一致。未获头样本用下界表示。主循环、调查子任务慢响应单列，不作为正文获益证据。两次 Run 的章节互相依赖，不能当作 20 个独立随机试验。

### 单独补测一组

试验中断后，**仅在另获明确授权时**才使用 `--arm A` 或 `--arm B`。参数置于可选的 `--ten` 之后、`--offline` 或 `--live` 之前。以下为十章 A 组的例子：

```powershell
npm run trial:whole-headers -- --ten --arm A
npm run trial:whole-headers -- --ten --arm A --offline
# 显式授权后才运行，会产生模型费用
npm run trial:whole-headers -- --ten --arm A --live <本机私有输入文件路径>
```

每次命令只启动所选臂的一次新 Run，保留原书库和失败批次，不使用已生成材料。补测目录名含 `supplement-A-` 或 `supplement-B-`，报告中 `supplemental` 为真，`order` 仅含一个组别。每次都重新执行真实准备阶段，适用对应的单臂派发和时间上限。必须同时披露原批和补测终态，不能把多次尝试拼成同一 Run 或只保留写成的样本。
