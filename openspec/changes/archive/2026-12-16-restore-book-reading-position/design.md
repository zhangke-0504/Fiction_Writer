## Context

当前从书库点击作品进入工作区时，`Workspace`（`src/Workspace.tsx`）在组件初始化阶段固定执行 `useState<DocRef>({ type: 'book', id: bookId })`，且每次点击「返回书库」或关闭应用都会卸载工作区实例。与此同时，全局布局模式（`source` / `split` / `preview`）与侧栏宽度已通过 `localStorage`（`src/workspace-layout.ts`）跨重启持久化，单书模型偏好也已通过 `localStorage`（`src/session-model-preferences.ts`）按 `bookId` 隔离存储并随回收站彻底清理而删除；`src/markdown-scroll.ts` 中的 `connectMarkdownScroll` 已具备基于逻辑源码行号（`line`）在源码、分屏与预览之间双向换算滚动位置的能力。

## Goals / Non-Goals

**Goals:**
- 按作品（`bookId`）持久化最后的停留页面（`book` 基本信息、`subject` 列表/详情、`clue` 列表/详情、`outline` 全书大纲、`chapter` 章节详情）及 Markdown 文档视口逻辑行号，跨越返回书库与应用重启持续生效。
- 打开已有有效记录的作品时，直接初始化为目标页面而不先渲染「基本信息」再跳转；无有效记录时保持默认进入「基本信息」。
- 文档内容加载完成并挂载 `MarkdownWorkspace` 后，按逻辑源码行号一次性恢复视口滚动位置，适配 `source`、`split`、`preview` 三种模式及窗口/侧栏宽度，且不移动光标或抢占编辑器焦点。
- 在高频滚动时做防抖持久化，并在切页、返回书库和窗口退出前立即同步落盘；当已记录的文档缺失或行数缩短时安全回退或钳制行号。
- 回收站永久清理作品完成时，同步清除该作品的停留位置记录。

**Non-Goals:**
- 不恢复编辑器光标选区，也不在进入详情页时自动聚焦编辑器。
- 不把视口位置写入后端文件系统（`data/`）或修改 Markdown frontmatter。
- 不在书库列表项上增加“上次阅读位置”徽标或副标题提示。
- 不持久化临时弹窗（如属性编辑弹窗、诊断弹窗）或单次会话的章节搜索词。

## Decisions

1. **按书隔离的本地持久化模块（`src/book-reading-position.ts`）**
   - **方案**：参照 `src/session-model-preferences.ts`，使用 `localStorage` 按 `fiction-writer.reading-position.<bookId>` 存储 JSON 记录 `{ doc: DocRef, viewportLine?: number }`，并提供内存缓存与 `try/catch` 容错校验。
   - **理由**：与现有 `workspace-layout.ts`、`interface-preferences.ts`、`session-model-preferences.ts` 保持一致的 Electron `userData` 本地偏好边界；无需新增主进程/Worker IPC，零磁盘文件写放大，且天然跨应用重启保留。
   - **替代方案**：仅存在 `App` 内存 `Map` 中（重启即丢失，不符合跨重启需求）；写入 `data/state/`（纯前端视图位置无需引入后台文件 I/O 与跨进程同步）。

2. **以逻辑源码行号（`viewportLine`）作为唯一滚动度量**
   - **方案**：复用 `connectMarkdownScroll` 维护的逻辑源码行号 `line`（支持小数行偏移），在写入存储时将滚动到底部（`line === Infinity`）编码为 `Number.MAX_SAFE_INTEGER`（避免 `JSON.stringify(Infinity)` 序列化为 `null`），恢复时钳制到 `[0, doc.lines + 1]`。
   - **理由**：全局显示模式（`source` / `split` / `preview`）与侧栏宽度在不同书籍间共享，用户切换其他书并改变模式或窗口尺寸后再回来时，像素 `scrollTop` 会失准，而逻辑源码行号可通过 `moveSource` 与 `previewAnchors` 精确还原到同一段落。

3. **两阶段无闪烁恢复时序**
   - **阶段一（挂载即选页）**：`Workspace` 初始化 `selection` 时通过惰性初始化函数读取 `readBookReadingPosition(bookId)?.doc`，若合法且 `doc.type !== 'book'` 则直接以此作为初始 `selection`（`book` 类型统一规范为 `{ type: 'book', id: bookId }`）。首帧即发出对应 `book.doc.read` 请求，杜绝先闪现「基本信息」再跳转。
   - **阶段二（文档就绪后一次性注入行号）**：为每次打开书籍维护一份一次性待恢复目标 `{ doc, line }`（存于 `ref`）。当目标 `manuscript` 首次加载完成且当前 `selection` 仍匹配该目标时，由 `MarkdownWorkspace` 调用滚动控制器的 `restoreLine(line)`：
     - `source` / `split` 模式调用 `moveSource(clampedLine)`，利用其内置 `editor.requestMeasure()` + `requestAnimationFrame` 二次校正应对长文档视口外折行高度估算偏差；
     - `preview` 模式在 `previewCurrent`（`useDeferredValue(value) === value`）就绪后按 `previewAnchors` 插值设置 `preview.scrollTop`；
     - 恢复动作触发的 `scroll` 事件通过 `expected` 抑制，且恢复完成后立即消费并清空该一次性目标，不干扰后续用户滚动或后台修订刷新。

4. **防抖写入与关键生命周期同步落盘**
   - **方案**：`Workspace` 持有当前书最新位置的内存快照 ref。滚动回调触发 `300ms` 防抖写入；在用户主动切换导航（`select`）、点击「返回书库」（`back`）、组件卸载以及监听 `window` 的 `pagehide` / `beforeunload` 事件时，取消未触发的定时器并立即同步写入 `localStorage`。
   - **保护机制**：在首次页面确认/回退逻辑就绪前，不因加载中间态覆盖已有持久化记录；切到列表页（`subject` 或 `clue` 且 `id === ''`）时记录 `{ doc: { type, id: '' } }` 且不携带 `viewportLine`。

5. **缺失文档回退与永久清理联动**
   - 当 `Workspace` 现有目录校验检测到恢复的目标文档已被外部删除或损坏（`Workspace.tsx` 既有回退分支）时，同步将回退后的目标（`chapter`/`outline` 回退至 `book`，`subject`/`clue` 详情回退至对应列表）持久化，避免下次打开重复落入缺失分支。
   - 在 `src/Library.tsx` 中执行 `book.purge` 成功以及消费 `completedBookDeletions` 时，与 `forgetBookModelPreferences(id)` 同步调用 `forgetBookReadingPosition(id)`。

## Risks / Trade-offs

- **[长文档异步折行高度测量延迟]** → 依赖 `connectMarkdownScroll` 已有的 `moveSource` 二次 `requestAnimationFrame` 校正逻辑，在 CodeMirror 完成视口高度测量后再对齐一次。
- **[快速切换文档导致旧文档延迟滚动事件污染新文档位置]** → 滚动回调携带文档标识或随 `MarkdownWorkspace` 的 `key={`${manuscript.type}/${manuscript.id}`}` 销毁重建，并在 `select` 切换瞬间立即重置当前记录的 `viewportLine`。
- **[已有 E2E 用例对默认打开页面的假设]** → 现有测试均使用独立 `FW_TEST_ROOT` 与全新 `userData`，首次打开书籍仍默认进入「基本信息」；任务阶段需回归现有 E2E 套件确认无意外冲突。
