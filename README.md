![Fiction Writer 品牌插画](docs/assets/fiction-writer-brand.png)

简体中文 · [English](README.en.md)

Fiction Writer 是一款专为中文小说创作打造的 AI Harness 写作工具。

## 主要功能

- **本地书库**：按作品整理章节、大纲、人物、物品、场景和伏笔。
- **Markdown 编辑**：无需配置模型即可离线写作，支持自动保存和分屏预览。
- **AI 写作助手（Harness）**：构思剧情、起草单章或整本小说，也可从上次保存处续写。
- **作品记忆**：按作品保存会话和记忆，随时回查前文与创作约定。
- **并行查证**：子 Agent 分头查阅书稿和网页，列出出处和待核实的问题。
- **自定义写作指南**：五篇正文指南和一份大纲模板均可单独编辑和启用。
- **行内续写与审阅**：按 `Tab` 接受续写建议；AI 改动可逐处保留或撤回。
- **检查与润色**：核对剧情和设定，润色正文，按章查看 AI 文本检测结果。
- **导入导出**：支持 TXT 正文导入导出，也可用 ZIP 迁移正文、大纲和设定。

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
