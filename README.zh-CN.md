# Fiction Writer

简体中文 · [English](README.md)

Fiction Writer 是一个面向 Windows 的本地 Markdown 小说编辑器。不配置模型，也能离线写作。

## 主要功能

- **小说书库**：管理多部作品，整理人物、物品、场景、伏笔和全书大纲。
- **章节编辑**：按章编写 Markdown 正文，稿件以本地文件保存。
- **可选的 AI 写作助手（Harness）**：讨论剧情、整理设定、起草章节或整本小说。会话和记忆按作品隔离。

## 快速开始（Windows）

已有数据的用户请在首次启动新版前完成迁移。[本地数据与迁移](#本地数据与迁移)

安装 Node.js 24 后，在项目目录运行：

```powershell
npm ci
npm run dev
```

这会构建并启动 Electron 桌面窗口，无需另起 Web 服务。

Writer 默认使用英文。打开 **Settings** → **Language**，选择「简体中文」即可切换。要切回英文，可在「设置」→「语言」选择 **English**。切换即时生效，重启后会保留。

在「书库」点击「新建小说」，填写「小说名」和「简介」，再点击「创建小说」。打开小说卡片的「…」菜单，选择「编辑」。在「章节」区域点击「+」（新建章节），填写「章节名」后点击「创建」。写作时按 `Ctrl+S` 保存。

**想试用 AI 助手？** 打开「设置」→「模型配置」→「新建配置」，选择供应商预设或「自定义配置」，按需填写「名称」「模型 ID」「API Key」和「API 请求地址」。请填写基地址，Writer 会自动追加相应的请求路径（如 `/chat/completions`）。点击「保存配置」后，进入小说工作区，按 `Ctrl+Alt+I` 打开 Harness，例如输入「根据大纲写第一章」。

## 本地数据与迁移

源码运行时，作品保存在项目根目录下的 `data/library/`，会话保存在 `data/state/sessions/`。复制整个 `data/` 可同时备份作品、作品记忆和会话。模型配置、凭据、界面偏好和诊断日志存放在 Electron 用户数据目录中，Windows 上通常是 `%APPDATA%\fiction-writer`。

已有数据的用户请先关闭 Fiction Writer，运行 `npm ci` 后执行 `npm run migrate:data`，再正常启动。命令会复制 Windows「文档」下的旧书库 `Fiction_Writer/library` 和 Electron 用户数据目录下的 `sessions/`，校验后放入 `data/`，并保留原目录。若 `data/` 已存在，命令会报告冲突并保留两处数据。如需使用旧版本，先备份 `data/` 中的新增内容，再用旧版本打开原目录。

Windows 安装版采用相同的数据布局，`data/` 位于已安装 EXE 旁。制作安装器时，应让用户选择普通权限下可写的目录，并从安装包中排除 `data/` 和 `.data-migration/`。这两个目录已在 Git 中忽略。

开发与贡献说明见 [AGENTS.md](AGENTS.md)。

## 致谢

感谢以下开源项目的维护者和贡献者：

- [Pi](https://github.com/earendil-works/pi)：Harness 的 Agent 循环使用 Pi SDK；也参考了它用摘要衔接旧会话上下文、保留近期消息，以及不执行被截断的工具调用的做法。
- [OpenCode](https://github.com/anomalyco/opencode)：早期 Harness 设计参考了它对运行状态和事件的划分。
- [Hermes Agent](https://github.com/NousResearch/hermes-agent)：书级记忆参考了它为记忆设定容量上限、用原子写入保存记忆的做法。
- [OpenClaw](https://github.com/openclaw/openclaw)：书级记忆参考了它把候选证据与已确认的长期记忆分开处理的做法；输出触限恢复也参考了它对有限续接和原样重发的区分。
- [OpenAI Codex](https://github.com/openai/codex)：Harness 参考了它区分未完成的模型响应与传输失败重试、为工具结果单独分配上下文预算，以及按需等待子任务的做法。
- [CC Switch](https://github.com/farion1231/cc-switch)：新增模型配置的界面参考了它的供应商分组和两步流程：先选预设或自定义，再填写配置。
- Markdown 分屏预览、源码与预览的滚动同步，以及侧栏宽度调整参考了 [VS Code](https://github.com/microsoft/vscode)。
