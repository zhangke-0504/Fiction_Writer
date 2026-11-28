## MODIFIED Requirements

### Requirement: Library and session storage under the application root

桌面应用 SHALL 使用应用根目录下的 `data/library/`、`data/state/sessions/` 和 `data/state/logs/` 存储作品、会话与诊断日志。普通源码启动 SHALL 使用项目根目录，Windows 安装版 SHALL 使用已安装 EXE 所在目录。E2E SHALL 使用测试临时根目录。路径 SHALL 与启动工作目录无关。应用无法写入作品或会话目录时 SHALL 报告实际路径与失败原因。诊断日志 SHALL 按诊断日志规格处理写入失败。模型配置、凭据和界面偏好 SHALL 继续使用原有 Electron 用户数据路径。

#### Scenario: Launch from another working directory

- **WHEN** 普通源码启动或 Windows 安装版从另一目录启动
- **THEN** 书库、会话与诊断日志使用项目根或 EXE 所在目录下面各自约定的路径，「打开本地目录」打开实际作品目录

#### Scenario: Data location is not writable

- **WHEN** 应用无法在解析出的作品或会话目标目录中创建或写入数据
- **THEN** 应用报告失败路径和原因，其他位置不会出现替代书库或会话

#### Scenario: Isolate a desktop test

- **WHEN** E2E 使用显式临时根目录启动并重启后台
- **THEN** 书库、会话和诊断日志在同一个测试根下继续使用各自的路径，真实 data 目录和旧数据源均不被读写

### Requirement: Exclude local data and migration staging from Git

项目根的 Git 忽略规则 SHALL 覆盖 `data/` 和 `.data-migration/` 的全部内容，包括 `data/state/logs/` 的所有文件类型。项目 SHALL 无这些目录下的跟踪文件。

#### Scenario: Check ignored manuscript, history and diagnostic samples

- **WHEN** 用根目录下的作品、作品记忆、会话、前后端诊断日文件、非 JSONL 的日志路径及暂存文件路径检查 Git 规则
- **THEN** 所有示例路径均被忽略，两个目录下都没有已跟踪项
