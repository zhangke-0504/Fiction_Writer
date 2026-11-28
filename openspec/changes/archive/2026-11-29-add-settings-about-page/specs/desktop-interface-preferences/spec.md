## ADDED Requirements

### Requirement: Localized About page

「关于」页 SHALL 随当前界面语言显示分类标签、页面标题、作者指定的自述和微信支付二维码的替代文本，支持简体中文和英文。作者自述 SHALL 介绍开发者对网络小说的兴趣、Markdown 小说编辑优先且 AI Harness 其次的产品定位，以及自愿请开发者喝咖啡的邀请。

「关于」页 SHALL 在正文下方居中显示应用随附的原有微信支付二维码，保留原图比例，并支持离线加载。日间和夜间主题 SHALL 应用于页面。

#### Scenario: Read About in either supported language

- **WHEN** 用户在「语言」页选择 English 并打开 About，随后切换回简体中文并再次打开「关于」
- **THEN** 两次打开时，分类标签、标题、完整正文和图片替代文本均使用所选语言，正文下方显示同一张二维码

#### Scenario: Reach the payment QR code in an offline minimum-size window

- **WHEN** 用户在 760 × 540 的最小窗口中离线打开「关于」，并滚动设置内容区
- **THEN** 微信支付二维码从本地加载并水平居中，用户可将完整二维码滚入视口，左侧分类入口保持可达，窗口根文档保持固定

## MODIFIED Requirements

### Requirement: Settings categories and default page

设置页 SHALL 左侧依次显示「模型配置」「语言」「主题」「关于」四个分类，右侧显示当前分类的内容。通过顶栏「设置」或 AI 侧栏的「前往设置」进入时 SHALL 选中「模型配置」。已在其他设置分类时再次点击顶栏「设置」也 SHALL 回到「模型配置」。

模型配置页 SHALL 提供现有的已保存配置列表、供应商选择、配置编辑、保存和连接与工具测试。本次访问设置期间，分类切换 SHALL 保留模型表单中的未提交输入。内容超出视口时，右侧内容区 SHALL 独立滚动，左侧分类入口 SHALL 保持可达。

#### Scenario: Open the default settings category from either entry

- **WHEN** 用户通过顶栏「设置」或 AI 侧栏的「前往设置」进入设置，或在「语言」「主题」或「关于」页再次点击顶栏「设置」
- **THEN** 左侧依次显示四个设置分类并选中「模型配置」，右侧显示模型配置内容

#### Scenario: Retain a model form during category changes

- **WHEN** 用户在模型配置表单中填入尚未保存的内容，切换到「语言」「主题」或「关于」，再回到「模型配置」
- **THEN** 表单显示此前的未提交输入，用户仍可按原流程完成保存或测试已保存的配置

#### Scenario: Reach a long settings form at the minimum window size

- **WHEN** 用户在 760 × 540 的最小窗口中打开较长的模型配置表单
- **THEN** 用户可在右侧内容区滚动到最后的字段和操作，左侧分类入口保持可达，窗口根文档保持固定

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
