## 1. 先固定失败边界

- [x] 1.1 在 `tests/novel-zip.test.ts` 保留原始 `portable ZIP keeps` 用例和全部断言。用临时合成 ZIP 增加确定性回归：只让受理采样 A 的 `ctimeNs` 与实际首读版本 R 不同，后续保持 R，验证 Windows 完成导入、仅通知一次且源包字节不变。先确认旧逻辑失败，不用等待、重试或跳过掩盖失败。
- [x] 1.2 分别覆盖排队后源文件消失、非普通文件、同名等长且修改时间相同的替换、原地等长改写且修改时间变化、路径初查与打开句柄身份不一致。核实替代版本不会被导入，失败后没有正式作品、发布通知或遗留暂存。

## 2. 分开核对受理来源与首读版本

- [x] 2.1 在 `transfer-path.ts`、`book-transfers.ts` 和 `TransferWork` 从同一次属性采样保留原标记并传递 ZIP 来源 A。用字段对照验证仅 Windows ZIP 首读前可容许单独的 `ctimeNs` 差异；其他字段变化、身份依据不足及非 Windows 不享受例外。确认受理不读包内容。
- [x] 2.2 在 `tests/book-transfers.test.ts` 核对请求重送、规范路径和跨格式同源互斥，包含可识别的同文件别名在状态时间变化时仍被占用。保留 TXT 校验、同书导出互斥及目标覆盖确认，不改变通用 `documentStamp`。
- [x] 2.3 在 `novel-zip.ts` 和 `zip-archive.ts` 核对路径与实际读取句柄，首读前确定 R，沿用同一句柄读取。读完关闭前严格复核句柄，暂存稿件和历史核验完成后严格复核路径。验证句柄释放、现有归档错误分类、限额及导出回读不受影响。

## 3. 将读取版本传至发布边界

- [x] 3.1 让 `prepareZip`、`prepareTransfer`、`transfer-thread.ts` 的成功消息及 `runThread` 交付已核实的 R，更新两个 Node 夹具的注入执行器。验证 ZIP 导入缺失读取结果时按中断失败，线程异常、取消及迟到结果不会触发发布。
- [x] 3.2 在管理器的发布前暂停点之后、进入 `publishing` 之前对照 R 严格复核并保留取消检查。验证 A 与 R 不同时，最终仍为 R 可以完成，最终回到 A 则报 `changed`；不得改用 A、临时重取基准或重试导入。
- [x] 3.3 分别在读取结束、暂存核验后和发布前制造单独的 `ctimeNs` 差异；另用真实文件覆盖读取后的等长改写并恢复修改时间、同名替换。验证冲突零发布、只清理本任务、下一任务可完成。

## 4. 回归与验收

- [x] 4.1 在 Windows、Node.js 24 连续独立运行原始单例至少六次并逐次记录结果，另验证不改名往返。运行 `node --import tsx --test tests/novel-zip.test.ts tests/book-transfers.test.ts`，核对重复导入、引用、损坏包、暂存损坏、导出目标冲突和取消恢复。
- [x] 4.2 运行 `npm run test:e2e -- tests/e2e/library-transfer.spec.ts`，用隔离 Electron 实例核实真实传输线程的 ZIP 成功往返和取消，不仅依赖进程内夹具。
- [x] 4.3 运行 `npm run typecheck`、`npm test`、改动文件的 `npx prettier --check`、`git diff --check` 和 `openspec validate --all --strict`。记录通过、失败和跳过项，区分定向结果与全量结果，不记录稿件、私有路径或原始日志。

## 验收记录（2026-12-31）

- Windows x64、NTFS、Node.js 24.22.3。修复前确定性用例只改变受理标记的 1 纳秒即报 `changed`；未改动原往返用例的行为断言。
- 修复后原 `portable ZIP keeps` 单例六次独立运行均通过，退出码依次为 0、0、0、0、0、0。各轮用例耗时依次为 450.0、452.7、451.7、464.0、467.6、426.2 毫秒。
- 两个传输测试文件合跑 24 项全部通过，无跳过。包含导出后不改名直接导入、改名后两次独立导入、三处状态时间冲突、实际文件替换和改写、取消与清理。两个测试文件另做严格 TypeScript 检查通过。
- `npm run test:e2e -- tests/e2e/library-transfer.spec.ts` 构建并运行隔离 Electron，4 项全部通过，无跳过，含真实线程 ZIP 往返和取消。
- 全量 `npm test` 退出码 0：1,401 项，1,400 通过、0 失败、1 项按配置跳过（本地权重与公开服务比对）。`npm run typecheck`、改动文件 Prettier、`git diff --check`、`openspec validate --all --strict`（17/17）均通过。
