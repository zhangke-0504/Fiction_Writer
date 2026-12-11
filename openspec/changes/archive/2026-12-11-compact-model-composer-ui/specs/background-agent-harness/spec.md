## MODIFIED Requirements

### Requirement: Discover models for the current profile draft on demand

新建和编辑接入时，作者 SHALL 可用当前表单的请求地址、协议和适用 Key 点击「选择模型」或刷新，且不必先填模型、保存或启用配置。目录 SHALL 支持搜索、多选并追加到草稿；已添加项 SHALL 去重，未返回的手填项不得因刷新被删除。每一行的请求模型 SHALL 可从同一目录单选替换，也可直接输入。目录选择器 SHALL 展示模型请求 ID 和选择／已添加状态；上下文窗口、最大输出、思考档位及其来源不在目录选择器的模型行中作为说明文案展示。目录元数据 SHALL 继续用于原有额度计算及来源区分，思考档位 SHALL 继续按已确认能力计算，不因目录提示新增映射。手填额度和已配置档位不被刷新覆盖。

发现 SHALL 由应用后端以有界的只读请求按生效协议访问当前接入的目录；仅允许适用的同源路径，使用协议正确的鉴权，MUST NOT 追随重定向或把已存 Key 用到不同源。更改草稿地址、协议或 Key，或关闭草稿后，之前的目录结果和迟到响应 MUST NOT 应用。发现 MUST NOT 保存或启用接入、读取稿件、进行生成或工具探针。公共目录的数据补充 SHALL 与接入查询分开，不发送 Key、私有地址、模型清单或作品。认证失败、超时、无目录和无网络时 SHALL 保留手填和现有草稿，且错误不得带出凭据或原始供应商响应。

#### Scenario: Add multiple models and replace one from the same results

- **WHEN** 作者在未保存的有效草稿内点击选择，在返回目录中确认添加两个模型，再从某行选择器换成第三个模型
- **THEN** 目录按模型 ID 和选择状态显示可选项，两个选择按序加入；替换保留位置但清除上一模型的专属设置并重算新模型能力。其他行不变，取消编辑不修改已存配置

#### Scenario: Keep directory capability data available to the form

- **WHEN** 目录结果包含上下文窗口、最大输出或思考档位来源信息，作者添加或替换一个模型
- **THEN** 选择器不在模型行中显示这些说明文案，但表单继续按原规则计算额度占位值、区分来源，并保留已确认的可用思考档位

#### Scenario: Ignore stale discovery and keep manual entry available

- **WHEN** 作者用已存 Key 发起发现，在返回前更换协议、凭据或改到另一来源，或者新目录查询失败
- **THEN** 旧响应不进入当前草稿；跨源查询未显式提供新 Key 时不派发；手填和已配置模型仍可编辑，现有接入和启用状态不变

#### Scenario: Keep discovery separate from ordinary use

- **WHEN** 作者打开配置页、编辑模型、切换启用接入、进入会话或按原有方式进行连接测试
- **THEN** 不自动拉取模型目录，测试仅针对指定模型，已知本地能力和模型手填可用；既有官方 DeepSeek 保存查询仍按原规则执行

### Requirement: Keep the composer usable without a configured model

没有启用接入、或启用接入没有模型时，输入框内的模型与思考等级合并控件 SHALL 显示为可识别的禁用状态并提供无障碍名称，不提供可展开的下拉。输入框 SHALL 继续可编辑；单纯打开会话时 MUST NOT 弹窗或显示要求作者设置的告警。

存在非空正文且其他提交条件正常时，点击发送或按未修饰 Enter SHALL 在输入框上方显示本地化告警。未启用时提示先在设置中启用模型配置，已启用但无模型行时提示先在当前配置中添加模型。提交 MUST NOT 创建 Session、附加消息、发起请求或清空草稿与附件。配置恢复可用后 SHALL 清除该告警并允许发送同一草稿。加载或读取错误不得被误报为未配置。

#### Scenario: Warn only after attempting to send without an active connection

- **WHEN** 作者在从未配置或有多条但均未启用的状态打开会话、输入文字，再按 Enter 或点击发送
- **THEN** 打开和输入时不告警；输入框内显示一个禁用的模型／思考合并控件；两种提交方式都在输入框上方提示启用配置，不创建会话、不触发请求且保留草稿与附件

#### Scenario: Distinguish an enabled connection with no models

- **WHEN** 作者启用空模型列表的配置，或删除当前接入下最后一个模型，并尝试发送非空消息
- **THEN** 接入仍显示「使用中」，输入框上方提示添加模型。加回有效模型后合并控件和发送恢复可用，同一草稿可继续提交

### Requirement: Remember the selected model configuration for each novel session

AI 侧栏 SHALL 按 `bookId` 在本机保存一份供该书所有已保存 Session 和新会话共用的模型与思考等级偏好，不按 Session 分别记忆。作者在输入框明确选择模型或档位时 SHALL 立即更新该书选择，无需发送。成功启动 Run 时 SHALL 记住这次使用的选择，除非作者已做出较新的选择。切换 Session 或删除某条 Session 不改变本书偏好；不同作品（包括同名作品）按 ID 隔离。

