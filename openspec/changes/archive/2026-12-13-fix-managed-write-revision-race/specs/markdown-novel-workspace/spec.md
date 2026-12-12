## ADDED Requirements

### Requirement: Check target revisions before replacing managed Markdown

桌面工作区、Harness 和引用维护共用的受管 Markdown 提交 SHALL 在暂存每项新内容后、替换目标前，核对目标全文修订是否符合该项预期。预期创建时 SHALL 核对目标路径缺失。发现实际修订或存在状态与预期不符时，提交 SHALL 报告修订冲突、清理该项临时文件，并保持目标文件的当前内容或缺失状态。冲突项 SHALL 留在待提交结果中，不得产生该项提交修订或受管提交通知。

#### Scenario: Preserve an external metadata edit before replacement

- **WHEN** 作者保存正文草稿，外部编辑器在新内容暂存期间只修改同一文档的 Markdown 属性，替换前复核读到这个外部修订
- **THEN** 保存报告冲突，磁盘保留外部版本，应用保留草稿及原基线，并提供复制草稿和重载磁盘版本的操作

#### Scenario: Preserve an external deletion before replacement

- **WHEN** 作者保存已存在文档的正文草稿，外部程序在暂存期间删除该文档，替换前复核发现目标缺失
- **THEN** 保存报告冲突，目标仍缺失，草稿仍可复制

#### Scenario: Preserve a document created by another process

- **WHEN** 受管写入预期创建文档，外部程序在暂存期间先在同一路径创建文件，替换前复核发现目标已存在
- **THEN** 写入报告冲突，磁盘保留外部创建的文档

#### Scenario: Report actual partial results when a later replacement conflicts

- **WHEN** 一次工作区提交已完成部分文件，后续替换项暂存后复核发现目标已被外部程序更新
- **THEN** 批次报告冲突，已完成项保留在磁盘及已提交结果中，冲突项和本次提交尚未执行的项仍在待提交结果中，受管变更通知只包含实际提交的项

#### Scenario: Commit normally when the expected revision matches

- **WHEN** 替换前复核确认目标仍为预期修订或目标如预期缺失，文件替换成功
- **THEN** 操作使用既有成功回执报告实际提交的文档
