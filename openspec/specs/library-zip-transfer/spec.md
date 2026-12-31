# Library ZIP Transfer Specification

## Purpose

规范个人书库中小说稿件的 ZIP 导入与导出，确保作品在迁移后保留完整的 Markdown 稿件、章序和书内关联，作者和 Harness 能在后台传输期间继续读写。

## Requirements

### Requirement: Portable Markdown archive layout

Writer SHALL 在无模型、无网络时把一部个人作品导出为一个 ZIP。根下 SHALL 直接包含且只包含 `主体/`、`伏笔/`、`大纲/`、`正文/` 四个一级目录。`主体/` 下只设 `人物/`、`物品/`、`场景/` 三个二级目录，其他一级目录和这三个二级目录下只存文件。导出 SHALL 保留空分类目录，所有文件均为 UTF-8 的 `.md`。中文目录名和固定文件名独立于界面语言。

`大纲/基本信息.md` SHALL 保存书名、已有作者、题材、文风、其他稿件基本信息及完整简介，`大纲/全书大纲.md` 保存唯一的全书大纲。其余每个主体、伏笔、章节各对应一份 Markdown。文件名 SHALL 可读且适合 Windows，正文以不少于四位的等宽补零目录序号和下划线开头。遇到重名、大小写碰撞、非法字符、保留名、过长或截断后重名 SHALL 生成不同的合法路径并保留原始元数据。

#### Scenario: Export empty categories and saved material only

- **WHEN** 作者在英文界面导出只有简介、大纲和一个人物的作品
- **THEN** 根下直接出现四个中文目录，人物在 `主体/人物/`，物品、场景、伏笔和正文空目录均存在，大纲目录下只有两份约定文件
- **AND** 不夹带书名外层目录、额外清单、隐藏状态、无关文件、会话、附件、记忆、审阅记录、任务、偏好、密钥或未提交草稿

#### Scenario: Preserve distinct files with colliding names

- **WHEN** 两个主体的名称清理后相同，章节含重名、保留名、超长标题及手工重排的空章
- **THEN** 每项均有唯一文件，正文文件按名称排序与工作区目录一致，文件名可如 `正文/0001_雨夜.md`，回读后标题、名称和正文未因文件名变换而更改

### Requirement: Faithful manuscript round trip into a fresh book

每次成功导入 ZIP SHALL 生成新的作品 ID 和独立目录，保留原书名，不追加后缀。新书以本次受理时间创建，首次独立编辑前无最近编辑时间。作品身份不得取自归档中的 ID、目录或书名。Writer 导出的文档 SHALL 通过 Markdown 内的 YAML 元数据保存文档身份、原始标题、类别、章序及结构化引用，全书大纲保留原始 Markdown 和情节点标记。回读 SHALL 保留全部已落盘稿件、首尾空白、空章节、重复章名、书内文档和情节点 ID、显式链接及伏笔埋设与回收关系，不按章节标题重新分章。导出、导入均 MUST NOT 改动已有同名作品、读取未保存草稿作为稿件或继承原书运行状态。

#### Scenario: Reimport a renamed ZIP twice

- **WHEN** 作者把同一份 Writer ZIP 改名，连续两次在前次任务结束后导入，个人书库和回收站中已有同名书
- **THEN** 个人书库新增两部同名作品，各有不同的新 ID 和物理目录。修改、删除、恢复其中一部并重启后，另一部、原书、回收站中的同名书及源 ZIP 均不受影响
- **AND** 各新书能独立打开，无原书会话、任务、记忆、阅读位置和审阅状态，不触发模型请求或续跑

#### Scenario: Keep the authored relationships and text

- **WHEN** 作品含多段简介、三类主体、手工章序、包含 Markdown 链接的正文、已保存的待审内容、空章、绑定和未绑定的情节点及关联主体的伏笔
- **THEN** 导出后重新导入，逐文档对照原已保存快照，除作品身份外稿件字段和正文一致，章序、主体链接、章节绑定、伏笔的章节或情节点目标均指向新书内部原有身份
- **AND** 书内显式链接的源文字不因压缩包路径改名而改写，原本有效的引用没有新增断链

### Requirement: Import plain Markdown in the agreed folders

导入 SHALL 接受按上述目录组织的普通 UTF-8 Markdown，允许省略空目录。缺失基本信息时取 ZIP 去掉最后一个扩展名后的名称作为书名，简介缺省为「暂无简介」。缺失全书大纲时建立空大纲。主体按所在子目录分类，缺少元数据的主体名、伏笔名和章名取文件名去掉 `.md` 的部分，为其生成有效独立 ID，缺失关联保持为空。全书大纲始终按原文读取。结构化文档带有显式元数据时 SHALL 按工作区字段规则读取，优先使用原始名称和章序。普通章节按文件名自然数字顺序排在有明确章序的章节之后。同一输入的排序结果 SHALL 稳定，不能取决于入包次序。

