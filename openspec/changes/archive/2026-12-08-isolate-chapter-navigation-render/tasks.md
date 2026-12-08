## 1. 隔离章节导航

- [x] 1.1 以轻量目录快照为依赖稳定章节数组，保留条目身份、章序及现有创建、排序和保存流程。
- [x] 1.2 拆出 memo 化的 `ChapterNavigation`，收窄输入，保留 DOM、ARIA、总数和各目录状态；把搜索词和列表 ref 移入常驻子组件，每轮过滤最多规范化一次查询。
- [x] 1.3 稳定新建和选章回调，保留原有清错误、审阅导航、资产滚动与选中行为，不捕获过期状态。

## 2. 无可见窗口验收

- [x] 2.1 在隔离的 Playwright Electron 用例中显式设 `FW_E2E_SHOW_WINDOW=0`；用 `book.create`、`book.changes.write` 准备合成作品，用 `book.navigation.read`、`book.doc.read` 核对目录、磁盘正文和修订。不使用 Computer Use、可见窗口、真实稿件或模型。
- [x] 2.2 增加功能回归：用带空白的全角及大小写查询只命中原第 3 章，检查原编号、总数、滚到顶部和键盘选中；编辑正文、切章返回验证草稿在且磁盘未保存。检查搜索词在同作品内的保留和切书重置。复用现有用例验证目录状态与元数据回读、语言、布局、独立滚动和审阅行为。
- [x] 2.3 用同一 400 章作品对照改前改后：目录就绪后分别用空查询和单结果查询，观测正文输入、撤销与单独切换预览模式时的章节区渲染和列表计算。改后这些操作的计数增量应为零；改变查询和调整章序应观测到真实更新。用临时计数或 CDP，报告观察边界，不断言耗时或改前绝对次数，不提交临时探针。

## 3. 检查与记录

- [x] 3.1 运行 `npm run typecheck`、`npm test`、触及文件的 Prettier 检查和 `openspec validate --all --strict`。
- [x] 3.2 保持 `FW_E2E_SHOW_WINDOW=0`，运行新增用例和相关 Electron 套件：`workspace.spec.ts`、`workspace-open.spec.ts`、`markdown-workspace.spec.ts`、`workspace-layout.spec.ts`、`viewport-scrolling.spec.ts`、`edit-review.spec.ts`；总结功能和计数结果，区分已消除的列表工作与未测的输入延迟。
