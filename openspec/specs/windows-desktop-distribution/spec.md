# Windows Desktop Distribution Specification

## Purpose

规范 Fiction Writer 的 Windows x64 安装、升级、卸载及发版校验，明确自选安装根下的程序与数据边界、安装向导和发行内容。

## Requirements

### Requirement: Install Fiction Writer for the current Windows user

Windows x64 发布 SHALL 提供自带 Electron 运行时的 `Fiction-Writer-Setup-<version>-x64.exe`，首个正式版本 SHALL 为 `1.0.0`。安装向导 SHALL 仅针对当前用户、不要求管理员权限或预装 Node.js，并允许用户浏览或输入可写的安装根。实际程序路径 SHALL 为 `<所选根>/app/`，实际数据路径 SHALL 为 `<所选根>/data/`；不得在用户确认的根后额外拼接产品目录。安装器 SHALL 创建桌面及开始菜单快捷方式和 Windows 卸载入口，不启动额外 Web 服务，也不在安装完成后自动启动应用。相同发布系列 SHALL 使用稳定的安装身份，支持手动覆盖升级。

#### Scenario: Install to a non-default root on a clean Windows account

- **WHEN** 未安装 Node.js 的 Windows x64 普通用户在安装向导选择含空格或中文的非默认可写根并完成安装
- **THEN** 不提权，程序安装到用户所选根的 `app/`，桌面快捷方式可以启动它，系统提供卸载入口；没有模型配置也可离线创建、保存并在重启后读取该根下的作品

#### Scenario: Refuse an unsafe installation target

- **WHEN** 用户选择的目录不可写，或者其 `app/` 已被非本应用文件占用，或者路径重定向使程序目录与数据清理边界无法确认
- **THEN** 安装器报告原因，不安装到该目录，也不替换非本应用文件或写入 `data/`

#### Scenario: Use the installation window for optional migration

- **WHEN** 新用户账户完成安装且没有手动启动应用或执行迁移
- **THEN** 安装器不启动应用，也不初始化 `<所选根>/data/`；如果该目录已经存在则保持原样

### Requirement: Use a plain installation page and the provided icon

桌面快捷方式 SHALL 使用仓库现有的 `electron/assets/fiction-writer.ico`，从已安装程序获取图标。主安装页 SHALL 使用原生无图片背景；路径区域 SHALL 只提供安装根目录输入与浏览操作，不显示单独的程序或创作数据派生路径行。保留原生安装与取消导航。

#### Scenario: Inspect the real wizard and installed shortcut

- **WHEN** 维护者打开实际安装向导、用键盘或鼠标选择路径并完成安装
- **THEN** 主安装页没有背景图或派生路径预览，可以使用单一根目录输入框和浏览按钮；桌面快捷方式显示现有 Fiction Writer ICO，不依赖构建机或临时文件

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

### Requirement: Preserve user data across program replacement

覆盖升级 SHALL 复用同一安装身份已记录的安装根，不提供覆盖升级时换根。安装、升级与卸载 MUST NOT 将用户选定的根本身或同级 `data/` 当作可清理的程序目录。程序文件清理 SHALL 仅作用于核验属于既有安装的 `<所选根>/app/`，并按正常流程移除对应快捷方式与安装注册。`<所选根>/data/`（包括 `state/profiles.json`）、根下其他用户文件及既有 Electron 用户数据 MUST 保留。相同 Windows 账户重装时选择原根 SHALL 继续使用原有数据；选择其他根不自动搬运旧数据。

#### Scenario: Upgrade and reinstall on the same account

- **WHEN** 同一普通用户在非默认根已有作品、会话、日志、模型配置和界面偏好，关闭应用后运行同一安装身份的更高版本安装包，再卸载并重装到同一根
- **THEN** 覆盖安装沿用原根且启动新版本；卸载只清理程序、快捷方式与安装注册，保留 `<所选根>/data/`、根中的其他文件及 Electron 用户数据，重装后仍可读取原书稿、会话和同根的模型配置及加密凭据，并沿用原 Electron 界面偏好；日志继续在同一目录追加

### Requirement: Make release artifacts verifiable

发版流程 SHALL 能在无签名凭据的情况下生成明确标识为未签名的内部验收包。对外提供下载时 SHALL 记录最终 Setup EXE 的版本、架构、SHA-256 和签名状态；进行签名时须验证程序 EXE 与 Setup EXE 的签名，并在签名完成后对最终安装包计算散列。签名私钥或服务凭据 MUST NOT 进入仓库或发行产物。

#### Scenario: Build without signing credentials

- **WHEN** 维护者未配置签名材料，执行本地 Windows 打包
- **THEN** 可取得内部验收包，流程不上传、不把它标记为签名通过，也不暴露本机凭据

#### Scenario: Verify exact distributed installer bytes

- **WHEN** 最终的 Setup EXE 准备对外提供下载
- **THEN** 用户可按发布的 SHA-256 校验该文件，并能区分其是否已签名；已签名产物的签名已在最终文件上核验
