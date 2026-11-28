## MODIFIED Requirements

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
