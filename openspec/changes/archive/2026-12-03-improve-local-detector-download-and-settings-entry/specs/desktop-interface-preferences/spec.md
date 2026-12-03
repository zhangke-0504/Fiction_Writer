## MODIFIED Requirements

### Requirement: Settings categories and default page

设置页 SHALL 左侧依次显示「常规」「模型配置」「语言」「主题」「关于」五个分类，右侧显示当前分类的内容。通过顶栏「设置」进入时 SHALL 选中侧栏排序的第一项（当前为「常规」）；已在设置页时再次点击顶栏「设置」也 SHALL 选中第一项。AI 侧栏因缺少模型配置显示的「前往设置」是定向入口，点击时 SHALL 直接选中「模型配置」。

「常规」页 SHALL 提供自动续写开关，以及 AI 文本检测的 Hugging Face 免费 API 和本地模型设置。该页 SHALL 显示当前生效的检测方式和本地模型下载反馈。「常规」分类及其控件和状态文案 SHALL 随当前界面语言显示，支持简体中文和英文（General）。

模型配置页 SHALL 提供已保存配置列表、供应商选择、配置编辑、保存和连接与工具测试。表单的操作按钮 SHALL 显示「保存」与「测试连接」，英文界面显示「Save」与「Test Connection」。按钮改名 MUST NOT 改变保存或连接与工具测试的行为及结果反馈。每条已保存配置右侧 SHALL 有独立的删除图标按钮，支持键盘操作并以当前语言标明删除目标。点击删除 SHALL 直接请求删除该条配置，不弹出确认，不触发行选中。本次访问设置期间，分类切换 SHALL 保留模型表单中的未提交输入。内容超出视口时，右侧内容区 SHALL 独立滚动，左侧分类入口 SHALL 保持可达。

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

#### Scenario: Reach a long settings form at the minimum window size

- **WHEN** 用户在 760 × 540 的最小窗口中打开较长的模型配置表单
- **THEN** 用户可在右侧内容区滚动到最后的字段和操作，左侧分类入口保持可达，窗口根文档保持固定

#### Scenario: Delete a profile without selecting it

- **WHEN** 用户通过列表右侧的删除按钮删除一条非当前项，包括正在填写新配置时删除列表中的最后一条
- **THEN** 删除成功后只移除目标行，保留当前编辑或新建界面及其未提交输入，不因删除而选中目标配置

#### Scenario: Delete the currently edited profile

- **WHEN** 用户删除当前编辑的已保存配置
- **THEN** 删除成功后不再显示该配置的表单及测试结果，改为编辑剩余列表的第一条；没有剩余配置时显示供应商选择页

#### Scenario: Keep the current list and form when deletion fails

- **WHEN** 删除请求因本地写入失败而未完成
- **THEN** 模型配置页以当前语言显示失败原因，不移除该条配置，也不清空或切换当前表单
