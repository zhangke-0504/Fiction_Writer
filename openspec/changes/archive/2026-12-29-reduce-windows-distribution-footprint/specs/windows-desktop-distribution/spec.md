## ADDED Requirements

### Requirement: Ship only the complete Windows x64 ONNX native runtime

Windows x64 构建 SHALL 在发行文件收集时只选择目标进程所需的 ONNX 原生文件，不修改开发依赖树。预检目录、最终 Setup 负载与安装后的程序目录 SHALL 保留锁定版本完整的 Windows x64 原生组、JS 加载链、检测图、分词资源和许可。ASAR 内外 MUST NOT 包含其他平台或架构的 ONNX 原生文件，也不得靠运行时下载缺失库补齐。

#### Scenario: Inspect the target files in the archive and on disk

- **WHEN** 维护者检查使用 `onnxruntime-node` 1.31.1 构建的 Windows x64 候选
- **THEN** ASAR 清单中 `node_modules/onnxruntime-node/bin/` 下恰有 `napi-v6/win32/x64/` 的 `onnxruntime_binding.node`、`onnxruntime.dll`、`DirectML.dll` 和 `dxcompiler.dll` 四个文件，均标记为解包；磁盘上的对应文件集合完全一致且每个都是 x64 PE 文件
- **AND** 包入口、JS 绑定加载器和 `onnxruntime-common` 可用；Electron 根目录的同名 DLL 不能替代 ONNX 目录中的 DLL，按需准备的模型权重不随包交付

#### Scenario: Reject broken target files and loading paths

- **WHEN** 某个目标文件缺失、被替换成错误架构、未标为解包、只有清单或只有磁盘副本，或 JS 加载入口缺失
- **THEN** 发行检查失败并区分缺失、架构、位置或加载链问题，不能因包名存在或文件总数正确而通过

#### Scenario: Reject hidden or unexpected native files

- **WHEN** 非目标文件仅存在于 ASAR 内、在包外或嵌套依赖中残留，或出现未核实的原生文件、绑定层级或布局
- **THEN** 发行检查指出异常并失败，不将未知布局解释为没有非目标文件

### Requirement: Verify installed capabilities after native filtering

正式发版前 SHALL 在未安装 Node.js 的隔离 Windows x64 普通账户上执行实际安装、升级、卸载和重装，核对安装版功能与数据保留，不依赖开发版测试入口。运行已核验的解包程序可以作为阶段功能验收，但 MUST NOT 替代上述安装验收。体积优化 MUST NOT 缩小 Agent 的合法执行路径、施加新的工具前置条件、改变检测模式或降低离线可用性。没有实际执行条件的项目 SHALL 记录为未验证，不得用静态检查、应用启动或夹具成功替代。

#### Scenario: Score saved chapters offline from the installed application

- **WHEN** 在隔离数据根中有合法且已核实的同版权重，安装版在断开外网时切换到本地模式，通过回环模型调用检测工具处理合成短章和需分段的长章，退出重开后再次检测
- **THEN** 生产 Worker 加载随包原生库并完成真实推理；两次均使用本地模式，完整覆盖正文、逐章结果与同条件基线一致，不修改稿件、不请求权重或改用 API

#### Scenario: Keep the detector modes independent

- **WHEN** 使用受控协议夹具分别重放 API 检测成功和网络失败，或本地检测无法完成
- **THEN** 当前查询沿用开始时的生效模式，按原合同返回结果或失败，不以另一模式替代；协议夹具结果与真实服务验证分列

#### Scenario: Exercise independent writing paths in the installed build

- **WHEN** 在相同合成书库、模型和工具条件下，以本地协议夹具在基线与候选安装版分别回放直接修改和主动补查、重读后修改，另执行 Skill 加载、委派和网页取材
- **THEN** 各路径相对自身基线保留首轮工具、按需发现、流式调用、实际工具执行、回执与落盘结果；不因裁剪缺依赖、强制短路径补步骤、截断长路径或静默降级
- **AND** 在未安装 Node.js 的离线环境中仍可新建、编辑、保存、重开中文小说，使用本地字体、四个 Skill、六份指南及 TXT / ZIP 导入导出

#### Scenario: Replace an older multi-platform payload without removing author data

- **WHEN** 普通用户在含空格与中文的自选根已有包含非目标库的旧版，关闭应用后以相同安装身份升级到更高版本候选，再卸载并重装到原根
- **THEN** 升级沿用原根，实际 `app/` 中的原生文件符合目标集合，无旧库残留；卸载重装后原有书库、会话、配置、已准备的模型权重、同级其他文件和 Electron 偏好保留，原本有效的本地检测可离线复用
