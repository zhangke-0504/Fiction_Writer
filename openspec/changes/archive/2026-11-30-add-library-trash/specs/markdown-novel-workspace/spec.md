## ADDED Requirements

### Requirement: Restore and permanently purge novels from the library trash

书库 SHALL 在「个人」旁提供可用键盘切换的「回收站」页签，默认打开「个人」。页签 SHALL 显示各自的作品数量；搜索 SHALL 只匹配当前页签的书名和已有作者。回收站 SHALL 显示作品和移入时间，较新移入的作品排在前面，并提供「恢复」「清理」，不提供打开编辑或打开本地目录。回收站为空时 SHALL 显示相应空状态。首版 MUST NOT 自动清理、提供批量操作或一键清空。本功能 SHALL 在未配置模型时可用。

从个人书库「删除」作品 SHALL 直接移入回收站而不执行硬删除。回收站中的作品 SHALL 保留原作品 ID、已保存的稿件和作品记忆、已保存的关联会话和会话模型偏好，重启不改变这些数据或其回收站状态。回收站状态 SHALL 阻止应用通过作品 ID 打开或修改稿件。点击「恢复」SHALL 将作品移回原位置并重新列入个人书库，不改变 ID、不自动打开作品，也不自动续跑任务。移入或恢复失败时 SHALL 显示错误并按实际状态刷新，不得覆盖已有目录或因为重名而改用另一作品 ID。

在回收站点击「清理」SHALL 显示点名该作品的确认，明确稿件和关联会话将永久删除、且无法恢复。取消 MUST NOT 发起清理请求。后台 SHALL 仅为回收站中的作品受理新的硬删除，不得将清理请求转向个人作品目录。已受理但未完成的清理 SHALL 在回收站显示待清理状态、失败时报告阶段和已完成部分并允许重试；MUST NOT 允许恢复，也不得因稿件目录或 `book.md` 已部分清理而丢失待清理入口。

硬删除 SHALL 在作品目录、关联会话及其持久状态完成清理后才报告成功。收到清理完成结果或重启续删完成的通知后，书库 SHALL 移除回收站条目并清除目标 `bookId` 的会话模型偏好。移入或清理失败不得清除偏好。升级前已受理的硬删除 SHALL 按旧规则完成，不转换为可恢复条目；这不是新受理的个人目录清理请求。

#### Scenario: Move a novel to the trash and restore it after restarting

- **WHEN** 未配置模型的作者从个人书库删除一本小说、重启应用并在回收站恢复它
- **THEN** 作品移入后不出现在个人列表或其搜索结果，回收站显示作品和移入时间，两个页签数量更新
- **AND** 恢复后作品以原 ID 回到个人列表，已保存的稿件和作品记忆完整，应用仍停留在书库

#### Scenario: Do not overwrite an occupied restore destination

- **WHEN** 作者恢复小说时原位置已被同 ID 的目录占用
- **THEN** 书库提示冲突，不覆盖该目录，原作品和数据留在回收站；其他作品可继续使用

#### Scenario: Confirm the permanent purge of one trashed novel

- **WHEN** 作者点击某条作品的「清理」，先取消，再重新点击并确认
- **THEN** 取消不改变稿件、条目或会话；确认后仅清理该作品，清理完成后移除条目及其模型偏好，不影响另一同名作品

#### Scenario: Reject a purge for a personal novel

- **WHEN** 一个清理请求针对仍在个人书库且没有回收站条目的作品
- **THEN** 后台拒绝该请求，作品目录、会话和模型偏好均不受影响

#### Scenario: Keep a partially purged novel visible and retryable

- **WHEN** 已受理的清理因磁盘或会话错误未完成，作品信息文件已不可用，应用随后重启
- **THEN** 书库仍按可用标题或作品 ID 显示待清理条目并报告失败；不提供恢复，修复问题后可重试，续删完成后才移除条目

## MODIFIED Requirements

### Requirement: Personal library and novel creation

书库 SHALL 展示个人作品，提供新建、打开编辑、移入回收站和打开作品本地目录。新建弹窗 SHALL 要求小说名与简介，允许选填题材和文风，不显示作者、语言、一句话前提、目标读者或独立语调字段。V1 SHALL 省略「其他」书库分类入口、导入和归档。

个人书库每本小说 SHALL 在行尾显示一个 `…` 操作按钮，展开的菜单在简体中文下依次显示「编辑」「删除」「打开本地目录」。操作按钮和菜单项 SHALL 可用键盘操作。点击菜单外部或按 `Esc` SHALL 关闭菜单，按 `Esc` 后焦点回到该行的操作按钮。点击书名 SHALL 直接进入该作品的编辑工作区。

书库 SHALL 移除底部「作品以 Markdown 保存在本机」提示。需要显示分页或书库读取提示时，书库 SHALL 提供相应控件。两者均无需显示时，列表 SHALL 使用原本用于页脚的空间。

「打开本地目录」SHALL 在系统文件管理器中打开当前作品保存 Markdown 文件的实际目录，根据作品身份定位，并且在未配置模型时也可用。目录不可用或系统无法打开时，书库 SHALL 显示失败提示。

#### Scenario: Create a novel with required fields only

- **WHEN** 用户填写非空小说名和简介，留空题材与文风并创建
- **THEN** 作品出现在个人书库，点击「编辑」能打开该作品，即使尚未配置任何模型

#### Scenario: Reject incomplete creation

- **WHEN** 用户未填写小说名或简介，或仅填写空白字符
- **THEN** 弹窗显示对应校验信息，书库和磁盘上不产生该作品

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
