## Why

Fiction Writer 已准备发布 V1，需要普通用户可独立运行的 Windows 安装包。用户应能选择把应用、创作数据和模型配置放在哪个盘，同时不让覆盖升级或卸载删掉这些数据。

## What Changes

- 提供 Windows x64 当前用户安装向导 `Fiction-Writer-Setup-1.0.0-x64.exe`。用户可选择安装根目录；程序安装到 `<所选根>/app/`。安装版自带运行时，不要求安装 Node.js；无模型配置时仍可离线编辑。
- **BREAKING**：Windows 安装版在 `<所选根>/data/` 存放小说、会话和诊断日志，`app/` 与 `data/` 同级。覆盖升级沿用已选根，卸载只清理程序；同一账户重装到原根可继续使用原数据。源码版书库、会话和诊断路径以及 E2E 临时根保持不变。
- **BREAKING**：模型配置和加密的 API Key 跟随当前数据根，写入 `data/state/profiles.json`。源码版使用项目根下的 `data/`；安装版使用所选安装根下的 `data/`。不同根不再自动共享模型配置；界面偏好和 Electron 数据身份不变。
- 提供独立的显式模型配置迁入。先修改并验证源码，再把当前 Windows 账户已有的 Electron `profiles.json` 复制到本项目的 `data/state/profiles.json`；保留源，只在目标文件不存在时迁入。书库迁移仍不搬运配置或密钥。
- 桌面快捷方式复用 `electron/assets/fiction-writer.ico`。主安装页使用原生素色，路径区域只保留安装根目录输入框和「浏览」按钮，不显示派生路径或背景图。
- 按运行时白名单组装程序。不把 `docs/`、品牌插画、源码、OpenSpec、测试、报告或本机数据纳入发布产物。
- 保留历史迁移入口；用户可在首次启动前，将明确选定的旧 `data/` 中的创作数据迁入所选安装根。不自动搜寻、不合并、不覆盖、不删除源。
- 验收实际安装向导和安装后的程序，覆盖非默认路径、界面可读性、离线编辑、生产 worker、内置 Skill、覆盖升级、卸载及同根重装。
- 首版不提供便携版、全机器安装、跨平台安装包、自动换根或自动更新和发布。构建可不配签名凭据；对外分发前记录签名状态并核验最终安装包的 SHA-256。

## Capabilities

### New Capabilities

- `windows-desktop-distribution`: Windows x64 安装向导、可选安装根、原生安装页与快捷方式、运行时内容和程序升级／卸载边界。

### Modified Capabilities

- `local-workspace-data`: 书库、会话与模型配置跟随当前数据根；模型配置从旧 Electron 用户数据路径显式迁入，界面偏好仍保留原路径。
- `local-diagnostic-logging`: 安装版诊断文件写入所选根的 `data/state/logs/`，不改变事件、轮转和保留规则。

## Impact

- `package.json`、锁文件、Windows 打包配置、安装向导；继续复用 Vite、TypeScript、现有 Electron 入口和 ICO。
- Electron 主进程和后台的模型配置路径、独立迁入入口和回归测试；不改变渲染桥接接口、稿件格式、Harness Tool 行为或离线工作流。
- 双语 README、技术导览、诊断定位及实际安装验收说明。验收使用合成稿件和本地协议测试服务。
