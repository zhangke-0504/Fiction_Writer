## MODIFIED Requirements

### Requirement: Ship only approved runtime content

Windows 构建 SHALL 从锁定依赖和现有编译输出生成维护者预检目录 `release/win-unpacked/` 及 Setup EXE。程序内容 SHALL 依据运行时白名单收集：打包后的 renderer（包括本地字体）、编译后的 main、preload、worker 和 shared、已注册的三个内置写作 Skill 和独立 Humanizer、六份默认写作指南及适用说明、上游来源和许可、窗口 ICO、入口元数据、所需生产依赖、Electron 运行时及随包许可文件。安装器不收录页面背景图。发行产物 MUST NOT 包含仓库开发源码（白名单中的独立运行时资源及许可文件除外）、开发依赖、规格、测试、报告、脚本、工程配置、文档目录及原始品牌图、本机稿件、会话、日志、模型配置、指南偏好和自定义覆盖、凭据或签名材料。构建 MUST NOT 自动发布产物。

#### Scenario: Inspect packaged and installed resources

- **WHEN** 维护者检查预检目录与 Setup EXE 安装后的实际文件，包括应用归档内和包外资源
- **THEN** 页面和字体、后台入口、四个 Skill、五篇原始正文指南、第六篇 `outline-template.md` 原文、适用说明、来源声明、ICO 和随包许可均存在；仓库的 `openspec/`、`tests/`、`test-results/`、`docs/`、`scripts/`、`.codex/`、`.claude/`、`data/` 和 `design/` 未被复制到程序产物，本机数据和凭据也未被收录

#### Scenario: Exercise production renderer and Harness

- **WHEN** 安装版正常启动并使用一个可控的本地协议服务执行需要内置写作 Skill 的 Harness 请求
- **THEN** renderer 通过 preload 与实际生产 worker 交互，字体在离线条件下正常加载，worker 可检索并加载所需 Skill，离线设置页能读取和恢复全部六份默认指南；验证不依赖未打包模式下的测试工具

#### Scenario: Package the upstream template without the retired material files

- **WHEN** 检查应用归档和包外资源，并在没有开发参考目录和网络的环境中打开设置
- **THEN** `skills/write-chapter/references/` 中的六份默认文件与指定上游版本原文一致，来源声明覆盖六篇并附 MIT 许可。没有旧 `skills/writing-guides/` 短指南、用户覆盖或指南开关。第六篇可离线编辑、保存、重启后读取及恢复默认
