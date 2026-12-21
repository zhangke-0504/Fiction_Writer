## MODIFIED Requirements

### Requirement: Story timeline scope

召回 SHALL 区分既有正文事实、计划中的大纲／伏笔和作品级约定。指定目标章时，后续章节的正文不得作为已发生的情节注入该章。

写章指引中的定向取证 SHALL 沿用既有的正文、计划、约定与参考来源边界。检索到一段话不等于已经核准其中的主张，读者可见也不等于所有人物知情或获准转述。Writer MUST NOT 为此新增召回模式、自动预读、持久化人物知情判断或把计划提升为正文证据。

#### Scenario: Draft before an already written reveal

- **WHEN** 回到较早章节写作且较晚章节已经保存了揭晓段落
- **THEN** 早章的正文请求不能收到来自后章的已发生事件证据；大纲和伏笔仍以计划而非已发生事实呈现

#### Scenario: A disclosure plan does not replace the prior event

- **WHEN** 前文已有两人的私下约定，目标章计划却把全场人物都安排为第一次获知，写章模型又得到了一段可见的前文
- **THEN** 既有取材仍把先前约定与目标章计划分开，按当前章节边界提供材料，不替角色决定披露范围，也不要求作者增加资料字段

#### Scenario: An optional lookup is not an admission check

- **WHEN** 当前材料已经够用，或一次有限的普通检索没有命中支持某个事件的原文
- **THEN** 取材不要求再走一套专用召回或补交引用列表，未命中也不自动形成「事件未发生」的事实或阻止合法写作
