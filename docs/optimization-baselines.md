# Fiction Writer 优化对照复测

本页是维护者的离线实验说明。不要用个人书库、模型配置或在线试验替代合成输入。**先核对 Agent 的可选路径和行为，再比较工作量，最后看时延。** 固定脚本不是生产工作流；测试轮数、交接证据、指标和超时都不对作者或 Agent 生效。发现新增阻止、强制步骤或降级时撤回候选，不调小输入或修改参照来换取通过。

## 准备与版本

在带有这些脚本的调度仓库根目录运行 PowerShell、Node.js 24、`npm ci`。以下示例使用两个新的、可丢弃的本地副本；若目录已有内容请换两个新名字。不要把副本放进 Playwright 会清理的 `test-results/`。安装依赖和准备 Electron 需要可用缓存或构建环境，实验不需要真实服务。

```powershell
$A = 'release/optimization-lab/A'
$B = 'release/optimization-lab/B'
$commit = git rev-parse 'V1.0.9^{commit}'
$other = $commit   # A/A；以后另建 B，改成 git rev-parse <候选提交>
foreach ($item in @(@{root=$A; rev=$commit}, @{root=$B; rev=$other})) {
  if (Test-Path -LiteralPath $item.root) { throw 'Use an empty destination' }
  git clone --local -c core.autocrlf=false --no-checkout . $item.root
  if ($LASTEXITCODE) { throw 'Clone failed' }
  git -C $item.root checkout --detach $item.rev
  if ($LASTEXITCODE) { throw 'Checkout failed' }
  Push-Location $item.root
  try {
    npm ci --no-audit --no-fund
    if ($LASTEXITCODE) { throw 'Dependency installation failed' }
    npm run build
    if ($LASTEXITCODE) { throw 'Build failed' }
  } finally { Pop-Location }
}
```

A 必须是 `649564624605e2f5917656b231067e6476ad595c`。B 必须与显式传入的完整提交相同，不接受未提交的产品源码。`00a0e41` 虽然应用源码相同，包版本却是 1.0.5，不能作为 1.0.9 的发行目录。B1–B4 调度器为每侧重新编译独立后台、复制同一份 `tests/optimization/`、检查指纹并从本版加载模块。两侧不共用 `dist*`、库或 Session。不要从测试副本反向复制产品文件。正常结束清理生成的临时构建和样本库；保留两个工作副本供重测。

在调度仓库用以下命令检查整个测试工具及小型回归（普通项目的两个 TS 工程不包含这些测试文件）：

```powershell
npx tsc -p scripts/optimization/tsconfig.json
node --import tsx --test tests/optimization-baselines.test.ts
```

## B1–B4 对照入口

`node --import tsx scripts/optimization/run.ts <A> <B> <B完整提交> <场景> [模式] [档位] [--probe]`。以下命令每次独立运行；不要并行跑性能套件。先 A/A，再在相同设备、环境和夹具下换 B 做 A/B。首次运行下面的函数定义，后续示例共用。

```powershell
function Compare-Writer {
  node --import tsx scripts/optimization/run.ts $A $B $other @args
  if ($LASTEXITCODE) { throw 'Check identity, coverage and behavior before timing' }
}
Compare-Writer smoke screen
foreach ($i in 0..2) {
  Compare-Writer summary screen $i
  Compare-Writer search check $i
}
Compare-Writer recall check 2 --probe
Compare-Writer snapshot check 2 --probe
Compare-Writer choices check 0 --probe
Compare-Writer chapters screen 0
Compare-Writer chapters screen 1 --probe
Compare-Writer chapters screen 1
Compare-Writer window check 0 --probe
Compare-Writer assembly screen 0 --probe
Compare-Writer assembly screen 0
Compare-Writer recovery check
```

