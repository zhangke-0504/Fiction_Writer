## 1. 缩小共享刷新范围

- [x] 1.1 在 `useRuntime` 用事件到达前的 Worker 与序号基线判断连续性，仅对确定来自另一作品的连续 `book-change` 跳过共享刷新；保守处理无效 ID、Windows 大小写差异和 Worker 更换或未建基线。
- [x] 1.2 保留收据、重复序号处理、断档补读、`seen`、运行快照调度及已排队的 `traceTrigger`；保持 `snapshot_advanced`、书库、聚焦、配置、后台重启、独立审阅和本地保存的既有路径。

## 2. 回归与验证

- [x] 2.1 用隔离双书、隐藏 Electron 和脚本化后台运行复现 A 的真实受管提交及可归属的文件监听。B 预先打开文档并具备可请求的审阅详情。用事件顺序和 Worker/序号关联日志，在测试层计数 `book.navigation.read`、`book.doc.read`、`book.diagnostics.read`、`review.bookSnapshot` 和 `review.detail`；确认连续跨书通知仍被消费，但不触发这些 B 请求。不以固定等待、固定毫秒收益或 `runtime.snapshot` 零请求为验收条件。
- [x] 2.2 用可控顺序覆盖「消费 A 的连续通知后 B 更新」与「丢掉 B 的通知后先收到 A 的跨书通知」；分别验证不误报断档、断档补读，并保留快照先于推送的补读覆盖。验证同书干净文档更新及草稿冲突提示，检查连续跨书通知不覆盖其他待处理刷新触发。
- [x] 2.3 覆盖保守边界：无归属、缺少可靠序号或 Worker、Worker 更替或未建基线、仅大小写不同的 ID。复用相关回归检查书库操作、本地保存、配置、聚焦、重启、审阅及并行会话预览语义未变。
- [x] 2.4 运行类型检查、相关 Node 回归与 `workspace`、`workspace-open`、`parallel-novel-sessions` 等相关 Electron 用例；对触及文件运行 Prettier，并运行 `openspec validate --all --strict`。汇报可归因的读取次数和恢复验证结果，不调用真实模型或使用真实稿件。
