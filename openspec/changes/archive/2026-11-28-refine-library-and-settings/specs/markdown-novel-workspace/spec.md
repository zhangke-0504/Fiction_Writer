## MODIFIED Requirements

### Requirement: Personal library and novel creation

书库 SHALL 展示个人作品，提供新建、打开编辑、直接硬删除和打开作品本地目录。新建弹窗 SHALL 要求小说名与简介，允许选填题材和文风，不显示作者、语言、一句话前提、目标读者或独立语调字段。V1 SHALL 省略「其他」书库分类入口、导入和归档。

每本小说 SHALL 在行尾显示一个 `…` 操作按钮，展开的菜单在简体中文下依次显示「编辑」「删除」「打开本地目录」。操作按钮和菜单项 SHALL 可用键盘操作。点击菜单外部或按 `Esc` SHALL 关闭菜单，按 `Esc` 后焦点回到该行的操作按钮。点击书名 SHALL 直接进入该作品的编辑工作区。

书库 SHALL 移除底部「作品以 Markdown 保存在本机」提示。需要显示分页或书库读取提示时，书库 SHALL 提供相应控件。两者均无需显示时，列表 SHALL 使用原本用于页脚的空间。

「打开本地目录」SHALL 在系统文件管理器中打开当前作品保存 Markdown 文件的实际目录，根据作品身份定位，并且在未配置模型时也可用。目录不可用或系统无法打开时，书库 SHALL 显示失败提示。

#### Scenario: Create a novel with required fields only

- **WHEN** 用户填写非空小说名和简介，留空题材与文风并创建
- **THEN** 作品出现在个人书库，点击「编辑」能打开该作品，即使尚未配置任何模型

#### Scenario: Reject incomplete creation

- **WHEN** 用户未填写小说名或简介，或仅填写空白字符
- **THEN** 弹窗显示对应校验信息，书库和磁盘上不产生该作品

#### Scenario: Hard-delete a novel

- **WHEN** 用户在书库点击删除且作品可删除
- **THEN** 系统不弹确认或移入归档，移除作品目录和书库条目，重启后也不显示该作品

#### Scenario: Use the last visible book's actions

- **WHEN** 作者在最小受支持的窗口中打开书库最后一个可见作品的操作菜单
- **THEN** 三项操作均完整显示在窗口内，可通过键盘选择，且只作用于该作品
- **AND** 点击菜单外部或按 `Esc` 能关闭菜单

#### Scenario: Open a renamed novel's Markdown directory

- **WHEN** 作者改名并保存后，从书库选择该作品的「打开本地目录」
- **THEN** 系统文件管理器打开此前保存该作品 Markdown 的同一实际目录，即使尚未配置任何模型

#### Scenario: Report an unavailable novel directory

- **WHEN** 作者选择「打开本地目录」时作品目录已不可用，或系统文件管理器打开失败
- **THEN** 作者在书库看到打开失败的提示

### Requirement: Library pagination within the viewport

The library SHALL search the full collection using the existing title and author matching rules, preserve the collection's title order, and paginate the matching results by the number of complete rows that fit in the available list area. Page navigation SHALL display the current and total page counts whenever there are multiple pages and SHALL keep its controls reachable without scrolling the library or the root document. Boundary controls SHALL be disabled at their respective ends.

#### Scenario: Browse more books than fit in one page

- **WHEN** the collection exceeds the number of books that fit in the window
- **THEN** the user can visit every book in title order through previous and next controls, and every visible row and its action menu button fit entirely in the list area

#### Scenario: Search a book from another page

- **WHEN** the user changes the query from a later page to match books outside that page
- **THEN** the library shows the first page of matches from the complete collection and shows the existing empty-results state if nothing matches

#### Scenario: Resize or delete from the last page

- **WHEN** the user resizes the library window
- **THEN** the library recalculates the number of rows and shows the page containing the first previously displayed book if it still matches
- **AND** when deleting or refreshing leaves a page beyond the end of the results, the library shows the last valid page or the empty state

#### Scenario: Create a book and return from its editor

- **WHEN** the user creates a book from the library
- **THEN** the library clears the query and shows the page containing the created book
- **AND** when the user returns to the library from an opened book, the prior query and page are restored within the current bounds

#### Scenario: Use the list space when the footer is unnecessary

- **WHEN** 当前匹配结果能完整显示在一页且书库没有读取提示
- **THEN** 书库底部没有本机存储提示，列表使用原页脚空间显示作品
- **AND** 当匹配结果超过单页容量或出现读取提示时，相应控件可用
