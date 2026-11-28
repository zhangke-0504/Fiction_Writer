# Local Workspace Data Specification

## Purpose

规范 Fiction Writer 的本地书库和会话存储路径、项目数据的 Git 忽略规则，以及 Windows 旧书库和会话的迁移。

## Requirements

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

### Requirement: Migrate the existing Windows library and sessions together

应用 SHALL 提供显式的一次性本机迁移入口，从 Windows「文档」的 `Fiction_Writer/library` 和实际 Electron 用户数据目录的 `sessions/` 复制数据。迁移 SHALL 保留书库结构、作品 ID、作品记忆、Session ID 和 JSONL 内容，校验文件清单和内容后将两类数据一起写入 `data/`。旧数据 SHALL 保留以便回退。正常启动的书库和会话 SHALL 只读取当前 `data/`。

#### Scenario: Migrate books, memory and session history

- **WHEN** 应用已关闭，目标不存在，旧路径包含书库、作品记忆和会话，维护者运行迁移
- **THEN** `data/` 中对应的相对路径及文件内容与旧源一致，原目录可供回退，下一次正常启动读取新目录

#### Scenario: One legacy location is absent

- **WHEN** 只有一个旧数据目录存在且可读，目标不存在
- **THEN** 迁移该目录并创建另一个空数据目录，报告缺少的旧来源。两个旧来源都不存在时报告没有可迁移数据

#### Scenario: Encounter existing data or a copy error

- **WHEN** 目标目录已存在、桌面实例仍在运行，或复制及校验未成功
- **THEN** 迁移报告冲突或失败，源数据和已有目标数据保留，未完成的数据不会出现在最终 `data/` 目录

#### Scenario: Retry after a migration attempt

- **WHEN** 未发布的暂存目录存在，或已成功迁移后再次运行命令
- **THEN** 未发布的暂存内容不会作为正常运行数据读取。目标尚未发布时可重试，目标已存在时完整保留其中的迁移数据和后续写入