#### Scenario: Import a hand-made archive

- **WHEN** `远航.zip` 中只有 `主体/人物/阿宁.md`、`正文/10.md`、`正文/2.md` 和 `伏笔/怀表.md`，它们只有普通 Markdown
- **THEN** 新书名为「远航」，简介为「暂无简介」，人物为「阿宁」，伏笔为「怀表」且没有猜测关联，章节依次为「2」「10」，内容逐文件保留，空大纲和其他分类可用

#### Scenario: Extend an exported book with a plain chapter

- **WHEN** 作者在已导出的 ZIP 中添加普通章节 `正文/番外.md`，其他章节的文件名顺序与元数据中的章序不同
- **THEN** 原章节按有效章序恢复，番外作为独立新章排在最后，原有章节身份和关联不变

#### Scenario: Distinguish invalid metadata from missing metadata

- **WHEN** 已声明的 YAML 头无法解析、必需字段无效、主体类型与目录矛盾或同类文档 ID 发生冲突
- **THEN** 报告相应格式问题，不以无头文档的缺省值掩盖损坏，不发布残缺作品或改写源文件

### Requirement: Bounded archive processing and safe paths

Writer SHALL 只将符合布局的普通 Markdown 映射到新作品的受管路径。解压时 SHALL 核对条目类型、路径、声明及实际解压量、文件完整性、文档编码和工作区大小限制，约束条目数和全包解压总量。不得用归档提供的路径直接写入磁盘。结构错误、无可用稿件、加密或损坏的包、重复或含歧义的路径、越界条目、链接和超限输入 MUST NOT 发布为作品。失败 SHALL 说明可辨认的原因，诊断中不记录稿件正文、凭据或原始本地路径。

#### Scenario: Reject ambiguous or unsafe entries

- **WHEN** 包含绝对路径、盘符、父目录穿越、符号链接、同一规范路径的重复文件、额外嵌套目录、非法类型或非 Markdown 文件
- **THEN** 导入明确失败，书库及临时目录之外无写入，已有文件和其他任务保持原状

#### Scenario: Stop on corrupt or excessive content

- **WHEN** 包中最后一个文档 CRC 错误、正文超过工作区限制、实际解压量超限或整个包只有空目录
- **THEN** 中止任务，清理自己的暂存和占位，不发布前面已成功读取的部分，不阻塞下一任务

### Requirement: Shared non-blocking transfer scheduling

TXT 和 ZIP SHALL 共用按方向有界的后台调度。确认文件后只等待轻量受理，返回任务 ID 后由独立执行线程承担扫描、编解码、压缩解压、写入与核对。每次至多一个导入和一个导出并行，同方向不同任务按受理顺序排队。同一请求重送不重复执行，活动中的同源导入、同书导出、同一实际路径的冲突写入 SHALL 跨格式排除。切页、最小化和前端重载不重启任务。进度传递 SHALL 有界，传输过程中不得持有跨越整书处理的写锁，且不得由进度驱动稿件重读、整库刷新或 Harness 快照重取。

#### Scenario: Queue both formats without delaying the caller

- **WHEN** ZIP 导入和另一书的 TXT 导出正在运行，作者继续提交不同来源的 TXT 导入和不同书的 ZIP 导出，并重发前一次受理请求
- **THEN** 受理在首批任务完成之前返回，重发得到同一任务，独立任务按方向排队。重载后可查最新状态，原任务各发布一次，正常的编辑和工具执行无需等待队列清空

#### Scenario: Preserve independent progress during heavy work

- **WHEN** 作者持续切章和保存，Harness 同时执行可独立完成的读写工具，大 ZIP 正在实际扫描、解压、写入、压缩或校验
- **THEN** 文件处理并发和在途数据量有界，前台读写及工具回执可在批次之间完成，稳定输入的传输也持续推进，进度不触发逐文件发布或前台重建

### Requirement: Verify a consistent version before publishing

导入 SHALL 在独立暂存区重建稿件和新书历史，核对源 ZIP 是否变化、文件清单、内容修订与结构化身份后一次发布。正式发布前禁止通过作品 ID、书库或 Harness 访问半成品。

受理 ZIP 导入时 SHALL 记录所选普通文件的身份、大小、最后写入时间和状态变更时间，不得为受理而扫描归档或计算整包摘要。开始读取归档之前 SHALL 核对所选路径与实际打开的文件。仅在 Windows 上，若能确认仍是同一普通文件，设备、文件 ID、创建时间、大小及最后写入时间均未变化，系统 MUST NOT 仅因受理后状态变更时间（`ctimeNs`）不同而拒绝首读。其他平台保持严格的源文件标记核对。源文件消失、不再是普通文件、身份不符、大小或最后写入时间变化时 MUST NOT 改用当前文件继续导入。

