## MODIFIED Requirements

### Requirement: Settings categories and default page

设置页 SHALL 左侧依次显示「常规」「模型配置」「语言」「主题」「关于」五个分类，右侧显示当前分类的内容。通过顶栏「设置」进入时 SHALL 选中侧栏排序的第一项（当前为「常规」）；已在设置页时再次点击顶栏「设置」也 SHALL 选中第一项。AI 侧栏因缺少模型配置显示的「前往设置」是定向入口，点击时 SHALL 直接选中「模型配置」。

「常规」页 SHALL 提供自动续写开关，以及 AI 文本检测的 Hugging Face 免费 API 和本地模型设置。该页 SHALL 显示当前生效的检测方式和本地模型下载反馈。「常规」分类及其控件和状态文案 SHALL 随当前界面语言显示，支持简体中文和英文（General）。

模型配置页 SHALL 显示模型厂商导航而非客户端列表，右侧 SHALL 默认显示当前厂商的配置列表。列表展示配置名称、模型 ID、启用状态及行操作。API Key 输入框、请求地址、额度等详情字段 SHALL 仅在表单中显示。编辑、删除和检测操作 SHALL 有当前语言的无障碍名称、指明目标且支持键盘。每个厂商的列表页（包括「自定义厂商」和空组）SHALL 仅提供一个「新建」（英文为「New」）入口。「新建」与行内编辑 SHALL 用同一表单替换右侧列表；表单只展示名称、API Key、API 请求地址、高级协议选择和多模型列表，不展示备注、网站、客户端分类或更改厂商归属的控件。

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
