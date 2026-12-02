## MODIFIED Requirements

### Requirement: Opt-in inline writing completion

Writer SHALL 在「常规」设置中提供开启或关闭自动续写的开关，沿用现有自动续写偏好。缺少可识别的已保存偏好时，Writer SHALL 默认开启自动续写并显示为勾选。已开启续写且当前小说的续写模型配置可用时，全书大纲、已有主体的说明、已有伏笔的说明和章节正文 SHALL 在源码和分屏模式的可编辑区域提供该功能。

#### Scenario: Show the default completion setting

- **WHEN** 用户没有已保存的自动续写偏好，或已保存的值无法识别，并打开「常规」
- **THEN** 自动续写开关显示为勾选

#### Scenario: Restore an existing completion setting

- **WHEN** 用户已有明确保存为开启或关闭的自动续写偏好，并打开「常规」
- **THEN** 自动续写开关恢复已保存的选择，包括关闭

#### Scenario: Edit with completion disabled or unavailable

- **WHEN** 自动续写关闭、当前小说无可用的续写模型配置，或当前仅显示 Markdown 预览或只读正文
- **THEN** Writer 不为该编辑状态发出续写请求，并保留原有的编辑、保存及预览行为
