# Desktop Interface Preferences Specification

## Purpose

规范 Fiction Writer 的设置布局、主题和界面语言偏好。界面翻译随应用设置更新，作品内容与会话原文保留。

## Requirements

### Requirement: Settings categories and default page

设置页 SHALL 左侧依次显示「常规」「模型配置」「语言」「主题」「关于」五个分类，右侧显示当前分类的内容。通过顶栏「设置」进入时 SHALL 选中侧栏排序的第一项（当前为「常规」）；已在设置页时再次点击顶栏「设置」也 SHALL 选中第一项。AI 侧栏因缺少模型配置显示的「前往设置」是定向入口，点击时 SHALL 直接选中「模型配置」。

「常规」页 SHALL 提供自动续写开关，以及 AI 文本检测的 Hugging Face 免费 API 和本地模型设置。该页 SHALL 显示当前生效的检测方式和本地模型下载反馈。「常规」分类及其控件和状态文案 SHALL 随当前界面语言显示，支持简体中文和英文（General）。

模型配置页 SHALL 显示模型厂商导航而非客户端列表。首次进入模型配置时，右侧 SHALL 优先显示当前已启用配置所属厂商的配置列表；没有已启用配置但存在已保存配置时 SHALL 显示第一条已保存配置所属厂商；从未保存过配置时 SHALL 显示 DeepSeek。用户在本次模型配置视图中主动选择其他厂商后，后续分类切换不得覆盖该选择，除非用户重新进入新的设置访问上下文。配置列表摘要 SHALL 展示配置名称、启用状态及行操作，不罗列该配置包含的模型 ID。API Key 输入框、请求地址、已配置模型列表、额度和思考等级等详情字段 SHALL 仅在表单中显示；连接检测结果仍按原规则指明被测模型。编辑、删除和检测操作 SHALL 有当前语言的无障碍名称、指明目标且支持键盘。每个厂商的列表页（包括「自定义厂商」和空组）SHALL 仅提供一个「新建」（英文为「New」）入口。「新建」与行内编辑 SHALL 用同一表单替换右侧列表；表单只展示名称、API Key、API 请求地址、高级协议选择和多模型列表，不展示备注、网站、客户端分类或更改厂商归属的控件。

Writer 顶栏、设置分类和右侧页头 SHALL 固定。常规宽度下，厂商列表与右侧的配置列表或表单 SHALL 分别滚动，区域滚到边缘时滚轮仍留在当前区域。窄窗口 SHALL 在右侧内容区上方提供可键盘操作的厂商选择器。编辑页头部 SHALL 提供「返回」（英文为「Back」），直接结束本次编辑，丢弃未保存输入并恢复原组列表的滚动位置与可用的操作焦点。点击其他厂商 SHALL 结束本次编辑并显示目标厂商列表。本次访问期间切换外层设置分类 SHALL 暂挂当前视图，返回模型配置时恢复该视图及其未提交输入。

表单 SHALL 提供「保存」及每条模型行的「测试连接」，英文为「Save」及「Test Connection」。已保存配置的列表行 SHALL 提供「检测连接」（英文为「Test Connection」），并就该行报告正在检测、结果及适用的错误；目标变更或删除后不得把旧结果显示为新记录的当前状态。保存成功 SHALL 返回同组列表并定位到保存项，保存失败 SHALL 留在当前表单显示反馈。点击列表中的删除按钮 SHALL 直接请求删除目标配置，在列表显示结果。厂商导航、操作及反馈 SHALL 随当前界面语言显示。

#### Scenario: Open the first category from the top bar

- **WHEN** 用户从书库或写作区点击顶栏「设置」，或已经在设置页时再次点击顶栏「设置」
- **THEN** 左侧依次显示「常规」「模型配置」「语言」「主题」「关于」，选中第一项「常规」，右侧显示常规内容

#### Scenario: Open models from the missing configuration shortcut

- **WHEN** 用户在缺少模型配置的 AI 侧栏点击「前往设置」
- **THEN** 设置页选中「模型配置」，右侧直接显示模型配置内容，而不是普通入口的默认分类

#### Scenario: Open General in either supported language

- **WHEN** 用户在简体中文或英文界面选择「常规」分类
- **THEN** 右侧以当前语言显示自动续写开关与 AI 文本检测设置，包括检测方式和适用的下载反馈，自动续写开关只出现在「常规」页

#### Scenario: Prefer the enabled vendor when opening model settings

- **WHEN** 已保存多个厂商的配置且其中一个配置处于「使用中」，用户首次进入模型配置页
- **THEN** 厂商导航和右侧列表默认选中该配置所属厂商，而不是按厂商模板顺序或保存数组首项选中其他厂商

