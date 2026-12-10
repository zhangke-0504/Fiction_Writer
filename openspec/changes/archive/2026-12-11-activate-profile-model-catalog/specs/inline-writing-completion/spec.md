## MODIFIED Requirements

### Requirement: Restore the last session model for each novel

Writer SHALL 按小说 ID 在本机记住作者离开编辑页前最后使用的 Session 所确认的接入及模型行 ID。作者打开具有有效记忆模型的已保存 Session、在其中明确改选模型，或首次发送确认其模型时，Writer SHALL 同步记录该目标。仅打开已有有效选择的 Session 即计入，不要求发送。因原模型失效、切换接入或缺少记忆而显示的默认项 MUST NOT 仅因显示就改写续写记录；作者明确选择该目标或成功启动使用它的 Run 后才可计入。关闭 Harness 侧栏、打开历史、打开未保存的草稿、返回书库、进设置及退出应用 SHALL 保留本书最近的有效记录。旧配置 ID 对应迁移出的原模型行。

每次进入小说编辑页，Writer SHALL 恢复该书最后记录的实际模型作为本次访问的续写目标；模型行仍存在且所属配置当前启用时才可请求。缺少记录时 SHALL 等待作者在本书使用具有已确认模型的 Session，再用其模型初始化本次访问。若进入时记住的目标暂不可用，Writer SHALL 暂停，直到原目标恢复可用，或作者通过在本书已保存会话明确选择模型或接受新的会话 Run 确认当前目标。续写 MUST NOT 使用其他小说的选择、当前接入首项或同名模型自动回退。本次访问已初始化的续写目标在访问内保持不变；作者此后使用其他 Session 或模型更新的是下次访问的记忆。当前目标失效时 SHALL 暂停发请求；原目标恢复可用时 SHALL 恢复使用它。

#### Scenario: Restore the last opened session model without sending

- **WHEN** 同一本小说的两个已有 Session 分别选择同一启用配置里的模型 A 和 B，作者最后打开选择 A 的 Session，未改选或发送，随后关闭侧栏并离开小说编辑页
- **THEN** 重新进入该小说后，自动续写使用 A，即使 Harness 侧栏保持关闭
- **AND** 该次访问打开选择 B 的 Session 时，当前续写仍使用 A，下次进入才恢复 B

#### Scenario: Retain each novel's model after quitting

- **WHEN** 作者在两部小说中分别使用选中不同模型的 Session，在其中一部打开历史或未保存草稿后退出应用，再启动并打开两部小说
- **THEN** 两部小说分别恢复各自最后确认的有效模型

#### Scenario: Initialize completion from the first confirmed session model

- **WHEN** 作者进入一部无续写记录的小说，其他小说已有模型记录，当前书会话中只显示首项回退，然后作者使用当前书一个有有效记忆的已保存 Session 或明确选择模型
- **THEN** 首项回退不触发续写；后一次操作可以初始化本次访问，使用该 Session 确认的模型
- **AND** 该目标在本次访问中失效时，续写暂停，不会自动改用其他已保存模型

#### Scenario: Pause completion when the remembered connection is inactive

- **WHEN** 已初始化的续写模型属于接入 A，作者启用有同名模型的接入 B，打开只显示回退项的既有会话，再启用 A
- **THEN** A 停用时不为该小说发送续写请求，不覆盖原记录；A 重新启用且原行还在时恢复原目标
