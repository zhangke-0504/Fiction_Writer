## Context

`npm run build` 已生成 `dist-electron/` 与 `dist/`，入口按既有相对路径加载 renderer、preload、utility process 的 worker、三个内置 `SKILL.md` 和窗口 ICO。保留相对资源地址和本地字体，不重做桌面运行时。当前向导已支持用户选安装根与 `app/`、`data/` 同级。模型配置仍通过 `ProfileStore` 读写旧 Electron `userData/profiles.json`，现有候选包不包含本次路径修订；先改源码并通过回归，再迁入本机已有配置，最后重新出包。

直接把稿件和 EXE 放在同一个目录会使 NSIS 清理程序时碰到稿件；把数据固定在另一个盘又不满足用户选择。让安装向导接收一个根目录，安装器只拥有其 `app/`，应用在同级 `data/` 工作，兼顾这两个要求。

## Goals / Non-Goals

**Goals:**

- 普通用户通过本地 Windows x64 安装向导选择可写根目录。
- 安装页使用原生素色，只有根目录输入与浏览控件；快捷方式继续用已提供的 ICO。
- 运行时白名单不泄露本机数据；在选定目录覆盖升级、卸载、重装时保留创作数据、同根模型配置和 Electron 界面偏好；提供彼此独立的创作数据和模型配置显式迁入。

**Non-Goals:**

- 不提供便携 EXE、MSIX、全机器安装、其他架构、自动更新、发布服务或自动外发。覆盖升级不支持换安装根；不自动搬迁已有数据。
- 不做多书库合并、在线同步或跨账户迁移凭据，不改变 Harness 的 Tool、审核、授权或工作流行为。

## Decisions

### 用 NSIS 当前用户向导选择根目录，安装器只管理 `app/`

继续使用锁定的 electron-builder、现有 Electron 入口和 Windows x64 NSIS。Node.js 24 和 `npm ci` 用于构建，版本统一来自 `package.json`（首发 `1.0.0`）；固定 `appId`、显示名 `Fiction Writer` 和既有 Electron 数据身份。切换到向导（`oneClick: false`），在定制 NSIS 页面／钩子中锁定当前用户安装，不提供全用户和提权选项。不是仅打开默认目录页开关：本产品要选择根目录，而真实安装和卸载目录必须是其 `app/` 子目录。

主安装页预填当前用户程序目录下的 Fiction Writer 根（标准 Windows 配置下 `%LOCALAPPDATA%\Programs\Fiction Writer`）。用户可浏览或输入完全限定的普通可写目录，例如 `D:\长篇 小说\FictionWriter`。页面不展示派生路径；确认后令 `$INSTDIR` 指向 `<根>\app`，不把根本身交给清理逻辑，不给用户填写的根偷偷追加产品名。安装完成不自动首启，安装器不初始化 `data/`，为旧书库预留显式迁入机会。

```text
D:\FictionWriter\                  用户在向导中选择的安装根
├─ app\                            安装器管理的唯一程序文件目录
│  ├─ Fiction Writer.exe          快捷方式目标
│  └─ resources\
└─ data\                           由应用管理，安装器不清理
   ├─ library\
   └─ state\
      ├─ sessions\
      ├─ logs\
      └─ profiles.json             模型配置和加密 API Key，不是发行资源
```

以当前用户注册的程序路径保存安装身份。覆盖升级复用已安装的 `<根>\app`，先在独立暂存目录展开新版本，再在写入／删除前校验路径和安装归属，替换已验证的程序文件；不执行旧卸载器。拒绝无法验证的路径、占用的非本应用 `app/`、不具备所需权限的目录，或通过符号链接／目录联接等重解析后不再能保证边界的布局。所有能够触发安装、升级、卸载的入口（含可用的命令行模式）都遵守这条边界；不能保证的非交互覆盖路径不支持。常规卸载移除 `app/`、快捷方式及安装注册，不删根、同级 `data/` 或其他用户文件，也不删 Electron `userData`。卸载后可以在向导重新选择原根；选不同的根不隐式搬迁数据。

放弃默认的一键安装，也不采用「程序与稿件混放，再逐个排除私密文件」的卸载脚本。把 `<根>\app` 作为真实安装目标，能让程序清理范围和用户可见的数据范围在目录结构上分开。

### 保持原生安装页，快捷方式继续用 ICO

主安装页用原生标题、说明和导航按钮，路径区域仅包含安装根目录输入框和「浏览」按钮；不显示程序或数据路径预览，也不加载背景图或衍生位图。路径随根目录的关系在 README 里说明。桌面快捷方式指向 `app/Fiction Writer.exe` 并使用程序嵌入的 `electron/assets/fiction-writer.ico`；同一 ICO 供软件窗口和安装器使用。仓库品牌插画保持原样，只供文档，不进 Setup 或应用资源。

### 打包使用白名单，保留运行时目录契约

