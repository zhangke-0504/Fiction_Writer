## Why

目前每次从书库打开作品时，工作区都会重置到「基本信息」页首。作者在返回书库切换作品或关闭重启应用后，需要重新翻找此前正在阅读或编辑的章节、大纲、主体、伏笔及正文行位置，频繁打断创作心流。按作品持久化最后的停留页面与视口行号，可以让作者再次进入任意书籍时无缝续接上次的工作上下文。

## What Changes

- 按作品（`bookId`）在本地持久化最后停留的工作区页面（基本信息、主体列表/详情、伏笔列表/详情、全书大纲、具体章节）及 Markdown 文档的视口逻辑行号，跨越返回书库与应用重启持续生效。
- 从书库打开已有停留记录的作品时，初始化即定位到目标页面，不先显示「基本信息」再跳转；无有效记录时保持默认进入「基本信息」。
- 打开 Markdown 文档详情页且存在有效视口行号记录时，在文档内容就绪后按逻辑源码行号恢复视口滚动位置，兼容源码、分屏和预览三种模式及窗口尺寸变化，且仅恢复视口位置、不主动聚焦编辑器。
- 滚动时按防抖策略写入本地存储，并在切页、返回书库及窗口关闭（`pagehide`/`beforeunload`）时立即同步落盘，避免丢失最后停留位置。
- 当已记录的文档被外部删除或内容行数缩短时，平滑回退到对应列表页或「基本信息」并更新记录，或将行号钳制到有效文档范围内。
- 在回收站永久清理作品完成（含重启续删完成）时，同步清除该作品的停留位置记录；移入回收站及清理失败时保留记录。
- 书库列表不增加额外视觉提示，点击书名直接跳转到恢复页面。

## Capabilities

### New Capabilities

无（本次变更为现有小说工作区能力的扩展）。

### Modified Capabilities

- `markdown-novel-workspace`: 新增按作品持久化与恢复上次停留页面及 Markdown 文档视口行号的要求，明确无记录默认进入基本信息、目标缺失回退与越界钳制规则，并补充回收站永久清理时清除该书停留位置记录的行为。

## Impact

- **新增模块**：`src/book-reading-position.ts`（参照 `src/session-model-preferences.ts`，使用 `localStorage` 按 `bookId` 隔离存储、校验与清理）。
- **渲染端改动**：`src/markdown-scroll.ts`、`src/MarkdownWorkspace.tsx`、`src/Workspace.tsx`、`src/Library.tsx`。
- **测试补充**：新增 `tests/book-reading-position.test.ts` 单元测试与 `tests/e2e/reading-position.spec.ts` 桌面端 E2E 回归测试，并检查现有 E2E（如 `workspace-open.spec.ts` 等）是否受默认打开行为影响。
- **无破坏性影响**：不修改后端 Electron IPC、不改写磁盘 Markdown 文件结构、不依赖模型配置。
