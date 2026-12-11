## ADDED Requirements

### Requirement: Omit the generic running hint from pending reviews

Harness 待审栏在有待审文件可显示时，SHALL 让现有标题区直接接文件清单。待审栏 MUST NOT 因审阅 Run 正在运行而显示或播报「写作进行中，可以审阅已发布的改动」或对应英文提示，亦不得为该说明保留空行。消息区原有的 Run 状态与审阅栏的操作结果、冲突和错误反馈 SHALL 保持不变。已发布的待审改动仍 SHALL 可在 Run 运行时查看、定位、保留或撤回。

#### Scenario: Show pending files without a second running notice

- **WHEN** 所查看的会话 Run 仍在运行，且已发布待审文件，作者在简体中文或英文界面打开该会话
- **THEN** 消息区仍显示该 Run 正在运行，待审标题下直接显示待审文件清单，不显示或播报额外的运行说明；作者仍可定位及处理已发布的改动