| 输入                                                               | 打包位置和用途                                                                              |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| `dist/**`                                                          | 应用内保留 `dist/`，含页面、前端构建资源与本地 `.woff2`                                     |
| `dist-electron/**`                                                 | 编译后的主进程、preload、worker 和 shared；不收应用编译 sourcemap                           |
| `skills/{generate-novel,story-consistency,write-chapter}/SKILL.md` | 保留应用内三个运行时 Skill                                                                  |
| `electron/assets/fiction-writer.ico`                               | 应用内窗口资源，以及程序和安装器的图标输入                                                  |
| `package.json` 和所需生产依赖                                      | 打包器处理入口元数据和锁定的生产依赖，不收整个开发 `node_modules/`                          |
| 随包许可文件                                                       | 显式收集仓库现有的 Inter、Noto Sans SC 许可及发行所需的许可声明，不收整个 `src/` 或 `docs/` |
| Electron 运行时                                                    | 与程序 EXE 一起交付                                                                         |

保持 ASAR，不大范围 `asarUnpack`，仅在可复现的运行时路径问题上做最小调整。不要全局排除 `*.md`，三个 Skill 必须可读。不收 `openspec/`、`tests/`、`test-results/`、`playwright-report/`、`scripts/`、`docs/`、`.git/`、`.github/`、`.claude/`、`.codex/`、源码目录、根 `index.html` 及构建／测试配置。`data/`、`design/`、`.data-migration/`、本机状态、日志、配置、`.env*`、签名材料都不得进入产物，签名输入走受控外部提供。

- `npm run pack:win`：先构建，再用 `electron-builder --win --x64 --dir --publish never` 生成 `release/win-unpacked/` 供检查。需要启动预检时，在隔离环境将整套产物置于 `<临时根>/app/`，复现真实目录布局；不把预检目录当便携版发布。
- `npm run dist:win`：先构建，再用 `electron-builder --win nsis --x64 --publish never` 生成 `release/Fiction-Writer-Setup-1.0.0-x64.exe`；文件名从产品、版本和架构生成。忽略 `release/`，不把它作为后续打包的输入，也不自动上传。

### 应用通过程序位置找同级数据，模型配置也跟随数据根

主进程在准备目录、启动日志或 worker 之前一次解析路径。Windows 打包版从实际 EXE 路径确认 `<根>/app/` 布局，取程序目录的父目录作为安装根，派生 `<根>/data`；不从 `app.asar`、cwd、版本、快捷方式位置或固定 `%LOCALAPPDATA%` 数据路径推导。非默认盘、空格及中文路径必须可用。布局无法解析，或书库／会话不可写，应报告失败原因和可取得的目标路径，不在别处新建替代书库。普通源码仍用 `<项目根>/data`；源码 E2E 仍用显式 `FW_TEST_ROOT`，不为生产包打开测试模式。

`ProfileStore` 从 `stateRoot` 读写 `profiles.json`，沿用现有文件格式、配置 ID、`safeStorage` 和加密字段。源码版使用项目 `data/state/profiles.json`，安装版使用 `<所选根>/data/state/profiles.json`，E2E 继续使用 `<FW_TEST_ROOT>/state/profiles.json`。常规启动不探测或回退到旧配置文件，不在不同数据根之间同步配置。

Electron `userData` 单独保留给 Chromium 状态、语言和主题等界面偏好及历史迁移来源。保留 `fiction-writer` 数据身份；不要将更改后的模型配置根当作 `--migrate-data` 的旧 `userData/sessions` 来源。worker 继续把当前状态目录和原 `userData` 都视为内部路径，保留附件等入口的现有隐私排除，不新增 Writer Tool 审批或沙箱。日志仍在 `data/state/logs/`，保留和脱敏规则不变。

### 共用既有迁移流程，明确目标是所选安装根

在关闭源码版和安装版、且 `<所选根>/data` 不存在时，可执行 `"<所选根>\app\Fiction Writer.exe" --migrate-data --from-data "<绝对旧 data 路径>"`。复用既有实例锁，在窗口和 worker 之前运行，报告结果与退出码。无 `--from-data` 时仍从历史「文档」书库与 Electron `userData/sessions` 迁移。不自动扫描或合并旧布局，安装器不调用迁移。

`--from-data` 仅复制显式来源的 `library/`、`state/sessions/` 以及存在的 `state/edit-review/`、`state/pending-book-deletions/`，保留记忆、回收区、会话与恢复文件，不复制旧日志、模型配置、凭据或 Chromium 状态。至少一个主要来源可用，缺少的一类报告后补空目录。拒绝无法读、两类均缺失、非普通目录、链接或来源与目标／暂存路径重合或嵌套等异常。依靠文件清单与内容校验，不重写稿件和 JSONL。

在目标数据根同级 `.data-migration/`（不在 `app/` 内）使用独立暂存，校验成功且目标仍不存在后一次发布。已有目标（包括空目录）不覆盖，未发布暂存永不作为运行数据加载，源保留。受管会话按 `bookId` 绑定新书库，避免后续误写旧稿。如果重装到原根且已有 `data/`，直接读取原数据，不再迁入。

