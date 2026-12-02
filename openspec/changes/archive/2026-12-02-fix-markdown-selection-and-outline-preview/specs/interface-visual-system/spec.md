## ADDED Requirements

### Requirement: Visible text selection in the night Markdown editor

夜间主题下，Markdown 源码编辑器 SHALL 使用主题令牌提供文字选区底色。实际选中的范围 SHALL 区别于未选中正文、当前行提示和搜索高亮，不被当前行底色遮挡；选区中的正文颜色与其实际底色的对比度 SHALL 不低于 4.5:1。

#### Scenario: Drag-select part of a wrapped paragraph at night

- **WHEN** 作者在夜间主题的源码或分屏模式下，从自动折行的同一 Markdown 源码行中拖选一段文字
- **THEN** 选区起止位置在各个受影响的视觉行上清晰可辨，未选中的文字不使用选区底色，选区内正文仍清晰可读
