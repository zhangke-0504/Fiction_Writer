# Local Workspace Data Specification

## Purpose

规范 Fiction Writer 的本地书库、会话、诊断日志和模型配置的存储路径及项目数据的 Git 忽略规则，并明确书库、会话和模型配置在 Windows 上的显式迁移边界。

## Requirements

### Requirement: Library and session storage under the application root

桌面应用 SHALL 从一个与启动工作目录无关的可写数据根派生 `library/`、`state/sessions/` 和 `state/logs/`，用于作品、会话与诊断日志。普通源码启动 SHALL 使用项目根目录的 `data/`，Windows 安装版 SHALL 从实际程序位置 `<所选根>/app/Fiction Writer.exe` 确定用户在安装向导选择的根，并使用同级的 `<所选根>/data`，不在 `app/` 内或固定的系统盘目录另建数据根。E2E SHALL 使用测试临时根目录。应用无法解析数据根或无法写入作品、会话目录时 SHALL 明确报告路径（可取得时）和失败原因，不在其他地方创建替代数据。诊断日志 SHALL 按诊断日志规格处理写入失败。界面偏好 SHALL 继续使用原有 Electron 用户数据路径，安装名变化不得造成偏好重置。模型配置与加密的 API Key 按当前数据根存储。

#### Scenario: Launch from another working directory

- **WHEN** 普通源码启动或 Windows 安装版从另一目录启动
- **THEN** 书库、会话与诊断日志分别使用项目 `data/` 或 `<所选根>/data/`，不随启动工作目录变化；「打开本地目录」打开实际作品目录，安装版不在 `<所选根>/app/` 内创建书库

#### Scenario: Data location is not writable

- **WHEN** 安装程序布局不能解析，或应用无法在解析出的作品或会话目标目录中创建或写入数据
- **THEN** 应用报告原因及可取得的失败路径，其他位置不会出现替代书库或会话

#### Scenario: Isolate a desktop test

- **WHEN** E2E 使用显式临时根目录启动并重启后台
- **THEN** 书库、会话和诊断日志在同一个测试根下继续使用各自的路径，真实 data 目录和旧数据源均不被读写

#### Scenario: Keep the established user settings location

- **WHEN** 同一 Windows 用户已有源码版的界面偏好，关闭源码版后首次启动使用发布品牌名称的安装版
- **THEN** 安装版继续使用原有 Electron 用户数据目录中的界面偏好，不重置设置；模型配置只从当前数据根读取

### Requirement: Exclude local data and migration staging from Git

项目根的 Git 忽略规则 SHALL 覆盖 `data/` 和 `.data-migration/` 的全部内容，包括 `data/state/logs/` 的所有文件类型。项目 SHALL 无这些目录下的跟踪文件。

#### Scenario: Check ignored manuscript, history and diagnostic samples

- **WHEN** 用根目录下的作品、作品记忆、会话、前后端诊断日文件、非 JSONL 的日志路径及暂存文件路径检查 Git 规则
- **THEN** 所有示例路径均被忽略，两个目录下都没有已跟踪项

### Requirement: Migrate the existing Windows library and sessions together

应用 SHALL 提供显式的一次性本机迁移入口，从 Windows「文档」的 `Fiction_Writer/library` 和实际 Electron 用户数据目录的 `sessions/` 复制数据。迁移 SHALL 保留书库结构、作品 ID、作品记忆、Session ID 和 JSONL 内容，校验文件清单和内容后将两类数据一起写入 `data/`。旧数据 SHALL 保留以便回退。正常启动的书库和会话 SHALL 只读取当前 `data/`。

#### Scenario: Migrate books, memory and session history

- **WHEN** 应用已关闭，目标不存在，旧路径包含书库、作品记忆和会话，维护者运行迁移
- **THEN** `data/` 中对应的相对路径及文件内容与旧源一致，原目录可供回退，下一次正常启动读取新目录

#### Scenario: One legacy location is absent

- **WHEN** 只有一个旧数据目录存在且可读，目标不存在
- **THEN** 迁移该目录并创建另一个空数据目录，报告缺少的旧来源。两个旧来源都不存在时报告没有可迁移数据

#### Scenario: Encounter existing data or a copy error

- **WHEN** 目标目录已存在、桌面实例仍在运行，或复制及校验未成功
- **THEN** 迁移报告冲突或失败，源数据和已有目标数据保留，未完成的数据不会出现在最终 `data/` 目录

#### Scenario: Retry after a migration attempt

- **WHEN** 未发布的暂存目录存在，或已成功迁移后再次运行命令
- **THEN** 未发布的暂存内容不会作为正常运行数据读取。目标尚未发布时可重试，目标已存在时完整保留其中的迁移数据和后续写入

### Requirement: Explicitly import a previously initialized workspace

安装版 SHALL 提供独立于普通启动的一次性迁入模式，显式指定一个既有 `data/` 绝对路径。应用关闭且 `<所选根>/data` 不存在时，才可迁入该目标；迁入 SHALL 保留 `library/`、`state/sessions/`，以及存在的 `state/edit-review/` 和 `state/pending-book-deletions/` 的目录结构和文件内容。两类主要来源中至少有一个存在；缺少的一类应报告并补空目录。旧日志、模型配置、密钥和其他 Electron 用户数据 MUST NOT 由此入口复制。作品 ID、作品记忆、历史会话及其关联文件不改写，已有受管小说会话继续以当前书库为操作目标。

