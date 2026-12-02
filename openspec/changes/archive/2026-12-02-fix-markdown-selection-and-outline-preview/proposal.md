## Why

夜间主题下，当前行底色会盖住文字选区，作者拖选后看不清要复制的范围。部分已有大纲把章节标记放在列表项开头，预览会连同标记后的章号和概要一起隐藏，只剩下列表圆点。

## What Changes

- 让夜间 Markdown 源码编辑器中的文字选区明显区别于当前行底色和搜索高亮；段落自动折行后也能看清选区的起止位置。
- 让大纲的分屏和纯预览兼容 `- <!-- chapter:ch-221 --> 221 概要正文`：隐藏章节标记，正常显示同一列表项的章号和概要，并保留分屏滚动对应。
- 两项都是前端修复。不改写或迁移已有大纲，不变更保存逻辑，也不改 Harness、写作技能或提示词，不新增格式校验。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `interface-visual-system`：明确夜间 Markdown 源码编辑器的选区可见性和文字可读性。
- `markdown-novel-workspace`：明确预览兼容以章节注释开头的概要列表项，同时保留源码、原始 HTML 过滤和分屏滚动对应。

## Impact

- Markdown 编辑器和主题令牌（`src/MarkdownEditor.tsx`、`src/tokens.css`）；Markdown 工作区预览（`src/MarkdownWorkspace.tsx` 及必要的前端辅助模块）。
- 用合成文档增加 Electron 回归测试，覆盖选区可见性、两种预览模式以及分屏定位。
- 不改变桥接接口、文档格式、持久化或 Harness 行为。
