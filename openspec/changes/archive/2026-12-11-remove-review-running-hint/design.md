## Context

`src/EditReviewPanel.tsx` 根据 `review.running` 在待审标题和文件清单之间渲染 `.edit-review-live` 说明。`src/Harness.tsx` 已在会话消息区单独报告 Run 状态；待审按钮是否可用由已发布版本、待审项和当前操作状态决定，不由这句说明决定。

## Goals / Non-Goals

**Goals:** 移除说明行及其无障碍播报，让待审标题直接接文件清单，不留下多余间距。

**Non-Goals:** 不改会话运行状态、待审范围、文档定位、保留或撤回、结果和错误反馈，以及 Run 运行中发布后续待审改动的流程。

## Decisions

- 在 `EditReviewPanel` 移除该说明节点；清理 `src/i18n/edit-review.ts` 中仅供该节点使用的中英文文案，以及 `src/edit-review.css` 中相应的选择器。相比改短或仅用 CSS 隐藏，移除节点不保留多余行或重复的 `role="status"` 播报。保留共享样式中的其他选择器。
- 核对消费者后，仅清理 `src/use-edit-review.ts` 中供该说明使用的派生 `running` 字段。保留用于选择活跃审阅 Run 和管理审阅选择的 `activeRuns` 跟踪，以及会话消息区自己的运行状态。
- 复用 `tests/e2e/edit-review.spec.ts` 中的本地脚本化 Run：实际发布待审改动后保持 Run 活跃，检查提示不出现，同时文件清单和审阅操作仍可用。

## Risks / Trade-offs

- 误清理运行状态或其他反馈 → 只移除这句说明及其专用渲染依赖；验证会话状态与待审操作仍在。
- 测试因 Run 已结束而误通过 → 先确认同一 Run 仍在运行且有已发布的待审项，再断言说明缺失。