恢复时 SHALL 仅在当前启用配置中按配置 ID 和模型行 ID 匹配本书记住的模型，不按请求模型同名匹配。没有匹配项时 SHALL 显示当前启用配置的首模型及其默认档位；没有可用项时按输入区禁用规则处理。匹配模型时，只恢复仍有效的思考等级；已保存档位缺失或失效时使用该行默认档位。明确选择另一模型时 SHALL 从目标模型的默认档位开始。不因打开会话、切换启用配置、读取失败或显示回退值而改写本书偏好，也不把显示的回退值当作已确认的后台模型。旧记录优先承接本书最后确认的模型，其次承接旧的最近选择；不会在打开历史 Session 时恢复逐会话的旧值。

创建 Session 或等待启动回复期间的较新选择 SHALL 留给下一条消息。当前提交仍使用提交瞬间的接入、模型和档位。如果接入在 Run 接受前已失效，SHALL 报错并保留草稿与附件，不把请求转发给其他模型。已经接受的 Run 不受之后的配置、模型或档位切换影响。

#### Scenario: Share a selection across all sessions of one book

- **WHEN** 作者在同一小说的会话甲中选定模型和非默认档位，打开已有会话乙或新会话，随后返回书库并重新进入该作品，或重启应用
- **THEN** 同书每个会话都显示最新保存的同一模型和档位，下一次发送使用它们；打开其他小说（包括同名小说）不会继承该选择

#### Scenario: Preserve the next choice while submitting the first message

- **WHEN** 作者提交新会话首条消息后，在创建 Session 或启动回复期间为本书改选模型或档位
- **THEN** 本轮按提交时的模型与档位启动，较新选择仍用于同书所有会话的下一条消息；若启动被拒，草稿、附件及已取得的 Session ID 保留用于重试

#### Scenario: Resolve stale preferences after a model edit

- **WHEN** 已记住的档位不再属于模型行的有效档位，或该模型行被删除或替换
- **THEN** 档位失效时显示原有效模型行的默认档位；行失效时显示当前启用配置的首模型及默认档位，不派发过期档位，没有可用模型时禁用合并控件

#### Scenario: Switch the active connection while a run is active

- **WHEN** 作者在接入 A 的 Run 正在执行期间去设置启用接入 B，再回到该会话，本书记住的选择仍属于 A，且 B 有一条或多条模型（可与 A 同名）
- **THEN** Composer 显示 B 的首模型及其默认档位，已有 Run 仍按 A 的快照继续；下一次提交才使用当前 Composer 选择。如果只查看回退而未改选或发送，重新启用 A 可以恢复原选择

## ADDED Requirements

### Requirement: Use a compact in-field composer control surface

Harness Composer SHALL 将待发送附件、文本输入和底部操作放在同一个可识别的输入框区域内。附件按钮、模型／思考合并按钮和发送按钮（运行中为停止按钮）SHALL 位于该区域的底部工具栏；附件卡片 SHALL 位于文本区域上方但仍在该区域内。错误、诊断 ID、工作区不可用和缺少模型告警 SHALL 保持在该区域外的提示位置。

模型／思考合并按钮 SHALL 使用当前配置的真实模型 ID 作为可见模型文本，并显示当前思考等级摘要。按钮文本过长时可以视觉省略，但完整模型 ID SHALL 保留在无障碍名称或提示中。点击按钮 SHALL 打开一个可键盘操作的 Popover，其中分别提供当前启用配置模型行和目标模型有效思考选项的选择。切换模型不得沿用目标模型不支持的思考选项。

Composer SHALL 隐藏可见的「Enter 发送 · Shift+Enter 换行」提示，但 textarea 仍 SHALL 通过无障碍描述提供该键盘行为。Enter、Shift+Enter、IME 合成、附件移除、发送失败保留草稿以及成功发送后的清空行为 SHALL 保持现有语义。

#### Scenario: Show the compact model and thinking summary

- **WHEN** 当前启用配置存在可用模型并且 Composer 处于可发送状态
- **THEN** 输入框内部工具栏显示附件按钮、一个包含真实模型 ID 和思考等级摘要的合并按钮，以及右侧发送按钮；输入框下方不再显示独立模型下拉框、独立思考等级下拉框或可见键盘提示

#### Scenario: Change model and thinking level from one Popover

- **WHEN** 作者打开模型／思考合并按钮，在 Popover 中选择另一模型，再选择该模型支持的思考等级
- **THEN** Composer 更新合并按钮摘要和本地模型偏好，发送时使用新模型与新思考等级；目标模型不支持的旧思考等级不再显示或派发

#### Scenario: Keep controls reachable with attachments and a narrow window

- **WHEN** 作者附加多个文件并将窗口调整到最小支持尺寸
- **THEN** 附件卡片可在输入区域内移除，textarea 和发送／停止按钮仍可到达，消息区和工作区不因工具栏移动而产生页面级滚动

#### Scenario: Keep the no-model composer editable

- **WHEN** 没有启用配置或当前配置没有模型，作者打开会话并输入文本
- **THEN** textarea 可编辑，附件按钮仍可用，合并模型／思考控件禁用，发送尝试仍按缺少配置规则显示告警

#### Scenario: Preserve keyboard and IME submission behavior

- **WHEN** 作者在 Composer 中使用中文输入法合成文字、按 Shift+Enter 换行，或在非合成状态按 Enter
- **THEN** 合成期间和 Shift+Enter 不发送；非合成状态的单独 Enter 仍提交一次，且不因隐藏可见键盘提示改变原有行为
