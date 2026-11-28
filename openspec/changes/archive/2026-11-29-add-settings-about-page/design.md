## Context

`src/Settings.tsx` 用分类表生成侧栏按钮，并在可独立滚动的内容区渲染当前分类。模型表单在切换分类时通过 `hidden` 保持挂载，顶栏和 AI 侧栏共用打开模型配置的入口。两个 README 当前引用 `docs/assets/wechat-pay.png`。Electron 从构建后的 `dist` 加载界面，Vite 已配置相对资源路径。

## Goals / Non-Goals

- 从现有设置侧栏打开作者自述，按当前界面语言显示导航、四段正文和图片替代文本。
- 随应用构建原有微信支付码，在设置内容区居中显示，并适配最小窗口和日间、夜间主题。
- 以英文 README 作为仓库首页，并通过顶部链接保留简体中文阅读入口。

## Decisions

### 复用设置布局和语言资源

在分类表的「主题」之后追加 `about`，由同一个 `actions.about` 消息提供导航标签和页面标题。四段正文与二维码替代文本放在 `src/i18n/shell.ts` 对应的中英文资源中，由 `useLanguage()` 提供。正文渲染为四个普通段落，使用设置页的标题、内容滚动区和主题色。模型表单继续由原来的 `hidden` 容器持有，便于作者在同一次设置访问期间来回切换。

把语言注册表的默认值和 `index.html` 的初始语言设为 `en`。应用通过现有偏好读取流程恢复已保存的语言，缺少有效语言代码时使用注册表默认值。

### 将支付码作为渲染器资源

将原图移到 `src/assets/about/wechat-pay.png`，由设置页静态导入。Vite 会生成构建产物内的图片引用，Electron 可以从本地文件加载。建议图宽上限为 `320px`，在可用宽度更小时等比缩小。二维码在正文下方水平居中，两种语言用同一张图。替代文本用「请我喝杯咖啡的微信支付二维码」和 “WeChat Pay QR code to buy me a coffee”。

### 调整仓库入口

用现有 `README.en.md` 的英文内容作为根目录 `README.md`，把原中文内容移到 `README.zh-CN.md`。在两份文件顶部更新语言互链，并删除两份文档的请喝咖啡小节及二维码引用。保留原有功能说明、上手流程和致谢。

### 关于页文案

**简体中文**

> 各位作家大佬们好，我是Fiction_Writer的开发者。
>
> 2026年已经是全员vibe coding时代了，我经常在思考如果我以后不再以敲代码作为主页，我可以选择一个什么样的赛道来挣点小钱。
>
> 我非常喜欢看网络小说，所以小说是我考虑的副业方向之一。我调研过几个写小说的小伙伴，他们一致认为，AI可以作为提供灵感的工具，但是完全由ai来创作的小说读起来很平很乏味（至少2026年是这样的），所以Fiction_Writer的基调至此定下，它先是一个写小说用的markdown编辑器，然后才是一个ai harness工具。
>
> 如果大佬们觉得Fiction_Writer还不错，愿意请作者喝杯咖啡的话，作者感激不尽

**English**

> Hello, all you amazing writers! I’m the developer of Fiction_Writer.
>
> It’s 2026, and everyone is vibe coding. I often wonder what line of work I could go into to make a little money if coding ever stops being my main job.
>
> I love reading web novels, so writing novels is one of the side gigs I’m considering. I asked a few friends who write novels for their take, and they all agreed that AI can be a tool for finding inspiration. Novels written entirely by AI are flat and dull to read (at least in 2026). That’s what set the direction for Fiction_Writer. It’s a Markdown editor for writing novels first and an AI harness tool second.
>
> If you think Fiction_Writer is pretty good and would like to buy its developer a cup of coffee, I’d be very grateful.

## Risks / Trade-offs

- 原图为 `1118 × 1524`，最小窗口可能需要滚动才能看全。用现有的设置内容区承接滚动，保持左侧分类可达，并在 Electron 端到端测试中检查图片加载、居中和完整可见。