| 场景                  | 固定输入和扰动                                                                             | 结果与计时范围                                                                                                   |
| --------------------- | ------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `smoke`               | 10 章 × 1,000 UTF-16 码元                                                                  | 从调用到取得全部 10 章统计；核对装配来源和同版波动                                                               |
| `summary` / `search`  | 0、1、2 档分别为每书 100 × 5,000、1,000 × 1,000、1,000 × 5,000；两本、并发 4               | 首次、重复、将一章改为空白、仅淘汰正文、清空索引。每次工具调用单独计；搜索计首页，下一页另核对，不与统计混合预热 |
| `recall` / `snapshot` | 同三档和扰动，末章为目标                                                                   | 从独立召回或传入已有文档到得到结果，后者不含准备快照。核对顺序、来源、修订、摘录；`--probe` 额外记录评分条数     |
| `choices`             | 同一有效修订直接修文，或补查、压缩历史后重读、扩大范围再改；另有委派中独立写材料及说明阻碍 | 各路径按自己的工具目录、请求、提交及回执比较，不能拿短路径约束长路径                                             |
| `chapters` / `window` | 0 档 3 章，1 档 20 章；另用 199 次有进展的读、一次修订和正常回复跨窗口                     | 从启动 Run 到等候结束，不含建库和终稿核对。核对实际写入、指令、201 个逻辑轮和窗口交接，不按 HTTP 数推断          |
| `assembly`            | 可选资料 60 块、重叠原文、8 份任务报告，另验 Unicode、转义和预算临界点                     | 分开计同步 fit 和资料试装、证据及报告处理；不含网络。`--probe` 的同一序列化只在所属模块累计一次                  |
| `recovery`            | 5 个独立临时库，真实编译 Worker + Node 测试端口 + 仅回环 Chat SSE                          | 比较实际协议负载、尝试、磁盘字节、断点、回执与审阅；不作真实供应商或桌面启动结论                                 |

B4 通过 Worker 的测试端口在隔离进程中模拟退出，只对本地合成库运行。控制器每个子进程的 300 秒看门狗只作测试超时分类，不改变任何产品窗口、网络重试或工具规则。

`check` 只回放行为。`once`、`screen`、`measure` 在回放通过后，分别再跑 1、3、30 对，交替 A/B 与 B/A。每次计时使用新进程，按场景内部顺序预热，不清 OS 文件缓存。比较器对同一阶段做逐项内存核对，不将正文落入报告；计时样本在操作后再核对结果。特殊探针只改独立副本中的临时编译输出。`--probe` 先在两侧比较普通行为，再各自对照插桩行为；若锚点失配、本版 API 不兼容、结果不符或干扰显著，停止使用该组测量，保留问题，回到无探针运行。回退无需修改安装版或作者数据。

### 读报告

- `test-results/optimization/` 中每次写新 JSON。`passed` 表示本次检查无已发现的差异和运行错误，不表示提速。`calibration` 表示同版。先看两侧身份、`comparable`、`changes` 和 `failures`；`pair=0` 是行为回放，不进入 `samples` 或时延分布。启动或身份核对失败时命令非零退出，不输出比较结果。只报告固定差异类别、位置或计数；不要粘贴原始请求、异常、配置或本机路径。
- `observed` 是核对阶段（含探针、直接读取参照或克隆）的工作量，不是性能结论。`samples` 是后续独立样本；`statistics` 只用两侧都成功且存在该指标的配对，`delta` 为 B−A。时长为 ms；字节为 B，RSS 峰值为本进程截至该阶段的高水位，非单操作增量。`first`、`repeat`、`changed`、`evictBodies`、`discard` 不混合。文件读取为应用层观测，缓存命中不代表没读文件。
- `budget`、`writing`、`evidence`、`task` 的 `bytes` 和 `serializations` 按指定模块累计；`fit1`、`writing1`、`task1` 等是相应函数第几次调用的含内部工作量观测，不与模块累计值相加。进程 CPU 受采样精度和并发影响；0 不代表没有工作。UTF-8 字节不是计费 token。脚本 `handoffs` 仅模拟交接，不冒充网络派发。B4 的 `dispatchMs`、`previewMs`、`commitMs` 自首个启动请求起计到外部观察者收到事件；`headersMs`、`payloadMs` 从正文传输开始计。阶段可能重叠。
- 先用同机 A/A 至少三对成功操作记录各指标最大绝对配对差 `noise`，看候选前冻结该值。候选中位配对差未超过该值、无同条件校准、样本不足或有未解释的失败时不宣称收益。初筛列中位数和范围；发布指标每组至少 30 次可比成功操作再报 P50、P95（向上取整秩）和最大值。单独列出失败、取消、超时和不可比数量。不要把跨窗口的不同轮次拼成一个分布。

