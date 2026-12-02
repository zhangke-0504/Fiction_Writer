## MODIFIED Requirements

### Requirement: General multi-step agent loop with local tools

后台 SHALL 支持不依赖小说结构的多步 Agent 循环，包含文件列表、文本搜索、文件读取、创建或覆盖、局部编辑、删除和命令执行。工具 SHALL 能在所选普通目录执行实际的文件和代码任务，而非只生成建议，不要求逐次审批或使用工具沙箱。命令须有工作目录、退出结果、超时、输出边界和取消；工具和模型错误 SHALL 产生可见结果而非无期限挂起。

主 Agent 和委派子任务的共享循环 MUST NOT 仅因单条完整模型回复包含的工具调用数量而拒绝、截断、拆分或请求重取。调用 SHALL 按现有顺序和工具规则处理，结果与原调用配对，并继续服从既有取消、上下文预算、运行窗口及恢复规则。同一回复内出现重复调用 ID 时，Harness SHALL 在执行前拒绝该回复的整批调用，明确报告 ID 重复，不改写 ID、不执行部分调用，也不为此重取回复。

#### Scenario: Edit and test code in an ordinary folder

- **WHEN** 用户选择没有任何小说元数据的本地示例代码目录并指示 Harness 修改一个文件并运行测试
- **THEN** 模型可经过搜索、读取、编辑和命令执行等多步工具往返，实际文件和测试结果反映这次任务

#### Scenario: A tool errors or a command hangs

- **WHEN** 命令超时或工具输入无效
- **THEN** 运行器生成可诊断的结果供模型或用户处理，不挂住界面和另一个工作区；达到运行边界时明确结束该轮

#### Scenario: A valid reply contains more than the former tool count limit

- **WHEN** 主 Agent 或委派子任务收到一条完整回复，共含 30 个合法且 ID 各异的调用，未触发取消或其他已有边界
- **THEN** 全部调用按回复顺序各执行一次；在正常后续工具往返中按原 ID 配对结果并应用既有上下文预算，不因数量额外派发模型请求或增加提示

#### Scenario: A reply reuses a call ID within the batch

- **WHEN** 一条回复内有两个调用使用同一 ID，即使数量低于原上限且其中含写操作
- **THEN** 整批零执行、零提交，反馈明确指出 ID 重复而不是数量超限；不重取，并保留此前已提交的成果

#### Scenario: The author stops while a large batch is executing

- **WHEN** 作者在较大的有效批次执行期间停止 Run，仍有尚未启动的调用
- **THEN** 未启动的调用不再执行，也不再派发后续模型请求；已提交成果按现有取消语义保留