迁入 SHALL 在目标卷的独立暂存内核对文件清单和内容后一次发布，拒绝现存目标、重合或相互嵌套的源和目标、链接、不可读或非法来源。迁移、失败和重试 MUST NOT 覆盖已有目标、修改或清理源、或把未完成的暂存作为正常数据加载。普通启动不自动迁入；不指定现代来源的历史迁移入口及其行为保持不变。

#### Scenario: Import existing source-build data before first launch

- **WHEN** 用户关闭源码版和安装版、显式指定已有书库和会话的 `data/` 并在目标不存在时迁入
- **THEN** 所选书库和会话数据、内含记忆、回收区及附属的写作恢复状态按原结构和内容写入 `<所选根>/data`；原目录保留，旧日志和用户配置未被复制，下一次正常启动能使用新书库及关联会话

#### Scenario: Import one available source tree

- **WHEN** 有效源只有 `library/` 或只有 `state/sessions/`，目标数据根不存在
- **THEN** 旧根未被修改，应用报告缺失的数据类，同时为目标补齐对应的空目录；两类均不存在时不发布数据根并报告失败

#### Scenario: Preserve data on conflict or interrupted copy

- **WHEN** 用户试图导入到已存在的目标（含空目录）、应用实例仍运行，或复制中发现链接、非法路径、读取失败或清单不一致
- **THEN** 应用报告冲突或失败，原数据和已有目标不变，未完成的暂存不被使用；目标尚未初始化时可以修正后重试

### Requirement: Store model profiles under the current data root

接入配置集合（含厂商归属；旧备注与网站可作为兼容数据保留，不在表单呈现）、当前启用状态、模型列表、已保存的模型行能力和思考档及其接入层加密 API Key SHALL 存放在当前数据根的 `state/profiles.json`。未保存的目录结果和草稿不写入该文件。普通源码版的路径为 `<项目根>/data/state/profiles.json`，Windows 安装版为 `<所选根>/data/state/profiles.json`，E2E 为 `<FW_TEST_ROOT>/state/profiles.json`。常规启动及配置读写 MUST NOT 从旧 Electron `userData/profiles.json` 读取或写回，也不得自动读取其他安装根的配置。没有本根配置时显示空配置列表，仍可离线写作；读取失败或保存失败不另建替代文件。凭据继续使用现有加密机制，MUST NOT 以明文持久化。`profiles.json` 及其临时文件属于私有数据，继续受现有内部文件访问边界保护，不进入 Git 或打包产物。

#### Scenario: Save and reopen in a selected data root

- **WHEN** 用户从另一工作目录启动源码版或非默认路径安装版，新建包含 API Key 的模型配置，然后重启
- **THEN** 配置只在该数据根的 `state/profiles.json` 保存和加载，API Key 保持加密；Electron 用户数据目录和其他数据根里的模型配置文件不被写入

#### Scenario: Do not implicitly share profiles

- **WHEN** 当前数据根没有配置，而旧 `userData/profiles.json` 或另一个安装根已有配置
- **THEN** 当前实例正常打开编辑器并显示空配置列表，不自动读入、复制或覆盖旧配置；E2E 使用自己的临时根，不接触实际用户配置

### Requirement: Explicitly import existing model profiles

应用 SHALL 提供独立于书库迁移和普通启动的显式模型配置迁入入口。默认来源为当前 Windows 用户的既有 Electron `userData/profiles.json`，也支持显式指定另一个本机 `profiles.json`。目标始终为当前数据根的 `state/profiles.json`；已有书库或 `state/` 目录不妨碍迁入。应用 MUST 在正常 worker 启动前完成迁入，并只在目标文件不存在时提交。来源须为可读的普通有效配置文件，兼容旧版单模型数组及新版配置集合；成功迁入保留文件字节、配置 ID、加密凭据和原件，不合并或重写内容，不请求模型供应商。迁入失败 MUST NOT 修改源或覆盖任何已有目标；反馈不得记录配置内容、API 地址或 Key。书库迁入仍不复制模型配置、凭据和界面偏好。

#### Scenario: Import existing profiles into a checkout with manuscripts

- **WHEN** 用户关闭应用并显式迁入既有模型配置，项目 `data/` 已有书库或会话，但 `data/state/profiles.json` 不存在
- **THEN** 目标文件与原件内容一致，旧配置、既有书稿、会话和界面偏好保持不变；随后源码版只从新路径加载，首次读取旧文件时应用旧记录升级规则，而不是在迁入步骤改写字节

#### Scenario: Preserve a configured destination

- **WHEN** 目标 `profiles.json` 已存在，或文件不合法、不可读、源目标重合或无法排他写入目标
- **THEN** 迁入不覆盖目标、不删除或修改来源，并反馈可安全展示的结果；不把部分迁入作为成功配置读取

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
