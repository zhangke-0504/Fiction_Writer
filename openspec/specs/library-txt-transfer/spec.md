# Library TXT Transfer Specification

## Purpose

规范个人书库的本地 TXT 导入与导出，明确分章、正文保留和文件发布规则，确保后台传输不打断写作，异常中断不损坏已有稿件。

## Requirements

### Requirement: Local TXT decoding and independent book identity

Writer SHALL 从用户选择的单个本地 TXT 创建新 ID 的独立 Markdown 作品，不依赖模型、网络或既有会话，不改写源文件或同名作品。导入 SHALL 支持严格 UTF-8（有无 BOM）、带 BOM 的 UTF-16LE/BE 以及能可靠解码的 GBK/GB18030，兼容 CRLF、LF、CR 和无末尾换行。无法可靠解码、明显二进制、空白或不可读的输入 MUST NOT 发布为作品。

明确的文件头书名和作者 SHALL 优先于文件名；否则按可辨识的 `书名-作者：姓名`、`书名_短笔名` 或去扩展名的原文件名推断，作者不确定时留空。缺少明确简介时 SHALL 使用可编辑的「暂无简介」而不是截取或删除开头正文。新书 SHALL 具有普通作品的基本信息、空大纲及素材目录、独立章节身份和正确的创建时间，首次独立编辑前不显示最近编辑时间。

#### Scenario: Derive metadata without consuming prose

- **WHEN** 作者导入没有书名页的 `长夜-作者：甲.txt`、`春山_小乙.txt` 和 `远航.txt`
- **THEN** 分别得到「长夜」与作者「甲」、「春山」与作者「小乙」、「远航」与空作者，缺失简介有占位且首段正文仍在
- **AND** 同一文件在前次任务结束后再次明确导入得到另一个作品 ID，重启后两部作品均能独立打开和编辑

#### Scenario: Respect explicit fields and uncertain filenames

- **WHEN** 文件名不同于明确书名、作者行，或没有元信息且文件名为 `我的_第2版_校稿.txt`
- **THEN** 前者采用文件头信息，后者保留完整文件名主干且不虚构作者，未确认用途的前置文字仍可在稿件中找到

#### Scenario: Decode without introducing replacement characters

- **WHEN** 同一文本以各支持编码及换行方式导入，包含跨读取块的字符和没有终止换行的末句
- **THEN** 还原相同的逻辑文本，编码标记不进入书名或正文，源中已有的合法 U+FFFD 保留，不新增解码替换字符
- **AND** 损坏的带 BOM 文本、二进制或纯空白输入返回明确原因，不产生正式作品

### Requirement: Preserve reliable chapter boundaries and unclassified text

通用 TXT 导入 SHALL 根据全文重复结构、独立行、长度、空行、缩进与正文分布判断章节边界，优先可靠的分隔区块，再识别标题模式。支持中文及半角/全角数字章回、卷章复合标题、数字独行或接标题、`Chapter`、序章和番外等。章号只作为识别证据，MUST NOT 按号重排、去重、补章或删除说明文字。章节按原始位置依次建立，保留完整标题、空章和独立卷名，不另建卷层级。

除已识别的元信息和分隔格式外，文本 SHALL 恰好归属一个标题或一段正文。首个可靠边界前的未分类文字 SHALL 保留为「前文」。不能确信是标题的首段 MUST NOT 被截作标题或丢弃。允许统一逻辑换行，并仅对稳定使用四个半角空格作为段首的外部小说将该缩进转成两个全角空格；不得全局去空白、删广告、删请假条或改写其他正文。

#### Scenario: Preserve repeated separator blocks

- **WHEN** 短横线或等号独占行反复分隔各区块，标题位置稳定，含无编号感言、重名、数字标题、独立卷名空章和复合卷章标题
- **THEN** 每个明确区块各生成一章，保留出现顺序与原章名，正文中提到章号不再触发二次拆分

#### Scenario: Recognize headings without separators

- **WHEN** 没有分隔线但整行标题模式稳定，包括「第两百零九章」「第０３回」「001 雨夜」「073」「135归途」或 `Chapter 1` 等变体，且出现跳号、重号
- **THEN** 按出现位置分章，重复编号的两段各有独立身份，前文和最后一章末句均完整，不把单独一次场景横线、年份列表或正文中的「第一章讲述的是……」当作独立分章依据

#### Scenario: Keep a first paragraph when a block lacks a heading

- **WHEN** 可靠分隔符之后直接出现完整正文段落，或候选标题超出可存储的标题长度
- **THEN** 为无标题区块生成「正文 001」等顺序标题，原始首段或过长候选行仍在正文，不能丢失或重复

