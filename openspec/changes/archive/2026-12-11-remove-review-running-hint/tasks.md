## 1. 精简待审栏

- [x] 1.1 从 `src/EditReviewPanel.tsx` 移除运行说明节点，让有待审文件时标题区直接接清单；保留会话运行状态及审阅操作和反馈。
- [x] 1.2 清理仅供该说明使用的中英文文案、CSS 选择器及未被其他消费者使用的派生展示字段；保留活跃 Run 跟踪和审阅选择逻辑。

## 2. 回归验证

- [x] 2.1 扩展 `tests/e2e/edit-review.spec.ts` 的本地 Run 夹具：确认 Run 正在运行且有已发布改动时，中英文待审栏均不再包含该提示，消息区运行状态仍可见，待审文件仍可定位且审阅操作可用。
- [x] 2.2 运行受影响的 Playwright 审阅用例、`npm run typecheck`、改动文件的 Prettier 检查和 `openspec validate --all --strict`。
