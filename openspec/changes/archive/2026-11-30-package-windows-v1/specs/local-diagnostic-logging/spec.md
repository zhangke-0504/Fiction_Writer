## MODIFIED Requirements

### Requirement: Local daily append-only diagnostic files

应用 SHALL 在当前数据根的 `state/logs/` 为 renderer 和后端分别追加 UTF-8 JSONL 日文件 `frontend-YYYY-MM-DD.jsonl` 和 `backend-YYYY-MM-DD.jsonl`。后端文件包含主进程与后台 worker，须区分来源。普通源码启动 SHALL 写入项目根的 `data/state/logs/`；Windows 安装版 SHALL 写入安装向导所选根的 `<所选根>/data/state/logs/`；E2E SHALL 写入其临时根下的 `state/logs/`。日文件按接纳事件时的本地日期选择，不随 UI 切页、重启或后台重启而清空，也不上传。正常启动须写后端启动和前端就绪记录。未就绪时须避免生成前端就绪记录。记录的时间、启动标识和来源应能区分同日多个应用运行实例。

#### Scenario: Append distinct startups to the same day's files

- **WHEN** 应用在同一个本地自然日正常启动、退出，然后重新启动
- **THEN** 两份原有文件保留第一次的记录且新增第二次的启动记录，两个 `bootId` 不同，不生成额外的每日主文件

#### Scenario: Use the actual application data directory

- **WHEN** 普通源码启动，或 Windows 安装版在用户选择的根下从另一工作目录启动，且旧日志路径仍存在
- **THEN** 本次的两类日文件只在当前数据根的 `state/logs/` 下追加；安装版不写入 `<所选根>/app/` 或旧的 Electron 日志目录

#### Scenario: Isolate desktop test logs

- **WHEN** E2E 在显式临时根目录中启动，随后重启后台或再次启动应用
- **THEN** 两类诊断文件都在 `<FW_TEST_ROOT>/state/logs/` 中追加，常规启动的日志目录和旧日志源保持原状

#### Scenario: Continue daily diagnostics after copying retained files

- **WHEN** 当前本地日期的前端和后端日文件已经从旧目录复制到新日志路径，应用在当天启动
- **THEN** 两个文件各自保留复制的原始字节，并追加本次启动的记录，旧诊断 ID 和本次诊断 ID 都可检索

#### Scenario: Rotate at local midnight without restart

- **WHEN** 应用在本地午夜两侧接纳事件，包括一次与 UTC 日期不同的本地日期
- **THEN** 事件写入自己的本地日文件；即使写入队列跨过午夜，已分配的有效日期也不被更改

#### Scenario: New records remain readable after a truncated line

- **WHEN** 前一次异常退出留下了没有换行结尾的残缺记录，下一次仍在同一天运行
- **THEN** 旧文件不被覆盖，新启动记录从独立行开始，可以作为 JSON 解析
