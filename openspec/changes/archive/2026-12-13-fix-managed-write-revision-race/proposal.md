## Why

普通受管 Markdown 写入在暂存新内容前完成最后一次修订检查。Windows 临时书库已复现外部程序在暂存期间改写、删除或抢先创建同一路径后，Writer 仍替换文件并报告保存成功。

## What Changes

- 每项受管 Markdown 替换在暂存完成后核对目标全文修订或预期缺失。发现外部变化时返回修订冲突，保留外部内容或删除状态。
- 批量提交遇到冲突时如实报告此前已提交的项和仍待提交的项。桌面正文保存沿用已有的冲突提示和草稿恢复操作。
- 用临时书库控制外部变更与文件替换的顺序，覆盖外部改写、删除、同路径创建和批次后续项冲突，并验证正常保存。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `markdown-novel-workspace`。为桌面和 Harness 共用的受管 Markdown 替换明确最终修订检查及冲突结果。

## Impact

变更集中在 `WorkspaceService` 的提交路径与回归测试，覆盖桌面正文及属性保存、章节排序、Harness 受管写入和引用维护产生的伴随改写。沿用现有冲突回执、诊断和草稿处理。
