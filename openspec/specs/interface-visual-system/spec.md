# Interface Visual System Specification

## Purpose

规范 Fiction Writer 的界面视觉系统：按角色命名的主题令牌、随应用内置的界面字体，以及跨页面统一的平面化构件几何。日间与夜间主题共用同一组角色，组件样式只引用令牌。

## Requirements

### Requirement: Two theme materials from shared tokens

Writer 的颜色 SHALL 由按角色命名的主题令牌提供，组件样式只引用令牌。日间和夜间主题 SHALL 共用同一组角色，并各自只有一个强调色。界面底色、正文、次要文字、细线和强调色 SHALL 符合下表：

| 角色     | 日间              | 夜间              |
| -------- | ----------------- | ----------------- |
| 界面底色 | `#FFFFFF`         | `#000000`         |
| 正文     | `#111111`         | `#EDEBE6`         |
| 次要文字 | `#6B6B6B`         | `#8E8E8A`         |
| 细线     | 黑色 12% 不透明度 | 白色 10% 不透明度 |
| 强调色   | `#DA291C`         | `#D2B676`         |

强调色 SHALL 只标记当前位置和可操作焦点：选中的导航项和章节、激活的标签与开关、焦点环和链接。主操作按钮在日间 SHALL 以正文色填充，在夜间 SHALL 以强调色填充。危险、成功和提示状态 SHALL 使用各自的语义色，不借用强调色。正文、次要文字、强调色文字和状态色文字对各自底色的对比度 SHALL 不低于 4.5:1。

#### Scenario: Switch between the two materials

- **WHEN** 用户在「主题」页于日间和夜间之间切换，并依次查看书库、设置、写作区、对话框和 AI 侧栏
- **THEN** 各处同时按上表切换界面底色、正文、次要文字、细线和强调色，不残留另一种主题的取值

#### Scenario: Distinguish destructive actions from the accent

- **WHEN** 日间主题下用户把指针移到「删除」类操作上，并与同一工具栏中的主操作按钮对比
- **THEN** 删除类操作显示危险语义色的文字和底色，主操作按钮保持正文色填充，两者不是同一种强调样式

### Requirement: Visible text selection in the night Markdown editor

夜间主题下，Markdown 源码编辑器 SHALL 使用主题令牌提供文字选区底色。实际选中的范围 SHALL 区别于未选中正文、当前行提示和搜索高亮，不被当前行底色遮挡；选区中的正文颜色与其实际底色的对比度 SHALL 不低于 4.5:1。

#### Scenario: Drag-select part of a wrapped paragraph at night

- **WHEN** 作者在夜间主题的源码或分屏模式下，从自动折行的同一 Markdown 源码行中拖选一段文字
- **THEN** 选区起止位置在各个受影响的视觉行上清晰可辨，未选中的文字不使用选区底色，选区内正文仍清晰可读

### Requirement: Bundled interface typography

Writer SHALL 随应用内置拉丁字体 Inter 和简体中文字体 Noto Sans SC 的可变字重版本。两款字体均为 OFL 许可，并只从本地加载。界面字体栈 SHALL 先用 Inter 取拉丁字母和数字，再用 Noto Sans SC 取中文。中文语境下的双引号、破折号和省略号 SHALL 取 Noto Sans SC 的全角字形，拉丁语境下取 Inter，撇号始终取 Inter。稿件预览和 AI 回复 SHALL 按内容是否含汉字标记语言。表情符号 SHALL 取系统表情字体，其余字符回退到系统字体。构建产物中的字体文件合计 SHALL 不超过 6 MB，README 的致谢 SHALL 列出两款字体及其许可。

界面 SHALL 只使用 12、13、14、16、20、28 px 六档字号，界面正文为 14 px。工作区 Markdown 稿件在 100% 时的基础字号 SHALL 为源码 15 px、预览 16 px；两者 SHALL 按同一稿件缩放比例调整，不计入界面六档字号。预览中的标题和代码等元素 SHALL 保持相对字号，各栏保留自身的行高比例。稿件缩放 MUST NOT 改变界面控件、导航、状态行、AI 侧栏或设置页的字号。500、550、600 和 650 字重的中文和拉丁文字 SHALL 按各自字重渲染，不坍缩为粗体。章节序号、计数和页码 SHALL 使用等宽数字。

#### Scenario: Render interface text with the bundled fonts

- **WHEN** 应用在未安装 Inter 或 Noto Sans SC 的 Windows 上显示中文、中文标点、拉丁字母和数字
- **THEN** 中文与中文标点取自 Noto Sans SC，拉丁字母和数字取自 Inter，500 字重与 700 字重的中文呈现不同的笔画粗细

#### Scenario: Keep an English apostrophe narrow under the Chinese interface

- **WHEN** 中文界面下显示带撇号的英文名称，以及带双引号、破折号和省略号的中文
- **THEN** 撇号与拉丁字母取自 Inter，中文的双引号、破折号和省略号取自 Noto Sans SC 的全角字形

#### Scenario: Label rendered prose by its script

- **WHEN** 作者在任意界面语言下分别预览一段中文和一段纯英文的稿件，或查看一段中文和一段纯英文的 AI 回复
- **THEN** 中文内容标记为中文并使用全角标点，英文内容标记为英文，双引号、破折号和省略号取自 Inter

#### Scenario: Load the bundled fonts offline within the size budget

- **WHEN** 应用离线启动，并依次访问书库、设置、写作区和 AI 侧栏
- **THEN** 界面文字全部由本地内置字体渲染，没有字体请求发往网络，构建产物中的字体文件合计不超过 6 MB

#### Scenario: Scale only manuscript typography from the original bases

- **WHEN** 作者在分屏中把稿件字号从 100% 调到 120%，再恢复默认
- **THEN** 源码和预览的基础字号分别从 15 px 和 16 px 变为 18 px 和 19.2 px，再分别恢复为 15 px 和 16 px；预览标题与正文的字号比例不变
- **AND** 同一窗口中的章节目录、状态行、工具栏和 AI 回复字号始终不变

### Requirement: Flat shared chrome

Writer SHALL 用细线和栏位分隔界面区域。按钮和输入框的圆角 SHALL 不超过 2 px，对话框与浮层的圆角 SHALL 不超过 6 px。界面 SHALL 不使用全大写加宽字距的小标题，也不显示不随内容变化的图标块和固定小字；顶栏品牌标识和对话框标题上方的作品名或书库名除外。

#### Scenario: Apply the shared geometry across pages

- **WHEN** 用户在日间和夜间主题下查看书库、设置、写作区和 AI 侧栏的按钮、输入框、对话框和页面标题
- **THEN** 按钮与输入框的圆角不超过 2 px，对话框圆角不超过 6 px，页面标题上方没有全大写加宽字距的小标题，作品行、导航头部和文档区域标题旁没有重复的图标块

### Requirement: Quill brand icons

Writer SHALL 使用 README 角色发饰中的羽毛笔作为品牌图案。顶栏左上角 SHALL 使用 24 px 的本地品牌图标，日间为浅纸色底配墨青羽毛笔，夜间为深墨青底配金色羽毛笔。Windows 窗口和任务栏 SHALL 使用同一枚透明底金色羽毛笔图标，无色块和外框。羽毛笔 SHALL 在小尺寸任务栏图标中接近填满画布而不被裁切，并且不随主题改变。

#### Scenario: Keep the app icon while switching the header icon

- **WHEN** 用户在 Windows 上打开 Writer 并切换日间和夜间主题
- **THEN** 顶栏左上角即时切换为对应主题的羽毛笔图标，Windows 任务栏保持同一枚应用图标
