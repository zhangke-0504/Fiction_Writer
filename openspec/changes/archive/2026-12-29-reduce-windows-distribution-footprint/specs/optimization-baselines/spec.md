## ADDED Requirements

### Requirement: Bind B6 to the actual Windows release inputs and payload

B6 SHALL 分别核实两侧的指定提交、发行构建输入、依赖与版本、架构、压缩条件、签名状态和最终 Setup 的 SHA-256，并将每侧绑定到其实际内嵌归档、匹配程序文件及对应版本的发行检查。B6 静态核对 MUST NOT 启动安装程序、修改待验程序或把缺失证据当作一致。

#### Scenario: Reject a dirty packaging input or mixed build

- **WHEN** 提交和版本号匹配，但副本的打包配置、安装脚本、发行检查、前端或资源存在未纳入该提交的构建输入变化，或传入其他构建的归档或程序文件
- **THEN** 核对报告不匹配，不将该样本用于收益或等价性结论；文件数量相同不能消除差异

#### Scenario: Verify the archive even when the intermediate file is gone

- **WHEN** 已指定最终 Setup 和匹配的程序负载目录，打包中间归档未保留
- **THEN** 维护者能从该 Setup 取得实际内嵌归档，验证唯一的负载字节及其成员相对路径、数量、内容摘要与目录一致；不接受从目录重新压缩的替代品作为来源证明
- **AND** 无法确认唯一负载、边界异常、成员缺失、多余或字节不同均不能生成验证通过的记录

#### Scenario: Evaluate the old and new releases under their own checks

- **WHEN** 基线按原发行合同包含非目标原生库，候选按新合同只交付目标库
- **THEN** 每侧分别通过所选版本自己的发行检查，保留旧版实测清单作为参照；不为候选沿用旧版的宽松检查，不修改基线来掩盖差异

### Requirement: Attribute Windows footprint differences to actual file changes

B6 SHALL 分开报告最终 Setup、内嵌归档、解包负载和实测安装后程序大小，并对照归档内外的逻辑文件标识、存放状态及内容摘要。仅在对照条件可比时归因于文件选择；估算、不同条件的观察和未验证项 MUST NOT 计入已实现收益。

#### Scenario: Distinguish removal from relocation and replacement

- **WHEN** 同版候选移除非目标原生文件，同时 ASAR 清单或容器摘要发生变化
- **THEN** 差分分别列出新增、移除、移位、内容变化和容器开销；解包文件与对应 ASAR 引用只计一次。只有完整检查两层后才能报告非目标集合为空
- **AND** 文件从解包目录移入 ASAR 不算移除，同名目标文件内容被替换、业务资源丢失或额外依赖变化均需单列，不能仅凭 Setup 变小判定等价

#### Scenario: Separate physical size and installation evidence

- **WHEN** 核对两份 Windows 发行包，并在其中一侧只取得解包目录而没有实际安装
- **THEN** 分别报告实测字节数、可比条件和差异；版本、架构、压缩或签名条件不同的结果单列，固实归档不推算逐文件压缩贡献
- **AND** 仅有静态清单不能证明原生推理、首次打开或首次 AI 使用。若另外运行过已核验的生产负载，单列该环境实测；真实安装后大小、安装后功能、升级和卸载仍为未验证。实际安装时另核对归属标记与卸载程序，程序大小不含同级用户数据