### 模型配置有自己的显式迁入入口

新增 `--migrate-profiles`，源码入口为 `npm run migrate:profiles`。安装版通过 `<所选根>/app/Fiction Writer.exe` 运行同一参数。默认源是当前用户实际 Electron `userData/profiles.json`（通常 `%APPDATA%\fiction-writer\profiles.json`）；可加 `--from-profiles "<绝对 profiles.json 路径>"`，例如把已迁入源码目录的配置再复制到另一个安装根。该入口与 `--migrate-data` 独立，不允许一次混用；两者都要迁且根尚未初始化时，先迁书库，再迁模型配置，因为模型配置迁入可能创建 `data/state/`。

在实例锁下、worker 启动前执行。目标始终是当前 `stateRoot` 的 `profiles.json`，允许 `data/` 和 `state/` 已存在。校验源是非链接的可读普通文件、满足现有配置格式，并核对复制内容；以不覆盖目标的方式提交，不用单独的「先查文件不存在」当作排他写入。原始字节及配置 ID、密文照原样保留，不改写或删除旧文件。无默认文件时报告无可迁内容；显式文件缺失、目标已有文件、来源非法或写入失败时反馈原因，保护原文件和已有目标，不加载未完成的复制。

迁入不调用模型 API，不打印或记录配置正文、请求地址、Key 或密文；仅在用户可见的结果中提供必要路径及成功／冲突状态。普通运行按原方式为当前账户解密，不承诺把密文复制到别的 Windows 账户或机器后可用。使用合成文件和本地 fixture 覆盖迁入、保存、重启和凭据读取；本机真实配置只在代码及回归通过后迁入，核对源、目标文件一致和源仍存在，不请求真实付费模型。

### 验收实际安装包，区分打包和发布

先运行类型检查、Node 回归和相关源码桌面测试，检查 `win-unpacked`、归档和包外资源。再在没有 Node.js 的隔离 Windows x64 普通账户，以真实 Setup 测默认根和含空格／中文的非默认根（有条件时选非系统盘）；记录图标、无背景图及无派生路径预览的主安装页、根目录输入、离线字体、创建保存与重启回读。用本地协议 fixture 走生产 preload／worker 和内置 Skill，不用 `FW_E2E` 或真实密钥。另用两个同安装身份的不同版本验证非默认根上升级、卸载、同根重装和数据字节保留，并验证不合法路径不会替换非本应用文件。

没有签名凭据也能生成明确标为未签名的内部验收包。若签名，核验应用和 Setup 的 Authenticode 后，对最终 Setup 计算 SHA-256，记录签名状态。不下单证书、不自动公开发布，不承诺签名消除 Windows 提示。

## Risks / Trade-offs

- NSIS 把所选根当成 `$INSTDIR` 时可能递归删稿 → 真实安装目标始终是归属清楚的 `app/`；在任何删除或调用旧卸载器前校验归属及路径，实际验证非默认路径的升级、卸载。
- 修改产品显示名导致界面偏好不可见 → 区分程序显示名和 `userData` 身份，用同账户核验原偏好。
- 模型配置从用户共享改为按根独立 → 不隐式回退；必要时显式迁入，旧文件留作回退且不覆写已有目标。`data/state/profiles.json` 即使只存密文也按私有配置处理，不提交、不放入安装包，也不随书库分享或导入。
- 预检目录或旧一键包看起来可直接使用 → 预检在隔离的约定布局中进行；固定数据根的一键候选不是正式包，按修订后的设计重新出包。
- 包可以启动但资源或生产 worker 缺失 → 核对实际安装文件和运行一次真实本地 Harness fixture，不用源码成功代替安装验收。

## Migration Plan

1. 先修改源码中的配置读写根和迁入入口，在隔离目录核验数据路径、旧 Electron 偏好、合成配置迁入与无回退行为。不要在改代码或测试前复制实际凭据文件。
2. 关闭本机相关实例，使用改后的源码迁入本机既有配置。保留 `%APPDATA%\fiction-writer\profiles.json`，此次目标为 `<项目根>/data/state/profiles.json`；目标存在则停止，不合并、不覆盖。核对结果后，从干净环境重新构建，确保已迁入的文件不进包。
3. 用合成数据覆盖默认与自选根、首次启动前的显式迁入、升级、卸载和同根重装。安装或升级前若旧稿与旧程序混放，先关应用并把旧 `data/` 备份到安装目录之外；新安装器不能改变旧卸载器的行为。
4. 已有独立备份的用户在选定根安装后，可在 `<根>/data` 尚不存在时迁入书库；若配置文件也不存在，可以接着单独迁入模型配置。同根重装直接读取现有的 `data/`。需要回退时先备份新数据，再使用仍保留的原程序与原数据，不自动双向同步。

## Open Questions

- 公开分发渠道、签名材料和额外 Windows 版本支持由发布者在验收后决定，不是生成本地候选包的前置条件。