### B4 中断清单

| 边界                   | 复测与可确认的事实                                                                                                                                                               |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 装配后未派发、连接补发 | `run-tasks.test.ts` 在交接前取消，不确认报告；`recovery` 正常组在提交后的请求收到响应头前断开，比较重发负载、实际派发数和唯一替换                                                |
| 预览、私有完整片段     | `writing.test.ts` 中断生成再加载私有断点，区分不完整流和可复用完整片段，不能算正式保存                                                                                           |
| 发布意图、替换前       | `index-commits.test.ts` 用 `beforeReplace` 干预；写章时还需核对 `publish.revision` 和旧稿。没有在该点做跨进程崩溃就标未验证                                                      |
| 文件替换后、回执前     | `recovery` 挂起 `afterReplace`，检查磁盘和私有断点，再让专用 Worker 异常退出。仅重开、继续、要求独立重写、外部改后继续分别从头构造。应保留现稿，未确认审阅显示不完整，不补造回执 |
| 回执后、清理前         | 核对会话 JSONL 与私有断点是否同时存在；进一步故障试次需在隔离构建中于回执追加完成后、断点移除前中断。没有该试次不以正常退出代替                                                  |

### 复用原始夹具

在每个已构建副本根目录**分别**执行，轮换顺序，记录运行版本。旧批量脚本有自己的顺序和摘要计算成本，不与独立用例的时钟合并。脚本仅打印合成统计，常规测试只运行小样本。

```powershell
node --expose-gc --import tsx tests/batch-performance.ts 1000 5000 4
$env:FW_RUNTIME_MEASURE='1'
try { node --import tsx --test tests/runtime-performance.test.ts } finally { Remove-Item Env:FW_RUNTIME_MEASURE }
node tests/recovery-performance.mjs
node --import tsx --test tests/batch-work.test.ts tests/chapter-memory.test.ts tests/book-memory.test.ts tests/index-commits.test.ts tests/run-tasks.test.ts tests/model-transport.test.ts
```

## B5 独立桌面复测

在专用副本根目录、独立 PowerShell 进程中运行。保持 `--workers=1`，显式指定 Playwright 输出目录，避免默认清理上面的对照报告。记录 Electron 实际版本、窗口、节流、缩放和后台负载。下例是初筛，普通构建与三个探针构建互相隔离，每种探针后恢复普通构建。

```powershell
$env:FW_E2E_SHOW_WINDOW='0'
$env:FW_E2E_UNTHROTTLED='0'
$env:FW_E2E_WARM_OPENS='3'
$env:FW_E2E_EDITING_SAMPLES='5'
$env:FW_E2E_SAVE_SAMPLES='3'
$env:FW_E2E_RUNTIME_VISITS='3'
npm run build
npx playwright test refresh-performance.spec.ts -g 'S0 first' --workers=1 --output=test-results/refresh
foreach ($suite in 'editing','save','runtime') {
  $flag='FW_E2E_'+$suite.ToUpper()+'_PERF'
  try {
    node "tests/e2e/$suite-probes.mjs"
    if ($LASTEXITCODE) { throw 'Probe build failed' }
    Set-Item -LiteralPath "Env:$flag" -Value '1'
    $filter = switch ($suite) { 'editing' {'source-50k|split-200k|split-review'} 'save' {'readback in 1000'} 'runtime' {'.'} }
    npx playwright test "tests/e2e/$suite-performance.spec.ts" -g $filter --workers=1 "--output=test-results/$suite"
    if ($LASTEXITCODE) { throw 'Desktop check failed' }
  } finally {
    Remove-Item -LiteralPath "Env:$flag" -ErrorAction SilentlyContinue
    npm run build
  }
}
npx playwright test autosave-performance.spec.ts reading-position.spec.ts autosave.spec.ts edit-review.spec.ts writer-harness.spec.ts -g 'thousand-chapter editing|restores chapter and viewport|ten chapters, a matching|save twice without|preparation writes' --workers=1 --output=test-results/ordinary
$env:FW_E2E_UNTHROTTLED='1'
$env:FW_E2E_RUNTIME_LOAD='1'
npx playwright test runtime-load.spec.ts --workers=1 --output=test-results/load
```

