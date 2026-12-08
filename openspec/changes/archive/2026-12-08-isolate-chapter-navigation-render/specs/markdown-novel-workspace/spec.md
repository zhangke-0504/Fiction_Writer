## ADDED Requirements

### Requirement: Chapter navigation is independent of body editing

当章节目录数据快照、目录状态、搜索词、选中章和界面语言均保持不变时，正文内容、草稿、生成预览或编辑模式的单独更新 SHALL 不重新从目录筛选章节、不重新执行逐章搜索匹配，也不重新生成章节列表行。此保证不要求复用目录重新读取后得到的新快照。

章节导航 SHALL 响应搜索、选中项、界面语言及有效目录状态和数据变化。搜索 SHALL 沿用标题回退与全半角、大小写及首尾空白的处理方式，匹配后保留原目录章号与总章数。修改搜索词 SHALL 将列表滚动到顶部；同次打开作品期间切章或切到非章节区块 SHALL 保留搜索词，打开另一本作品 SHALL 不沿用上一作品的搜索词。

#### Scenario: Edit, undo, or switch modes without recalculating the list

- **WHEN** 大作品的章节导航输入不变，作者编辑正文、撤销或切换 Markdown 模式
- **THEN** 草稿和编辑、预览模式按既有规则更新，不重新筛选目录或重新生成章节列表行；即使搜索只匹配一章也如此

#### Scenario: Find and select a chapter while preserving the unsaved draft

- **WHEN** 作者更改搜索词，用带首尾空白的全角或不同大小写词语只匹配原第 3 章，再用键盘选中该章、编辑正文并切章返回
- **THEN** 搜索时列表滚回顶部，匹配章仍显示原章号和原总章数；恢复完整列表后章序不变，返回原章时草稿仍在且未被自动保存

#### Scenario: Refresh the chapter list when the navigation changes

- **WHEN** 有效目录结果反映章节新建、改名、换序或删除，或目录读取状态发生变化
- **THEN** 列表按最新有效目录更新，搜索词继续生效，并保留加载、局部错误、读取失败和已确认无章节的区分；切换界面语言时章节区文案也随之更新
