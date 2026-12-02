## Why

作者希望在小说 Session 里按单章、多个章节或整书查询已保存正文的 AI 检测分数，省去把稿件逐段复制到检测页面的操作。

## What Changes

- 加入 TypeScript 内置工具 `aigc_text_detector`。Agent 通过现有 `tool_search` 发现它，根据作者意图查询单章、指定多章、连续范围或整书，并在最终回复中按章序给出 AI 率（检测估计）。工具读取完整的已保存正文。
- 提供互斥的 Hugging Face 公开 API 和本地模型两种方式。默认使用免费 API，网络失败时重试三次。选择本地模式会启动下载并显示进度，模型可用后才切换。
- 在「模型配置」上方加入「常规」。将自动续写开关移入该页，缺省开启并沿用已保存的作者选择。检测方式在同页设置。
- 从真实书库的《星烁》复制独立副本，在隐藏 Electron 或应用接口中由 `AuKeys_DeepSeek` 驱动纯检测 Session，分别验收单章、多章和整书全部已有正文逐章出分。百章以上的结果交付由脚本回归覆盖。

## Capabilities

### New Capabilities

- `aigc-text-detection` 提供小说 Session 中的逐章检测、分数计算、线上与本地模式及失败反馈。

### Modified Capabilities

- `desktop-interface-preferences` 增加「常规」分类及其设置入口。
- `inline-writing-completion` 把自动续写开关移至「常规」并将缺省值改为开启。

## Impact

- Electron Worker 增加只读工具、线上与本地推理适配、模型下载和检测偏好。复用现有工具发现、会话工具结果和取消信号。
- 设置页通过现有桌面桥接更新检测方式和下载进度。Windows 源码版和安装版复用各自数据根目录，安装包纳入本地推理运行时，模型按需下载。
- 真实验收使用 `星烁_detector_序号` 副本并核对每章工具结果和最终回复。作者确认《星烁》的全部 90 章已保存正文可作为整书验收范围，其余 438 个目录条目为空章。