#### Scenario: Preserve novel indentation and other whitespace

- **WHEN** 外部小说以统一四个半角空格缩进正文，另一份文件只有局部代码块缩进
- **THEN** 前者在 Markdown 预览中是有缩进的正常段落，后者不整体替换缩进；空行、段内空格与标点不被清理

### Requirement: Readable fallback for unstructured and oversized text

无可靠章节结构时，Writer SHALL 在不弹出配置窗口的情况下把不超过 20,000 个非空白 Unicode 码点且符合字节限制的全文保留为一章「正文」。更长文本 SHALL 自动划分为「正文 001」「正文 002」等，目标约 10,000 字，优先在 8,000～12,000 字附近选择自然段或完整句边界，必要时在安全字符边界切分并平衡过短尾段。完成提示 SHALL 明示自动分段和实际章数，不能虚构情节标题。

每份正文 SHALL 符合现有 2,000,000 UTF-8 字节上限。已有可靠章名的长章不能仅按目标字数硬拆，超限时 SHALL 保留原标题并以有序续段容纳剩余内容。混合文件只对需要处理的区间回退。按顺序拼接分段正文 SHALL 等于该区间经约定换行和缩进处理后的全文，不增加分段连接符，不截断任何字符。

#### Scenario: Import short prose without a table of contents

- **WHEN** 一篇没有章名和分隔符的短篇首句很短，末句没有换行
- **THEN** 生成一章「正文」，首句不是标题，最后一个字符仍在，全文可编辑

#### Scenario: Split a long manuscript at natural breaks

- **WHEN** 无章名的长文在目标范围内有段落空行和普通句号
- **THEN** 优先使用段落边界，结果按顺序编号，报告自动分段数量；重复导入相同内容产生相同的区间划分

#### Scenario: Handle a single unbroken line and mixed sections

- **WHEN** 输入是一行含补充平面字符的超长无标点文本，或两个有标题的章节之间包含超出单份正文限制的长区间
- **THEN** 各段均在字节上限内，没有切断字符、遗漏或重复；已识别的章名和后续边界不变，续段不伪造缺失章号
- **AND** 另一个超过 20,000 字但未超字节上限的明确原章仍独立成一章

### Requirement: Readable single-file TXT round trip

导出 SHALL 生成一个 UTF-8、CRLF 的 TXT，包含书名及与工作区目录一致的所有已保存章名、正文。采用可识别的书名行和一致的独立分隔行，保留无编号、空章、重名章节及其顺序，不额外添加章号。正文 SHALL 保留 Markdown 源文字和首尾空白。导出 MUST NOT 夹带存储用 YAML 头、ID、作者、简介、题材、文风、大纲、主体、伏笔、审阅标记、历史、记忆或未提交的草稿与生成预览；已落盘的待审正文作为正常正文。导出本身不得更新原书时间、顺序或稿件。

Writer 自己导出的文件 SHALL 优先按其完整排版还原，不再次猜测内部标题、转换缩进或自动分段。更改 TXT 文件名再导入仍须还原书名及逐章的标题、顺序和逻辑换行归一后的正文，不要求恢复原书的身份或未导出的资料。

#### Scenario: Preserve structure and literal Markdown in a renamed export

- **WHEN** 作者导出手工重排过的同名章节、无编号章节和空章，正文含 Markdown、类似分隔行和章名的文本、连续空行、四空格和首尾留白，并改名后重新导入
- **THEN** 只生成一个 TXT；其中的原书名、章序、每个章名和正文与重新导入结果对应，正文中的分隔行不产生额外章节，原书不变

#### Scenario: Export a book before writing or saving

- **WHEN** 一本书只有书名和基本信息、尚无章节，另一本书有已保存正文和未保存的新输入
- **THEN** 第一本只导出书名行，回读不凭空生成正文；第二本只输出已保存的章名和正文，草稿仍留在编辑器，不强制保存

### Requirement: Responsive background transfers independent of navigation

系统文件选择确认后，后台 SHALL 快速返回独立任务 ID，受理不等同于完成。重型解析、生成和输出 SHALL 与界面、主进程及服务编辑器和 Harness 的后台事件循环隔离；有界调度允许继续提交不同任务，超出容量按同方向的受理顺序排队。重复受理请求和活动中的同源同目标分类导入、同书导出 MUST NOT 启动重复工作；同一输出路径以及活动导入源不能被并发覆盖。

