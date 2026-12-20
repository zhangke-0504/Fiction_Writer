![Fiction Writer 品牌插画](docs/assets/fiction-writer-brand.png)

简体中文 · [English](README.en.md)

Fiction Writer 是一款专为中文小说创作打造的 AI Harness 写作工具。

## 主要功能

- **小说书库**：管理多部作品，整理人物、物品、场景、伏笔和全书大纲。
- **章节编辑**：按章编写 Markdown 正文，稿件以本地文件保存。
- **AI 写作助手（Harness）**：讨论剧情、整理设定、起草章节或整本小说。会话和记忆按作品隔离。

## 自定义写作指南

在 **设置 → 写作指南** 中选择文件，切换源码、分屏或预览。用「保存」或 Ctrl+S 保存当前篇。右上角的「恢复本篇默认」会立即用当前版本的内置原文替换该篇的自定义内容和草稿，没有撤销按钮。文件栏的「⋯」菜单可在确认后恢复全部六篇。两种恢复都保留勾选状态。

**设置 → 常规 → 写作指南** 默认开启。可以逐篇取消勾选，或关闭总开关以减少上下文占用。整书、素材和章节生成仍可用。选择和已保存文本对同一数据目录下的所有作品生效，从下一次新请求起使用。编辑指南无需配置模型，启用时适用的内容会随创作请求发送给你选用的模型。

文件列表显示每篇指南的 Token 估算，编辑区右下角的数值随当前草稿实时更新。关闭指南后仍可查看估算，生成时只使用已启用且已保存的内容。

- **正文创作** 使用前五篇。起草、续写、增补或重写时，Writer 先为稿件上下文和输出留足空间，再优先尝试勾选的自定义指南，放不下的整篇跳过。
- **大纲规划** 使用第六篇「大纲与设定词典模板」。助手在规划整书或单独生成、扩写、重拟大纲时可选用它。模板放不下时跳过。后续写章仍可参考已保存的本书大纲，不会逐章附上模板。

关闭写作指南后，Writer 仍会按章读取作品资料。章节表可在「章节」格链接真实章节，旧表只有在章号与唯一章名都匹配时才会临时关联。伏笔卡可用 `## 可见线索` 写初始表象，用 `## 回收真相` 写谜底与回收方式。把中途进展放到对应章的计划中。详见[章节关联和伏笔示例](docs/architecture.md#章节关联和伏笔)。

## 安装（Windows x64）

双击 `Fiction-Writer-Setup-V1.0.7-x64.exe`，选择可写的安装根，例如 `D:\FictionWriter`。程序安装到根目录的 `app\`，从桌面或开始菜单快捷方式启动。用户不用安装 Node.js 或启动 Web 服务。

小说、会话、日志和模型配置保存在同级的 `data\`。每个安装根使用自己的 `data\state\profiles.json`，其中包含加密的 API Key，请勿分享或提交该文件。语言、主题等界面偏好仍留在原 Electron 用户数据目录。升级时关闭 Writer 后运行新安装包，安装根不变；卸载保留 `data\`，重装时选择原根即可继续使用原数据。

## 从源码运行

安装 Node.js 24 后，在项目目录运行：

```powershell
npm ci
npm run dev
```

这会构建并启动 Electron 桌面窗口，无需另起 Web 服务。源码版使用项目自己的 `data/`。

维护者可以从干净检出目录构建并验收 [Windows 安装包](docs/windows-release.md)。

想了解编辑器和 Harness 怎样工作，或者试着写自己的 Tool 和 Skill？看[技术导览](docs/architecture.md)。

开发与贡献说明见 [AGENTS.md](AGENTS.md)。

## 快速开始

https://github.com/user-attachments/assets/70d46307-ff01-495a-a059-740134504a61

## 致谢

感谢以下项目的维护者和贡献者。Fiction Writer 使用或参考了他们的成果：

- [Pi](https://github.com/earendil-works/pi)：Harness 的 Agent 循环使用 Pi SDK；也参考了它用摘要衔接旧会话上下文、保留近期消息，以及不执行被截断的工具调用的做法。
- [OpenCode](https://github.com/anomalyco/opencode)：早期 Harness 设计参考了它对运行状态和事件的划分。
- [Hermes Agent](https://github.com/NousResearch/hermes-agent)：书级记忆参考了它为记忆设定容量上限、用原子写入保存记忆的做法。
- [OpenClaw](https://github.com/openclaw/openclaw)：书级记忆参考了它把候选证据与已确认的长期记忆分开处理的做法；输出触限恢复也参考了它对有限续接和原样重发的区分。
- [OpenAI Codex](https://github.com/openai/codex)：Harness 参考了它区分未完成的模型响应与传输失败重试、为工具结果单独分配上下文预算，以及按需等待子任务的做法。
- [CC Switch](https://github.com/farion1231/cc-switch)：模型配置界面参考了它的厂商预设、启用状态和模型目录交互；复用的厂商图标随应用打包，见 [图标归属与许可](public/cc-switch-vendor-logos-license.txt)。
- [VS Code](https://github.com/microsoft/vscode)：Writer 参考了它的 Markdown 并排预览、按源码行同步源码与预览滚动的做法，以及拖动分隔条调整侧栏宽度的交互。AI 改动审阅也参考了它的聊天编辑器：逐处跳转，以及在助手继续生成时保留或撤回已经写入的改动。
- [GitHub Copilot](https://code.visualstudio.com/docs/editing/ai-powered-suggestions)：Writer 的行内续写参考了 Copilot 将光标前后的文本纳入补全请求的做法。
- [chinese-novelist-skill](https://github.com/PenglongHuang/chinese-novelist-skill) 提供了 Writer 随附的五篇正文指南和大纲与设定词典模板。见[来源说明](skills/write-chapter/NOTICE.md)和 [MIT 许可](skills/write-chapter/LICENSE)。
- [Humanizer](https://github.com/blader/humanizer)：Writer 的内置章节润色 Skill 改编自该项目，用于减少小说正文的模板化表达，同时保留原剧情和人物口吻。采用 [MIT 许可](skills/humanizer/LICENSE)。
- [AIGC Text Detector](https://github.com/YuchuanTian/AIGC_text_detector)：Writer 的章节 AI 文本检测使用该项目的中文 V3 模型和公开推理 API。采用 [Apache 2.0 许可](resources/aigc/LICENSE)。

如果大佬们觉得Fiction_Writer还不错，愿意请作者喝杯咖啡的话，作者感激不尽。

<p align="center">
  <img src="docs/assets/wechat-pay.png" alt="请我喝杯咖啡的微信支付二维码" width="360" />
</p>