- 输入到编辑事务结束、状态栏更新、预览 DOM、Paint 事件、实际显示分开报告。记录草稿、滚动、撤销、保存确认和审阅结果，`save-metrics.json` 在对应测试输出中。区别打开、隐藏侧栏时的拉取、旧正文克隆和总流量估算。`runtime-load` 强制隐藏，不把解除节流的组合负载并入默认节流分布。
- 可见组另开环境，确认允许占用桌面才设 `FW_E2E_SHOW_WINDOW=1`、`FW_E2E_UNTHROTTLED=0` 重跑编辑探针。原生输入法需 Windows x64 开发者命令行、`cl.exe`、微软拼音中文模式，另设 `FW_E2E_PINYIN=1` 后跑 `npx playwright test windows-pinyin.spec.ts --workers=1 --output=test-results/ime`。核对候选确认、未确认拼音、失焦、切章和最终磁盘内容。未逐帧确认则可见绘制仍未知。
- 启用本地检测前后内存需要预置匹配的离线权重和隔离安装根。无权重不启动准备、不下载、不取用用户目录。可用时断网，在同一合成书上记录主进程、Renderer、Worker 的初始、首次检测后和空闲恢复后工作集；与未启用的独立试次比较，记录失败。仅有 ONNX 图文件不代表检测可用。

## B6 Windows x64 发行（显式、静态核对）

### 发行输入与产物

使用上文的两个干净副本及完整提交号。02A 比较时，A 是 `V1.0.9`，B 是同版、同锁文件、仅改变 ONNX 收集及相应验收工具的候选提交。不要直接使用版本为 1.0.5 的调度仓库构建候选。使用 `core.autocrlf=false`，避免改变随包指南的原始字节。两侧各自执行[发行流程](windows-release.md)，或为 A 指定已核实的原包和匹配解包目录。不同副本不能共享构建输出。B6 拒绝已跟踪改动和未忽略的新文件；构建前同样要检查源码及被忽略的输出目录，不能凭事后干净状态证明构建来源。

从带有本次脚本的调度仓库运行。`$seven` 指向可信 `7za.exe` 的绝对路径；清单输出在 `test-results/optimization/`。以下 A 的示例使用原包及其解包副本，不是已安装的程序。缺少历史产物时另建同版参照，明确记为重建包，不沿用原包的摘要。

```powershell
$setup = 'release/Fiction-Writer-Setup-1.0.9-x64.exe'
$archive = 'release/build-v1.0.9/app-64.7z'
$app = 'release/build-v1.0.9/acceptance/app'
$setupB = Join-Path $B 'release/Fiction-Writer-Setup-1.0.9-x64.exe'
$appB = Join-Path $B 'release/win-unpacked'
# 单侧：提供已有归档，或把归档参数替换成 auto
node --import tsx scripts/optimization/distribution.ts $A $commit $setup $archive $app $seven
# 双侧：共用同一个 7za，重新核实两份最终 Setup，不读取旧报告推断差额
node --import tsx scripts/optimization/distribution.ts $A $commit $setup auto $app $seven --compare $B $other $setupB auto $appB
```

