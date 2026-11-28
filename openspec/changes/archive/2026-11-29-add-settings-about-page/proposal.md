## Why

作者希望在应用里向写作者解释 Fiction Writer 的由来，以及为什么把 Markdown 小说编辑放在首位，再提供 AI Harness 工具。把请喝咖啡的邀请放在这段介绍之后，仓库首页则用英文介绍项目和上手流程。

## What Changes

- 在设置侧栏「主题」下方增加「关于 / About」，按当前界面语言显示简体中文或英文的作者自述。
- 在两种语言的正文下方居中显示同一张微信支付二维码，并将图片移到应用资源目录。
- 将现有英文 README 提升为根目录的 `README.md`，保留简体中文版并更新语言互链，从两份文档移除请喝咖啡的段落和二维码。
- 首次启动以英文显示桌面界面，并在后续启动时恢复已保存的语言选择。

## Capabilities

### New Capabilities

### Modified Capabilities

- `desktop-interface-preferences` 增加设置分类，规定关于页的语言、滚动行为和二维码展示，并将界面语言的默认值改为英文。

## Impact

- 桌面渲染器的设置导航、语言资源、样式和 Vite 静态图片资源。
- 仓库根目录的双语 README 和设置页 Electron 端到端测试。
