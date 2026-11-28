## Why

书库和会话已使用安装目录下的 `data/`，诊断日志还在 Electron 用户数据目录。将日志也放到对应安装目录，用户和维护者可以直接从该应用目录找到两类日志，并用现有 Git 忽略规则保护本机日志。

## What Changes

- **BREAKING** 诊断日志改写到 `data/state/logs/`。源码启动使用项目根目录，Windows 安装版使用已安装 EXE 所在目录，E2E 写入自己的临时根。
- 继续记录前端、后端两个日文件，保留 30 天留存与日志写入失败时应用可运行的行为。
- 沿用根 `.gitignore` 的 `/data/`，验收整个日志子目录均被忽略且其中没有跟踪文件。
- 本机旧日文件在切换前一次性复制并核对，保留原目录。维护者按新目录查找诊断 ID。

## Capabilities

### New Capabilities

### Modified Capabilities

- `local-diagnostic-logging` 定义新日志路径和隔离的 E2E 路径，核对同日旧文件可继续追加。
- `local-workspace-data` 将诊断日志纳入安装目录的数据布局和 Git 忽略验收。

## Impact

- Electron 主进程的日志初始化，桌面诊断回归和日志读取辅助函数，以及 `AGENTS.md` 的排障路径和 PowerShell 查询。
- 本次本机迁移范围为旧诊断日文件。模型配置、凭据和界面偏好继续使用各自现有的 Electron 用户数据路径。
