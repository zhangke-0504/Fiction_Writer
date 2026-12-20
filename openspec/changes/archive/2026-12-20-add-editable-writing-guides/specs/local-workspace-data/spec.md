## ADDED Requirements

### Requirement: Persist writing guide selections and Markdown overrides in the data root

Writer SHALL 在当前数据根的 `state/writing-guides/` 存储总开关、逐篇开关和已保存的 Markdown 覆盖。源码版、安装版和 E2E 使用各自已有数据根。偏好和覆盖在同一根内跨作品、模型和重启共享，不跨根自动导入，不写入程序目录、普通稿件、作品导出、会话或凭据文件。没有配置时总开关和各篇默认开启，明确的关闭值 SHALL 保留。

默认资源 SHALL 从当前安装版本读取，只有保存过的内容才需要覆盖文件。空白覆盖是有效的主动清空。恢复默认清除对应覆盖，保留开关。保存 SHALL 按文件原子替换，保存失败保留先前已确认版本。读取错误 MUST NOT 当作新安装、重置或主动恢复默认，设置页须提示错误。生成路径无法确定开关时跳过可选指南，单篇读取失败只跳过该篇，均不阻塞原有任务。

现行目录 SHALL 仅识别原五篇正文指南和独立的 `outline-template`。从初版升级时沿用总开关、原五篇选择和覆盖，第六篇没有独立设置时默认勾选。旧 `novel`、`subject`、`clue`、`outline`、`catalog` 的设置不再参与选择、计数或派发。旧自定义文件 MUST NOT 被读取为当前指南、迁作新模板、随升级或恢复默认而删除。

#### Scenario: Separate the new template from legacy outline overrides

- **WHEN** 原数据根中总开关和旧 `outline` 均已关闭，存在自定义 `overrides/outline.md`、停用的正文指南和保存为空的正文指南
- **THEN** 升级后只列六篇，原总开关仍关闭，原正文选择与空覆盖不变。第六篇勾选但不随请求派发，显示随包模板。开启总开关并保存该篇只创建 `overrides/outline-template.md`，恢复一篇或全部均不改变旧文件字节

#### Scenario: Upgrade while retaining custom and empty overrides

- **WHEN** 作者修改甲篇、保存空白乙篇、未改丙篇，并在总开关关闭时升级后打开设置
- **THEN** 甲篇和乙篇仍是已保存的自定义版本，丙篇跟随新版内置文本，开关仍关闭。恢复甲篇后甲篇使用新版内置内容，乙篇仍为空白

#### Scenario: Isolate roots and protect a failed save

- **WHEN** 作者在根甲写入指南，随后同篇保存失败，并在根乙启动应用
- **THEN** 根甲保留先前已保存版本且编辑页保留未保存内容，根乙没有甲的设置和覆盖，应用资源及书库均未改变

#### Scenario: Avoid resurrecting a disabled or unreadable guide

- **WHEN** 设置文件无法读取，或者设置可用但某自定义指南不可读
- **THEN** 前者本次不附加任何指南，后者不回填该篇默认正文，其他篇仍可按选择使用。原文件保留并能在设置页看到错误
