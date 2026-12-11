## MODIFIED Requirements

### Requirement: Restore the last session model for each novel

Writer SHALL 在本机按小说 ID 保存该书最后确认的接入和模型行 ID，供自动续写使用。作者在已保存的 Session 中明确选择模型，或从 Composer 成功启动使用该模型的 Run 且该模型没有被较新的选择取代时，SHALL 确认该目标。单纯打开 Session、显示回退模型、在未发送的新会话草稿中选择、或仅调整思考等级 MUST NOT 确认新的续写模型。关闭侧栏、返回书库、进入设置及退出应用 SHALL 保留已确认的作品模型；不按 Session 保存续写模型，不因删除某条 Session 清除作品记录。旧配置 ID 对应迁移出的原模型行。

每次进入小说编辑页，Writer SHALL 恢复该书最后记录的实际模型作为本次访问的续写目标；模型行仍存在且所属配置当前启用时才可请求。缺少记录时 SHALL 等待作者确认本书的模型，再初始化本次访问。若进入时记住的目标暂不可用，Writer SHALL 暂停，直到原目标恢复可用，或作者在本书确认新的模型。续写 MUST NOT 使用其他小说的选择、当前接入首项或同名模型自动回退。本次访问已初始化的续写目标在访问内保持不变；作者此后确认模型更新的是下次访问的记忆。当前目标失效时 SHALL 暂停发请求；原目标恢复可用时 SHALL 恢复使用它。

#### Scenario: Remember a confirmed book model without switching with history

- **WHEN** 作者以模型 A 进入小说编辑页，在已有 Session 中明确选中模型 B，之后切换同书会话或关闭侧栏并离开
- **THEN** 当前访问的续写仍使用可用的 A；下次进入该小说时续写使用 B，即使侧栏保持关闭。打开同书已有 Session 不恢复会话旧模型，也不改写此记录

#### Scenario: Retain each novel's model after quitting

- **WHEN** 作者在两部小说中分别确认不同模型，在其中一部打开历史或仅在新会话草稿中选择其他模型后退出应用，再启动并打开两部小说
- **THEN** 两部小说分别恢复各自最后确认的有效续写模型，未发送草稿只更新当前作品的 Composer 选择

#### Scenario: Initialize completion from the first confirmed model

- **WHEN** 作者进入一部无续写记录的小说，侧栏只显示首项回退，然后作者在已保存的会话中明确改选模型或成功使用当前模型启动 Run
- **THEN** 首项回退不触发续写；确认后的模型初始化本次访问。该目标在本次访问中失效时暂停续写，不自动切到其他模型

#### Scenario: Pause completion when the remembered connection is inactive

- **WHEN** 已初始化的续写模型属于接入 A，作者启用有同名模型的接入 B，打开只显示 B 回退项的既有会话，再启用 A
- **THEN** A 停用时不发续写请求、也不覆盖原记录；A 重新启用且原行还在时恢复原目标