导入采用首次读取归档前核实的实际文件版本，而非受理时的字节快照。读取结束、暂存核验完成和正式发布前 SHALL 对照这一版本严格复核，包括状态变更时间。检测到来源变化或无法核实读取版本时 MUST NOT 发布，不得用重新采样的版本或受理时的标记替代读取版本。

ZIP 导出 SHALL 核对作品位置、全部受管稿件清单及修订，取得一致的已保存快照后从该快照生成文件。准备期间遇到并发变化只能有限重试，无法确认一致性时导出失败，MUST NOT 延迟或撤销正常保存来完成导出。导出 SHALL 在目标同目录写入并校验临时文件，核对最终目标仍符合用户确认时的状态后发布。

#### Scenario: Import a renamed ZIP despite a Windows status time change before reading

- **WHEN** 作者在 Windows 将刚导出的合法 ZIP 改名后立即导入，受理到首读之间只有 `ctimeNs` 变化，实际读取版本自此保持稳定
- **THEN** 导入成功且只发布一部新作品，不在暂存核验或发布前因同一次时间差异报 `changed`
- **AND** 前次任务结束后再次导入仍生成另一部独立作品，两次均保留稿件与书内关联，原书和源 ZIP 未被更改

#### Scenario: Reject a different source before the first read

- **WHEN** ZIP 已受理但尚未读取，源文件被移走、换为同名同大小且最后写入时间相同的另一文件，或原文件被等长改写且最后写入时间改变
- **THEN** 任务报告来源变化，不读取替代版本来完成任务，不发布新书，不遗留任务占位
- **AND** 即使路径初查通过，实际打开的文件与所选身份不符也不得用于导入

#### Scenario: Reject a status-only difference after the read version is fixed

- **WHEN** 首读版本已确定，读取结束、暂存核验后或发布前的任一复核发现与该版本相比只有 `ctimeNs` 不同
- **THEN** 即使在 Windows 上，任务也以 `changed` 失败，不发布、不自动重试，清理本任务的暂存并释放队列
- **AND** 即使发布前的标记恰好再次等于受理标记，也不能用它推翻与实际读取版本的差异

#### Scenario: Require the verified read version for publication

- **WHEN** ZIP 稿件与历史已暂存，但没有可核实的读取版本，或读取完成后源路径在发布前被同名文件替换
- **THEN** 不以当前路径重新建立基准，不产生正式作品或发布通知，不影响其他任务

#### Scenario: Change a non-chapter document during export

- **WHEN** 准备快照时作者重排章节、Harness 修改伏笔或外部程序增删主体，快照确认后又保存了新大纲
- **THEN** 只发布同一已核实版本的完整 ZIP，确认后的改动保留在原书且不混入 ZIP。持续冲突、作品移走或文件不可读时明确失败，原书可继续写作

#### Scenario: Publish one book or none

- **WHEN** 新书仍在暂存，随后导入成功，或源包改变、写入最后一个文件失败、正式目录被占用
- **THEN** 暂存期间不能按新 ID 打开稿件。成功只产生一次正式发布，失败不留下可用半成品或永久占位，不覆盖同名书

#### Scenario: Protect the selected destination

- **WHEN** 导出目标在确认后被创建、修改或替换，或者临时文件写入、关闭或校验失败
- **THEN** 不覆盖或删除现有目标，不报告成功，可在处理原因后重试

### Requirement: Cancellation and recovery respect publication

发布前 SHALL 支持单独取消排队或执行中的任务。已接受取消的任务不得发布，进入发布后以实际结果结算。退出沿用未完成传输提示和独立的草稿保存流程。异常中断后 SHALL 识别既有 TXT 和新 ZIP 发布记录，核对目标身份，仅清理确认归属的临时资源，不自动重放或重复创建，无法确认时保留现场并提示核对。

#### Scenario: Cancel during the codec or stop a Run

- **WHEN** 作者在实际压缩或解压中取消一项传输，或在另一项传输期间停止一个 Run
- **THEN** 取消仅终止指定传输，释放队列容量并忽略迟到结果，停止 Run 也不取消其他传输或丢弃草稿

#### Scenario: Restart on either side of publication

- **WHEN** 线程异常退出或后台在发布前、发布后但回执送达前中断，重启时存在旧 TXT 记录和 ZIP 记录
- **THEN** 未发布项目不产生正式文件或新书，已发布结果保留一份，不重做任务。错误与格式对应，无法确认归属的文件不被删除