#### Scenario: Fall back to the first saved vendor

- **WHEN** 已保存配置但没有任何配置处于「使用中」，用户首次进入模型配置页
- **THEN** 默认选中第一条已保存配置所属厂商

#### Scenario: Default to DeepSeek without saved profiles

- **WHEN** 本地从未保存过模型配置，用户首次进入模型配置页
- **THEN** 默认选中 DeepSeek，且右侧显示该厂商的空配置列表和「新建」入口

#### Scenario: Preserve an explicit vendor choice

- **WHEN** 用户在模型配置页主动切换到另一个厂商，再切换到其他设置分类并返回模型配置
- **THEN** 当前模型配置视图恢复用户主动选择的厂商及其未提交表单或列表滚动状态，不被默认厂商规则覆盖

#### Scenario: Keep model IDs out of saved profile summaries

- **WHEN** 用户查看包含一个或多个模型的已保存配置列表
- **THEN** 每条配置摘要只显示配置名称、启用状态和行操作，不在摘要副标题或隐藏溢出文本中展示模型 ID；进入编辑后仍能查看和修改完整模型列表

#### Scenario: Retain a model form during category changes

- **WHEN** 用户在模型配置表单中填入尚未保存的内容，切换到「常规」「语言」「主题」或「关于」（包括再次点击顶栏「设置」回到「常规」），再回到「模型配置」
- **THEN** 表单显示此前的未提交输入，用户仍可按原流程完成保存或测试已保存的配置

#### Scenario: Scroll the vendor list and the profile list independently

- **WHEN** 常规宽度下的厂商列表与所选厂商的配置列表均溢出视口，用户先在左列滚动，再在右侧列表滚动，包括滚到两侧边缘
- **THEN** 每次滚动只改变各自容器的滚动位置，另一侧的位置、Writer 顶栏、设置分类、右侧页头及窗口根文档保持固定

#### Scenario: Open and leave a dedicated profile editor

- **WHEN** 作者滚动厂商配置列表，从可见行点击「编辑」，修改字段后直接点击「返回」并再次打开同一条配置
- **THEN** 打开编辑时右侧由列表切换为该条配置的表单，返回时一步恢复原列表位置和编辑按钮焦点，再次打开时按保存记录加载字段。列表只显示配置摘要和行操作

#### Scenario: Create a profile from one entry point in the current group

- **WHEN** 作者切到任一厂商（包括「自定义厂商」），在列表页点击唯一的新建按钮「新建」，填写表单并保存成功
- **THEN** 右侧切到按当前组预填的表单。保存后返回原厂商列表并定位新配置，该配置只出现在这个厂商组

#### Scenario: Keep input when a profile save fails

- **WHEN** 作者在独立编辑页提交时，本地保存失败
- **THEN** 右侧保留当前表单和输入，并以当前语言显示失败反馈

#### Scenario: Reach a long settings form at the minimum window size

- **WHEN** 用户在 760 × 540 的最小窗口中打开较长的模型配置表单
- **THEN** 顶部厂商选择器可用键盘操作。右侧表单可滚动到最后的字段和操作，返回入口、左侧分类和窗口根文档位置固定

#### Scenario: Delete a profile and stay in the group list

- **WHEN** 用户通过列表行右侧的删除按钮成功删除一条配置，包括删除该组最后一条配置
- **THEN** 只移除目标行，右侧留在该组列表，最后一条移除后显示空态和「新建」；包括「自定义厂商」在内的固定导航项继续可用

#### Scenario: Keep the group list when deletion fails

- **WHEN** 删除请求因本地写入失败而未完成
- **THEN** 模型配置页以当前语言显示失败原因，目标配置保留在当前列表中

#### Scenario: Manage a legacy profile under Custom Vendor

- **WHEN** 保存数据包含一条无法确定厂商的旧自定义配置，作者打开「自定义厂商」并点击该条的编辑按钮
- **THEN** 编辑页按原 ID 加载该条记录且不显示备注、网站或客户端分类。保存后仍在同组；返回时恢复原列表位置，仍可启用、检测或删除

#### Scenario: Test a saved profile from its vendor list

- **WHEN** 作者停留在厂商列表并操作一条已保存配置的「检测连接」
- **THEN** 不打开编辑页或变更选中的厂商，结果在对应配置行可读，指明只测试首模型。列表不提供复制或配置用量查询

### Requirement: Localized About page