任务 SHALL 在切页、最小化和前端重载后继续并可重新查询。进度更新 MUST NOT 触发稿件重读、全库刷新、运行快照刷新或抢占编辑焦点。排队、扫描、写文件及核对期间，不得持有阻止作者继续编辑和保存的长锁；正常读写、搜索、设置、复制和 Harness 操作无需等待传输结束。

#### Scenario: Save work before an import completes

- **WHEN** 一个千章导入正在解析或写入，作者打开已有作品、切章、输入并触发自动保存或手动保存
- **THEN** 导入结束前已能核实该保存落盘并回读，作者仍可搜索、撤销和操作现有会话；进度本身不重建编辑器或触发无关书籍重读

#### Scenario: Queue tasks and reattach to progress

- **WHEN** 作者依次提交三本小说的导入和另一本书的导出，重复点击一个活动任务，随后切走并重载前端
- **THEN** 不同任务各受理一次，超出容量的排队且受理请求不等待全程；相同任务不会重新开始，列表恢复各任务的最新状态，过期推送不能使终态倒退
- **AND** 其他任务不能写同一实际目标，任务排队时间超过普通请求超时也不会导致再次发布

### Requirement: Publish only verified imports and consistent exports

导入 SHALL 暂存并核对全书后一次发布，期间不能通过作品 ID、正式列表或其他后台业务访问半成品。仅对完成发布的作品通知正式变更，不能逐章触发书库刷新。检测到来源变化、缺章、写入不完整或目标冲突时 MUST NOT 发布。

导出 SHALL 从一次可核实的一致快照生成。获取快照时核对作品身份、已保存书名、完整章节清单、章序和各章修订；准备时遇到并发变更只做有限重试，无法确定一致性则提示失败。快照确认后原书可继续修改，不影响该版本的输出。目标同目录临时文件完整写入、关闭并核对后才能发布；不存在的目标若已出现、确认覆盖的文件若已被替换或修改，MUST NOT 静默覆盖。

#### Scenario: Publish one new book or none

- **WHEN** 导入期间尝试按新 ID 读取作品，随后任务成功或在最后一章写入失败
- **THEN** 发布前不能打开该作品；成功后仅有一个完整作品，失败后无正式目录和遗留占位，源 TXT、同名原书及其他任务不变

#### Scenario: Edit and save the source during export

- **WHEN** 作者或 AI 在准备快照时保存章节、改名、增删或重排，快照确认后作者又保存新内容
- **THEN** 同书写入可在导出完成前提交；成功的 TXT 对应一个完整的已核实版本，不混入确认后的变化，不回滚任何编辑
- **AND** 若外部修改持续发生、来源在核实前被移走或必要文件不可读，则明确失败，不导出混合或缺章文件

#### Scenario: Avoid destructive target races

- **WHEN** 保存位置在选择后被其他程序创建、替换或修改，或输出遇到磁盘不足、占用、写入或发布失败
- **THEN** 不清空、不删除或静默覆盖原有或新出现的目标，不把临时文件当作成功结果，返回可重试的明确原因

### Requirement: Cancellation, exit and recovery respect committed work

排队和发布前执行中的任务 SHALL 可单独取消，已接受取消的任务不得再发布。进入最终发布后 SHALL 以实际发布结果为准。专用线程失败只影响对应任务。正常关闭时若有未完成的文件任务，Writer SHALL 提供默认返回和取消任务并退出的选择；取消文件任务不代表同意放弃未保存稿件。应用或后台中断后 SHALL 核对实际发布结果，仅清理可确认属于该任务的暂存，不自动续跑、重复创建作品、删除正式文件或虚报完成。

#### Scenario: Cancel one task or lose its execution thread

- **WHEN** 作者取消排队任务、在写入期间取消另一任务，或一个执行线程异常退出
- **THEN** 对应任务不发布残缺结果，释放执行容量，其他任务和编辑器继续可用；已完成发布的任务不因迟到的取消被撤销

#### Scenario: Exit with a dirty draft and pending transfers

- **WHEN** 作者有未完成传输和未能保存的修改并尝试关闭 Writer
- **THEN** 默认可回到应用继续，选择取消任务并退出仍需独立完成现有的稿件保存核对或明确放弃流程，不能借退出替手动模式提交草稿

#### Scenario: Recover around publication

- **WHEN** 后台在发布前或发布后但尚未送达回执时中断并重启
- **THEN** 前者无可用半成品，后者保留唯一已发布结果，不产生永久占位、重复写入或覆盖；不能确认结果时报告中断待核对，保留无法确定归属的文件
