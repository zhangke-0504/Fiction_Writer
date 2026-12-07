## ADDED Requirements

### Requirement: Independent navigation and document loading on workspace open

从书库打开可编辑的作品时，工作区 SHALL 先显示该作品书名和返回入口，默认仍进入基本信息。章节目录 SHALL 从 Markdown 的文件身份和元数据重建，保持章序、查找和选择。目录与当前文档 SHALL 独立就绪，不以通读普通未选中文档的正文、计算其全文修订或完成整书引用诊断作为前提。不需要模型配置或预先建立索引。

界面 SHALL 区别目录加载中、已确认没有章节、局部错误和读取失败；未确认目录为空时 MUST NOT 显示「暂无章节」。一个文件的读取或解析错误 SHALL 得到局部提示，不妨碍其他正常文档打开。需要全文的整书诊断 SHALL 在工作区可用后完成，不能挡住目录浏览、选章和编辑，也不得改变实际文件。

后台或外部变更引发回读时，工作区 SHALL 按当前文档的真实文件修订刷新或提示草稿冲突，即使目录元数据未变。加载中的、失败的或不完整的目录 MUST NOT 被当作文档已删除；确认删除后仍保护可复制的草稿且不得通过正文保存重建文件。已被切书、切章或较新回读取代的结果 MUST NOT 更新当前视图。

#### Scenario: Open the default document while the directory is loading

- **WHEN** 未配置模型的作者首次从书库打开一本已有作品，且章节目录仍在读取
- **THEN** 显示该作品书名、返回入口和目录加载状态，基本信息在自己的文档读取完成后可用，不等待章节目录

#### Scenario: Find and edit a chapter before the full-book diagnostics finish

- **WHEN** 作者打开没有索引的大书，基本信息读取或整书诊断尚未完成，但普通章节的目录元数据已读到
- **THEN** 作者可按原章序浏览和查找章节，并在当前待查看的正文可用后按既有模式读写；目录不依赖通读未选中章节的正文

#### Scenario: Distinguish an empty chapter list from an unreadable one

- **WHEN** 章节目录还在加载或无法确认其内容
- **THEN** 显示相应的加载或错误提示，不报告「暂无章节」；只有成功确认无章节时才显示空状态

#### Scenario: Report a malformed file and a deferred broken reference

- **WHEN** 作品里有一份元数据无法解析的文档，另有一条只能读取正文才发现的断链
- **THEN** 正常条目仍可打开，坏文件得到局部诊断，后台整书诊断完成后可查看断链，原稿保持不变

#### Scenario: Reconcile a body-only external edit

- **WHEN** 外部编辑器只改了当前章的正文，工作区收到变更或通过焦点、通知序号补读
- **THEN** 无草稿时更新正文；有草稿时保留未保存文字、提示真实修订冲突，阻止以旧修订覆盖文件

#### Scenario: Preserve the draft through a partial directory read and a confirmed deletion

- **WHEN** 选中章有未保存草稿，目录临时读不全，随后最新的有效磁盘结果确认该章已被删除
- **THEN** 临时失败不触发删除回退；确认删除后保留可复制的草稿，无法通过保存重建已删除章

#### Scenario: Ignore a superseded workspace or document result

- **WHEN** 作者返回书库后打开另一本书，或在正文返回前改选章节，旧请求随后才完成
- **THEN** 当前书名、目录、选中项、正文和文件诊断不会被已失效的请求覆盖