「关于」页 SHALL 随当前界面语言显示分类标签、页面标题和作者指定的自述，支持简体中文和英文。作者自述 SHALL 介绍开发者对网络小说的兴趣，以及 Markdown 小说编辑优先且 AI Harness 其次的产品定位。

「关于」页 SHALL 不再显示请作者喝咖啡的邀请和微信支付二维码。该邀请和二维码 SHALL 位于仓库 README 的对应语言版本中，二维码图片 SHALL 居中显示，并引用仓库内 `docs/assets/` 下的本地图片。日间和夜间主题 SHALL 应用于「关于」页。

#### Scenario: Read About in either supported language

- **WHEN** 用户在「语言」页选择 English 并打开 About，随后切换回简体中文并再次打开「关于」
- **THEN** 两次打开时，分类标签、标题和自述均使用所选语言，页面不含图片或请作者喝咖啡的邀请

#### Scenario: Find the support invitation in the README

- **WHEN** 读者在仓库中打开 README 的任一语言版本
- **THEN** 致谢之后显示该语言版本的支持邀请，下方居中显示同一张微信支付二维码，图片取自仓库内的 `docs/assets/` 目录

#### Scenario: Reach the About page at the minimum window size

- **WHEN** 用户在 760 × 540 的最小窗口中打开「关于」
- **THEN** 标题和完整自述在设置内容区可达，左侧分类入口保持可达，窗口根文档保持固定

### Requirement: Persistent light and dark themes

「主题」页 SHALL 提供日间和夜间两种选择，且无本机偏好时 SHALL 默认日间。选中的主题 SHALL 即时应用于 Writer 窗口内的顶栏、书库、设置、写作区、对话框和 AI 侧栏，并覆盖 Markdown 源码编辑器的语法高亮、光标和选区，以及稿件和 AI 回复的 Markdown 预览。应用 SHALL 在本机保存主题选择，并在重启时恢复。

在 Windows 上，窗口的标题栏区域和系统窗口按钮 SHALL 跟随应用主题，不随系统的深浅色设置变化。文件对话框等由系统管理的界面 SHALL 沿用系统外观。应用启动时 SHALL 先应用已保存的主题再显示窗口，不以另一种主题的底色闪现。顶栏 SHALL 可用于拖动窗口，最小化、最大化和关闭按钮 SHALL 始终可用且不遮挡顶栏中的操作。

#### Scenario: Apply the selected theme across Writer

- **WHEN** 用户首次打开应用，再在「主题」页切换到夜间并访问书库、写作区和 AI 侧栏
- **THEN** 应用最初显示日间主题，选中夜间后当前页面立即更新，后续页面、弹窗、编辑器高亮及预览均采用该主题，标题栏区域和系统窗口按钮同步切换，文件对话框保持系统外观

#### Scenario: Restore the last theme on restart

- **WHEN** 用户选中夜间、关闭并重新启动应用，再切回日间并重启
- **THEN** 每次启动均恢复最近一次选中的主题，打开「主题」页可看到对应的选择

#### Scenario: Show the saved theme when the window first appears

- **WHEN** 用户在系统使用浅色外观的 Windows 上以夜间主题启动应用
- **THEN** 窗口首次出现时即为夜间材质，标题栏区域、系统窗口按钮与界面底色一致，期间没有浅色闪现

#### Scenario: Show the window when the interface does not report its theme

- **WHEN** 启动后 3 秒内渲染进程没有上报主题
- **THEN** 窗口仍然显示，作者仍能拖动窗口并使用最小化、最大化和关闭按钮

### Requirement: Persistent and extensible interface language

「语言」页 SHALL 从统一的语言注册表列出已支持语种，并使用各语种的自称。本次提供简体中文（`zh-CN`）和 English（`en`）。应用 SHALL 即时应用所选语言，包括窗口的语言和文字方向，保存到本机并在重启时恢复。缺少可识别的偏好时 SHALL 使用英文。

Writer SHALL 通过新增注册项和完整的文案资源接入语种。设置选项、偏好校验和各业务界面 SHALL 使用同一语言来源。各语种 SHALL 覆盖共同的消息键及参数，并按其数字和单复数规则显示数量。

#### Scenario: Apply the selected interface language

- **WHEN** 用户在没有本机语言偏好的环境中首次启动应用，在 Language 页选择简体中文，再进入书库、写作区、模型配置及 AI 侧栏
- **THEN** Writer 界面初始使用英文，切换后标题、操作、表单、提示和状态即时使用简体中文，读屏语言与当前界面一致

#### Scenario: Restore the last interface language on restart

- **WHEN** 用户选择 English、关闭并重新启动应用，再选择简体中文并重启
- **THEN** 每次启动均恢复最近一次选中的界面语言，打开「语言」页可看到对应的选择