- `auto` 从每次最终 Setup 定位 `windows.nsi` 原样嵌入的 7z，核对起始头、下一头、范围与唯一性，临时文件用后清理。显式指定的归档必须逐字节相同。用 7za 逐个成员输出到内存，与程序负载目录相对路径和 SHA-256 核对；不启动应用、不覆盖目录、不上传。错包、歧义、缺失或额外成员均不出具成功记录。
- 对两侧分别核对包内及 EXE 版本、x64、签名、锁文件、配置与检查脚本指纹，各运行自己的 `check:win`。有不可比条件时返回非零，比较报告的 `byteDelta` 为空。逐项审核提交差异和两个配置，不把所有字节差都归因于 ONNX。
- `manifest` 是实际文件；`logical` 展开 ASAR，引用的解包文件只算一次。`-comparison.json` 用路径指纹区分新增、移除、移位和内容变化。02A 预期只移除 11 个非目标文件，保留四个 x64 指纹。若程序 EXE 因嵌入新的 ASAR 头摘要而变化，单独核实其余字节，不忽略整个 EXE。分别报告 Setup、归档、程序文件及容器开销（MB = 1,000,000 B）。固实归档不分摊成员压缩量。165 MB 是工程目标，不是行为验收的替代品。

### 安装验收（单独执行）

使用无 Node.js 的一次性 Windows x64 普通账户，按[安装清单](windows-release.md)验证空白安装、升级、卸载和重装。只把停止应用后的 `app/` 快照交给维护者环境，绝不复制同级数据根。以下命令在候选自己的 `check:win` 基础上逐文件核实安装快照，仅额外允许安装标记和卸载器，单列其长度。`installedTested: false` 表示脚本本身不执行安装或验证功能，即使提供快照也要另记人工结果。

```powershell
node --import tsx scripts/optimization/distribution.ts $B $other $setupB auto $appB $seven --installed $installedAppSnapshot
```

`npm test` 只跑小型回归，不会启动这些打包、安装、模型下载或真实网关试验。以下回环夹具只在调度端显式启动；每次用新目录，按 Ctrl+C 停止。使用同机隔离账户或为隔离环境提供同端口的回环转发，不开放公网监听。不要在个人书库或已有数据根上运行。

```powershell
node --import tsx scripts/optimization/installed-fixture.ts direct release/b6-direct-A
```

将新目录的合成 `library/harbor` 放入**空白验收根**的 `data/library/`。每条路径、每个版本从相同种子、空会话与同配置开始。用正常界面配置自定义 Chat，地址为输出的 `/v1` 端点，模型名可用 `b6`，密钥使用与回复、工具名及随机 ID 不会重叠的长合成占位串；过短的值可能误触既有凭据回显保护。打开“港口”的小说会话，不用开发 RPC。分别用以下首参数和新目录运行：

- `direct` 和 `investigate`：均要求“把第一章第二段的铜铃改成银铃。其他文字保持不变。”分别直接修改，以及阅读、搜索、重读、扩大范围再改。各自对照 A/B 的首轮和后续工具摘要、流式请求、回执、实际文件与重开结果；两条路径间不要求调用次数相同。
- `research`：要求加载内置规划 Skill 并委派核对夹具船闸开放时间。确认按需发现、子任务 `web_fetch`、网页正文到达、报告和父任务等待，不把回环页面成功解释为外部搜索服务可用。
- `detector`：仅在合法、同版测试权重已准备且本地模式生效时要求检测整书。断开外网、保留回环，确认短章和分段长章的逐章评分指纹、模式、无下载和稿件未变；重启后另开会话复测。重启时的无工具 Dreams 整理请求由夹具单独回复 `null`（不更新笔记），不计作前台检测步骤；其他未预期的无工具请求仍视为不匹配。API 成功及失败由独立协议夹具验证，不能替代安装版原生推理。

分列首次打开到书库可操作、首次 AI 到本地派发及首个有效载荷，不与源码构建混算。只记对应版本、观测条件、计数、摘要和异常类别；缺真实账户、权重或安装条件就标未验证，不记录请求、配置、路径、凭据、稿件或原始诊断。
