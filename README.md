![Fiction Writer 品牌插画](docs/assets/fiction-writer-brand.png)

简体中文 · [English](README.en.md)

Fiction Writer 是一个面向 Windows 的本地 Markdown 小说编辑器。不配置模型，也能离线写作。

## 主要功能

- **小说书库**：管理多部作品，整理人物、物品、场景、伏笔和全书大纲。
- **章节编辑**：按章编写 Markdown 正文，稿件以本地文件保存。
- **可选的 AI 写作助手（Harness）**：讨论剧情、整理设定、起草章节或整本小说。会话和记忆按作品隔离。

## 安装（Windows x64）

双击 `Fiction-Writer-Setup-1.0.1-x64.exe`，选择可写的安装根，例如 `D:\FictionWriter`。程序安装到根目录的 `app\`，从桌面或开始菜单快捷方式启动。用户不用安装 Node.js 或启动 Web 服务。

小说、会话、日志和模型配置保存在同级的 `data\`。每个安装根使用自己的 `data\state\profiles.json`，其中包含加密的 API Key，请勿分享或提交该文件。语言、主题等界面偏好仍留在原 Electron 用户数据目录。升级时关闭 Writer 后运行新安装包，安装根不变；卸载保留 `data\`，重装时选择原根即可继续使用原数据。

### 迁入已有数据

先关闭 Writer，并把旧数据备份到程序目录之外。如果要在新安装根同时迁入书库和模型配置，**先迁入书库**，再迁入模型配置，然后正常启动。只需要迁模型配置，或已在目的地有书库时，跳过书库命令。

```powershell
$writer = 'D:\FictionWriter\app\Fiction Writer.exe'
$oldData = 'D:\Backup\FictionWriter\data'
Start-Process -FilePath $writer -ArgumentList ('--migrate-data --from-data "{0}"' -f $oldData) -Wait
Start-Process -FilePath $writer -ArgumentList '--migrate-profiles' -Wait
```

模型配置迁入默认复制旧 Electron `userData\profiles.json`，不覆盖现有目标、不删除原件。如果旧配置已经保存在另一个根，可以显式指定该文件：

```powershell
$oldProfiles = 'D:\PreviousWriter\data\state\profiles.json'
Start-Process -FilePath $writer -ArgumentList ('--migrate-profiles --from-profiles "{0}"' -f $oldProfiles) -Wait
```

安装不会自动搬运数据，迁入也不会联系模型供应商。跨 Windows 账户或电脑不保证原有密钥可以解密。需要回退时，应先保留新版写入的数据，再用旧程序打开未删除的原件。

## 从源码运行

安装 Node.js 24 后，在项目目录运行：

```powershell
npm ci
npm run dev
```

这会构建并启动 Electron 桌面窗口，无需另起 Web 服务。源码版使用项目自己的 `data/`。要导入旧 Electron 模型配置，请先关闭 Writer，再执行 `npm run migrate:profiles`；已有配置不会被覆盖。

维护者可以从干净检出目录构建并验收 [Windows 安装包](docs/windows-release.md)。

## 开始写作

Writer 默认使用英文。打开 **Settings** → **Language**，选择「简体中文」即可切换。要切回英文，可在「设置」→「语言」选择 **English**。切换即时生效，重启后会保留。

在「书库」点击「新建小说」，填写「小说名」和「简介」，再点击「创建小说」。打开小说卡片的「…」菜单，选择「编辑」。在「章节」区域点击「+」（新建章节），填写「章节名」后点击「创建」。写作时按 `Ctrl+S` 保存。

**想试用 AI 助手？** 打开「设置」→「模型配置」→「新建配置」，选择供应商预设或「自定义配置」，按需填写「名称」「模型 ID」「API Key」和「API 请求地址」。请填写基地址，Writer 会自动追加相应的请求路径（如 `/chat/completions`）。点击「保存配置」后，进入小说工作区，按 `Ctrl+Alt+I` 打开 Harness，例如输入「根据大纲写第一章」。

想了解编辑器和 Harness 怎样工作，或者试着写自己的 Tool 和 Skill？看[技术导览](docs/architecture.md)。

开发与贡献说明见 [AGENTS.md](AGENTS.md)。

## 致谢

感谢以下项目的维护者和贡献者。Fiction Writer 使用或参考了他们的成果：

- [Pi](https://github.com/earendil-works/pi)：Harness 的 Agent 循环使用 Pi SDK；也参考了它用摘要衔接旧会话上下文、保留近期消息，以及不执行被截断的工具调用的做法。
- [OpenCode](https://github.com/anomalyco/opencode)：早期 Harness 设计参考了它对运行状态和事件的划分。
- [Hermes Agent](https://github.com/NousResearch/hermes-agent)：书级记忆参考了它为记忆设定容量上限、用原子写入保存记忆的做法。
- [OpenClaw](https://github.com/openclaw/openclaw)：书级记忆参考了它把候选证据与已确认的长期记忆分开处理的做法；输出触限恢复也参考了它对有限续接和原样重发的区分。
- [OpenAI Codex](https://github.com/openai/codex)：Harness 参考了它区分未完成的模型响应与传输失败重试、为工具结果单独分配上下文预算，以及按需等待子任务的做法。
- [CC Switch](https://github.com/farion1231/cc-switch)：新增模型配置的界面参考了它的供应商分组和两步流程：先选预设或自定义，再填写配置。
- [VS Code](https://github.com/microsoft/vscode)：Writer 参考了它的 Markdown 并排预览、按源码行同步源码与预览滚动的做法，以及拖动分隔条调整侧栏宽度的交互。AI 改动审阅也参考了它的聊天编辑器：逐处跳转，以及在助手继续生成时保留或撤回已经写入的改动。
- [GitHub Copilot](https://code.visualstudio.com/docs/editing/ai-powered-suggestions)：Writer 的行内续写参考了 Copilot 将光标前后的文本纳入补全请求的做法。
- [Humanizer](https://github.com/blader/humanizer)：Writer 的内置章节润色 Skill 改编自该项目，用于减少小说正文的模板化表达，同时保留原剧情和人物口吻。采用 [MIT 许可](skills/humanizer/LICENSE)。
- **AIGC Text Detector** 提供 Writer 章节 AI 文本检测使用的中文 V3 模型和公开推理 API。[上游项目](https://github.com/YuchuanTian/AIGC_text_detector) · [Apache 2.0 许可](resources/aigc/LICENSE)
- **内置字体**：[Inter](src/assets/fonts/LICENSE-Inter.txt) 和 [Noto Sans SC](src/assets/fonts/LICENSE-NotoSansSC.txt) 均采用 SIL 开放字体许可证 1.1。

## 请我喝杯咖啡

如果大佬们觉得Fiction_Writer还不错，愿意请作者喝杯咖啡的话，作者感激不尽。

<p align="center">
  <img src="docs/assets/wechat-pay.png" alt="请我喝杯咖啡的微信支付二维码" width="360" />
</p>
