![Fiction Writer 品牌插画](docs/assets/fiction-writer-brand.png)

简体中文 · [English](README.en.md)

Fiction Writer 是一款专为中文小说创作打造的 AI Harness 写作工具。

## 主要功能

- **小说书库**：管理多部作品，整理人物、物品、场景、伏笔和全书大纲。
- **章节编辑**：按章编写 Markdown 正文，稿件以本地文件保存。
- **AI 写作助手（Harness）**：讨论剧情、整理设定、起草章节或整本小说。会话和记忆按作品隔离。

## 安装（Windows x64）

双击 `Fiction-Writer-Setup-1.0.5-x64.exe`，选择可写的安装根，例如 `D:\FictionWriter`。程序安装到根目录的 `app\`，从桌面或开始菜单快捷方式启动。用户不用安装 Node.js 或启动 Web 服务。

小说、会话、日志和模型配置保存在同级的 `data\`。每个安装根使用自己的 `data\state\profiles.json`，其中包含加密的 API Key，请勿分享或提交该文件。语言、主题等界面偏好仍留在原 Electron 用户数据目录。升级时关闭 Writer 后运行新安装包，安装根不变；卸载保留 `data\`，重装时选择原根即可继续使用原数据。

## 从源码运行

安装 Node.js 24 后，在项目目录运行：

```powershell
npm ci
npm run dev
```

这会构建并启动 Electron 桌面窗口，无需另起 Web 服务。源码版使用项目自己的 `data/`。

维护者可以从干净检出目录构建并验收 [Windows 安装包](docs/windows-release.md)。

## 开始写作

Writer 默认使用英文。打开 **Settings** → **Language**，选择「简体中文」即可切换。要切回英文，可在「设置」→「语言」选择 **English**。切换即时生效，重启后会保留。

在「书库」点击「新建小说」，填写「小说名」和「简介」，再点击「创建小说」。打开小说卡片的「…」菜单，选择「编辑」。在「章节」区域点击「+」（新建章节），填写「章节名」后点击「创建」。写作时按 `Ctrl+S` 保存。

**想试用 AI 助手？** 打开「设置」→「模型配置」，选一个模型厂商或「自定义厂商」，点击「新建」。填写名称、API Key，核对或填写请求基地址，在「高级选项」中确认协议。可手动添加模型，也可点击「选择模型」从当前接入获取目录。每行可分别设置上下文窗口、单次最大输出和会话思考档。额度留空时使用显示的默认值；读取目录不会发送生成请求。

保存后，可在配置列表点击「检测连接」验证首模型的文本与工具往返，再点击「启用」。全局最多启用一个配置。进入小说工作区，按 `Ctrl+Alt+I` 打开 AI 侧栏，从已启用配置的模型列表中选择，例如发送「根据大纲写第一章」。未配置模型也可以照常编辑小说。

想了解编辑器和 Harness 怎样工作，或者试着写自己的 Tool 和 Skill？看[技术导览](docs/architecture.md)。

开发与贡献说明见 [AGENTS.md](AGENTS.md)。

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
- [chinese-novelist-skill](https://github.com/PenglongHuang/chinese-novelist-skill)：Writer 随附该项目的五份中文写作指南，作为章节开篇与结构、对话、内容扩展、悬念设置和人物塑造的参考。采用 [MIT 许可](skills/write-chapter/LICENSE)。
- [Humanizer](https://github.com/blader/humanizer)：Writer 的内置章节润色 Skill 改编自该项目，用于减少小说正文的模板化表达，同时保留原剧情和人物口吻。采用 [MIT 许可](skills/humanizer/LICENSE)。
- [AIGC Text Detector](https://github.com/YuchuanTian/AIGC_text_detector)：Writer 的章节 AI 文本检测使用该项目的中文 V3 模型和公开推理 API。采用 [Apache 2.0 许可](resources/aigc/LICENSE)。

如果大佬们觉得Fiction_Writer还不错，愿意请作者喝杯咖啡的话，作者感激不尽。

<p align="center">
  <img src="docs/assets/wechat-pay.png" alt="请我喝杯咖啡的微信支付二维码" width="360" />
</p>
