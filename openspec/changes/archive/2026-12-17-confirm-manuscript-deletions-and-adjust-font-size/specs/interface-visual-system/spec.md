## MODIFIED Requirements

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
