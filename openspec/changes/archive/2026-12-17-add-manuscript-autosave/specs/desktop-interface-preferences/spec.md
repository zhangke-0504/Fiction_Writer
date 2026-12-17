## ADDED Requirements

### Requirement: Local manuscript autosave preference

Writer SHALL 在设置 → 常规提供可用键盘操作的「自动保存」开关（英文为「Auto-save」），说明停笔 2 秒、持续输入 15 秒和离开时保存到原 Markdown 文件。偏好独立于自动续写、模型及作品，所有作品共用，本机跨重启保留。没有有效偏好时 SHALL 默认开启，明确保存的关闭选择必须保留。设置、编辑状态、跨页问题和退出提示 SHALL 支持简体中文和英文，不改变作品名称或正文。

关闭开关 SHALL 取消尚未发出的自动请求，不中断已经发出的保存及核对，不丢弃后续输入，也不取消手动请求。重新开启本身 MUST NOT 批量提交旧的手动草稿；该文档下一次作者编辑才重新参与自动调度。偏好只记录开关，不存放正文。

#### Scenario: Enable by default and remember a deliberate opt-out

- **WHEN** 新装或升级后没有有效偏好且未配置模型，作者打开常规设置，随后关闭自动保存、切换作品并重启
- **THEN** 初始为开启，重启后所有作品仍关闭；切章或离开页面不会自动提交手动草稿，保存按钮和 `Ctrl+S` 仍可用

#### Scenario: Disable with an outstanding save

- **WHEN** 已经发出甲稿的保存，作者继续输入乙稿，进入设置并在乙稿尚未发出时关闭自动保存
- **THEN** 甲稿仍按实际结果核对，乙稿留在内存，不再自动提交；重新开启开关不会立即写入乙稿，该文档下一次编辑才重新计时

#### Scenario: Keep completion and localization independent

- **WHEN** 作者在英文常规设置用键盘关闭自动续写、保留自动保存，再将界面切换为简体中文
- **THEN** 两个选择互不影响，开关、说明和保存反馈使用当前语言，稿件保存不需要可用模型