#### Scenario: Recover from an unknown saved locale

- **WHEN** 应用读到缺失或无法识别的已存语言代码
- **THEN** 应用使用英文启动，并可在 Language 页选择任一已登记的语种

#### Scenario: Register an additional language through resources

- **WHEN** 开发者添加一个语种的注册信息和完整的文案资源
- **THEN** 设置页自动列出该语种，现有的切换、偏好恢复和业务界面通过共同的消息键使用它

### Requirement: Localize Writer interface messages by source

Writer 窗口内由应用定义的文案 SHALL 随界面语言切换，覆盖标题、导航、按钮、菜单、表单标签和提示、弹窗、加载与空状态、错误与读取诊断，以及无障碍名称和提示。范围包括写作区的素材类型、伏笔回收状态、保存与编辑状态、字符计数、编辑器内建查找和折叠控件，以及 AI 侧栏的会话历史、角色标签、输入提示、运行和工具活动状态。Windows 原生界面的语言由操作系统管理。

作品、章节、主体、伏笔、配置和作者会话标题，以及稿件、作者输入、模型回复和生成素材 SHALL 直接使用来源数据。Markdown 预览 SHALL 渲染原始稿件或回复。组合文案 SHALL 将这些值、工具名、路径和诊断编号作为参数呈现。确认由 Writer 提供的默认会话名称 SHALL 本地化。

可识别的 Writer 后台消息和历史工具状态 SHALL 在显示时按当前语言呈现。外部系统和供应商详情、无法识别的历史记录 SHALL 原样显示。切换偏好时，保存的稿件和会话记录 SHALL 保留原始数据。

#### Scenario: Localize fixed copy around Chinese story content

- **WHEN** 用户在英文界面中查看一部带中文书名、章节、主体、伏笔、稿件和 AI 回复的小说
- **THEN** 固定分组、伏笔回收标记、编辑状态、数量、搜索及输入提示和消息角色使用英文，名称、正文及回复按来源原文显示

#### Scenario: Distinguish a default session title from author input

- **WHEN** 英文会话历史同时有一个由 Writer 命名的默认空会话和一个首条作者消息为「新会话」的会话
- **THEN** 默认标题显示英文，源自作者消息的标题显示「新会话」，搜索和操作提示使用各自的显示名称

#### Scenario: Localize known history and errors with their original details

- **WHEN** 用户切换语言并查看含已识别工具状态和旧版文本的会话，再遇到一条 Writer 提供的读取或连接错误
- **THEN** 已知状态、计数及本地错误提示使用当前语言，工具名、来历不明的历史文本、外部错误详情及诊断编号按来源显示，原会话记录保留

### Requirement: Local manuscript autosave preference

Writer SHALL 在设置 → 常规提供可用键盘操作的「自动保存」开关（英文为「Auto-save」），说明停笔 2 秒、持续输入 15 秒和离开时保存到原 Markdown 文件。偏好独立于自动续写、模型及作品，所有作品共用，本机跨重启保留。没有有效偏好时 SHALL 默认开启，明确保存的关闭选择必须保留。设置、编辑状态、跨页问题和退出提示 SHALL 支持简体中文和英文，不改变作品名称或正文。

关闭开关 SHALL 取消尚未发出的自动请求，不中断已经发出的保存及核对，不丢弃后续输入，也不取消手动请求。重新开启本身 MUST NOT 批量提交旧的手动草稿；该文档下一次作者编辑才重新参与自动调度。偏好只记录开关，不存放正文。

#### Scenario: Enable by default and remember a deliberate opt-out

- **WHEN** 新装或升级后没有有效偏好且未配置模型，作者打开常规设置，随后关闭自动保存、切换作品并重启
- **THEN** 初始为开启，重启后所有作品仍关闭；切章或离开页面不会自动提交手动草稿，保存按钮和 `Ctrl+S` 仍可用

#### Scenario: Disable with an outstanding save

- **WHEN** 已经发出甲稿的保存，作者继续输入乙稿，进入设置并在乙稿尚未发出时关闭自动保存
- **THEN** 甲稿仍按实际结果核对，乙稿留在内存，不再自动提交；重新开启开关不会立即写入乙稿，该文档下一次编辑才重新计时

#### Scenario: Keep completion and localization independent

- **WHEN** 作者在英文常规设置用键盘关闭自动续写、保留自动保存，再将界面切换为简体中文
- **THEN** 两个选择互不影响，开关、说明和保存反馈使用当前语言，稿件保存不需要可用模型
