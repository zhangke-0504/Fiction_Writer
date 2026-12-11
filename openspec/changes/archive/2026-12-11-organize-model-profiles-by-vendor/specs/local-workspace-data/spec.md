## MODIFIED Requirements

### Requirement: Store model profiles under the current data root

接入配置集合（含厂商归属；旧备注与网站可作为兼容数据保留，不在表单呈现）、当前启用状态、模型列表、已保存的模型行能力和思考档及其接入层加密 API Key SHALL 存放在当前数据根的 `state/profiles.json`。未保存的目录结果和草稿不写入该文件。普通源码版的路径为 `<项目根>/data/state/profiles.json`，Windows 安装版为 `<所选根>/data/state/profiles.json`，E2E 为 `<FW_TEST_ROOT>/state/profiles.json`。常规启动及配置读写 MUST NOT 从旧 Electron `userData/profiles.json` 读取或写回，也不得自动读取其他安装根的配置。没有本根配置时显示空配置列表，仍可离线写作；读取失败或保存失败不另建替代文件。凭据继续使用现有加密机制，MUST NOT 以明文持久化。`profiles.json` 及其临时文件属于私有数据，继续受现有内部文件访问边界保护，不进入 Git 或打包产物。

#### Scenario: Save and reopen in a selected data root

- **WHEN** 用户从另一工作目录启动源码版或非默认路径安装版，新建包含 API Key 的模型配置，然后重启
- **THEN** 配置只在该数据根的 `state/profiles.json` 保存和加载，API Key 保持加密；Electron 用户数据目录和其他数据根里的模型配置文件不被写入

#### Scenario: Do not implicitly share profiles

- **WHEN** 当前数据根没有配置，而旧 `userData/profiles.json` 或另一个安装根已有配置
- **THEN** 当前实例正常打开编辑器并显示空配置列表，不自动读入、复制或覆盖旧配置；E2E 使用自己的临时根，不接触实际用户配置

### Requirement: Upgrade existing single-model records without guessing an active connection

Writer SHALL 兼容旧版单模型记录数组和已经升级的模型目录。旧数组逐配置映射为原 ID 的接入和稳定标识的模型行；已持久化目录 MUST NOT 重发模型行 ID。迁移保留原接入身份、实际请求模型、地址、协议、适用额度及能力，保留仍有效的非关闭档位；旧关闭档按 Harness 的有效默认值处理。加密凭据原样保留在接入，不复制到模型行。旧偏好仍按原配置 ID 定位迁移行。迁移不得合并接入、改写 Session 历史或请求供应商。

旧版单模型数组恰有一条配置时 SHALL 自动启用；多条、空数组或没有配置文件时 SHALL 不启用任何接入，不弹窗要求选择。版本化配置集合携带明确的启用状态；其中的空指针 MUST NOT 被旧数组的单条规则覆盖。普通读取不要求改写旧文件；后续保存新版集合时 SHALL 原子迁移并保留有效启用状态和其余接入。

厂商归属 SHALL 独立于原接入身份持久化。升级优先保留已存的有效厂商归属，其次使用明确的旧接入身份、兼容身份或能唯一识别厂商的实际路由；不得单以旧客户端标签、请求模型名或配置名称归类。不能安全归类时 SHALL 在「自定义厂商」访问。升级 SHALL 保留双 ID、原地址、协议、启用指针、模型顺序、已有额度、有效思考设置及凭据字节，不按上游品牌或同名模型合并记录。旧客户端分类仅作兼容读取，不再作为新的用户设置。旧备注和网站不得因表单不提交这些字段而被清空。正常读取不因推断厂商归属重写文件。

#### Scenario: Upgrade one legacy connection and restore its model

- **WHEN** 当前根的旧配置只含一条记录，某书的会话偏好引用该记录
- **THEN** 该配置自动使用中，原模型是唯一模型行，会话恢复该模型；原加密数据不改变且不触发能力查询

#### Scenario: Upgrade multiple connections without choosing a provider

- **WHEN** 当前根的旧配置有两条或更多记录，即使其中任意一条是某本书上次使用的配置
- **THEN** 所有配置及模型都可编辑但没有自动启用项，不弹窗；启用其中一条之后对应的旧选择可以恢复，重启后仍只有它使用中

#### Scenario: Keep a new-format catalog explicitly inactive

- **WHEN** 新版集合只有一条接入而没有启用指针，或用户删除了当前启用接入只剩另一条配置，然后重启
- **THEN** 不触发旧版单条自动启用，直到作者在设置中启用一条接入

#### Scenario: Persist derived vendors without altering a versioned catalog's request configuration

- **WHEN** 读入已保存多模型、已有启用指针和书级选择的旧版本目录，随后作者执行常规保存
- **THEN** 载入不重写文件、不请求供应商；保存时原子保存厂商归属。双 ID、启用配置、原地址、模型顺序、协议、能力、有效思考设置、未编辑的兼容数据与加密 Key 均保留，原会话仍能恢复同一行
