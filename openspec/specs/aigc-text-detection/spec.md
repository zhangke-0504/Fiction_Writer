# AIGC Text Detection Specification

## Purpose

规范小说 Session 对已保存章节执行 AI 文本检测。涵盖单章、多章和整书的结果交付、长章分段计分、检测模式选择及网络失败处理。

## Requirements

### Requirement: Discover and score saved chapters in a novel Session

绑定小说的 Session SHALL 能通过 `tool_search` 发现只读工具 `aigc_text_detector`。Agent SHALL 根据作者请求定位单章、指定多章、包含两端的连续章节范围或整书。工具 SHALL 从当前绑定小说读取选定章节的已保存正文并按章节目录排序。Agent 的最终回复 SHALL 展示每个完成检测的章节及工具返回的「AI 率（检测估计）」，并说明目标范围内无正文、失败或尚未检测的情况。检测 MUST NOT 修改作品数据。

#### Scenario: Score one saved chapter

- **WHEN** 作者在小说 Session 请求查看某一章的 AI 率，且该章已有保存正文
- **THEN** Agent 通过现有工具发现和调用流程取得该章的检测结果，并在最终回复中给出该章的检测估计百分比

#### Scenario: Score selected chapters or an inclusive range

- **WHEN** 作者请求查看指定的若干章，或给出起止章
- **THEN** 工具按目录处理请求涵盖的章节，Agent 按目录顺序展示已完成评分，未选中的章节不进入该次结果

#### Scenario: Report every score in a whole-book query

- **WHEN** 作者请求查看整书 AI 率，且小说至少有 100 章已保存正文
- **THEN** 工具检测整书中所有有正文的章节，Agent 的最终回复逐章给出检测估计百分比，单列目标中无正文的条目数量

#### Scenario: Handle a chapter without saved prose

- **WHEN** 目标章节没有已保存的非空正文
- **THEN** 工具报告该章无正文，Agent 在最终回复中以无正文状态呈现该章或将它计入无正文汇总

### Requirement: Score the complete chapter using the same model and aggregation

API 和本地模式 SHALL 使用上游中文 V3 的同一标签口径及按其 tokenizer 划分的相同正文分段。每段 SHALL 在模型输入的 token 上限内，所有分段合计 SHALL 完整覆盖章节正文。每章分数 SHALL 是 AI 类分数按各段正文 token 数加权所得的百分比。对于返回人类胜出标签的二分类 API 结果，AI 类分数 SHALL 取人类标签概率的补值。只有所有分段均取得结果时，工具才 SHALL 将该章报告为已评分。

#### Scenario: Cover a chapter longer than the model input limit

- **WHEN** 一章的正文超过模型的单次输入上限
- **THEN** 工具逐段评分，覆盖完整正文，并以各段正文 token 数加权计算该章的一个分数

#### Scenario: Leave a partially processed chapter unscored

- **WHEN** 工具无法取得某章其中一段的分数
- **THEN** 该章报告失败并保留此前已完整评分的章节结果

### Requirement: Select one detector mode and activate local mode after download

「常规」中的检测方式 SHALL 缺省选中 Hugging Face 公开免费 API。作者选择本地但模型尚未可用时，Writer SHALL 立即开始下载，并在同一页显示下载状态及进度。模型文件 SHALL 保存在项目根目录或所选安装根目录下的 `data/models/aigc_text_detector/`。下载成功且模型可加载后才 SHALL 切换并保存本地模式。每次查询 SHALL 使用开始时生效的唯一一种方式，应用重启后 SHALL 恢复已保存的生效方式。

#### Scenario: Download and start using the local model

- **WHEN** 作者第一次切换到本地模型，且文件还未就绪
- **THEN** 设置显示下载进度，下载期间使用 API，模型可加载后后续检测使用本地模型

#### Scenario: Keep API mode if the download does not finish

- **WHEN** 本地模型下载或加载失败，或作者在下载中切回 API
- **THEN** API 保持生效，下载或加载失败原因显示在设置页，后续下载完成的通知也不会覆盖作者已切回 API 的选择

#### Scenario: Use the downloaded model after restarting offline

- **WHEN** 本地模型已下载并生效，作者重启 Writer 后在无网络时发起检测
- **THEN** 检测工具加载已下载的模型进行评分

### Requirement: Retry API network failures and surface the reason to the Agent

API 模式发生网络请求失败时，工具 SHALL 在首次失败后最多再重试三次。若三次重试仍全部遇到网络失败，工具 SHALL 停止提交剩余输入，将网络不可用的原因及已完成的章节结果交给 Agent，由 Agent 在最终回复中报告。工具 SHALL 沿用 Run 的取消信号。在 API 模式和本地模式之间 MUST NOT 自动切换。

#### Scenario: Recover after a network retry

- **WHEN** 某段的 API 请求因网络失败，随后一次重试成功
- **THEN** 工具使用成功的结果并继续处理目标章节

#### Scenario: Exhaust network retries after some chapters have scored

- **WHEN** 一部分章节已经完成评分，后续 API 请求的首次尝试及三次重试均因网络失败
- **THEN** Agent 的最终回复展示已评分章节，并说明剩余内容因检测 API 网络不可用未完成

#### Scenario: Cancel an in-flight detection

- **WHEN** 作者在检测过程中停止当前 Run
- **THEN** 工具停止后续检测和网络重试，取消按现有 Run 停止流程处理
