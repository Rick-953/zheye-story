# 折页

![《潮汐来信》实机画面：三名角色同台，翻页位于半透明对白框右下角](docs/gameplay.webp)

折页是一款在浏览器里玩的 AI Galgame。写下世界观、主角和想遇到的人，AI 会把它们写成对白、选择和可以登场的角色。标题画面也可以直接试玩《潮汐来信》《玻璃温室》《轨道以外》。三部试玩的剧情和美术都随游戏提供。

## 在本机运行

需要 Node.js 24 或更新版本。

```sh
npm ci
npm start
```

打开 `http://127.0.0.1:4173`。点「开始游戏」创建自己的作品，点「故事库」打开已有游戏。「加载上次进度」会回到上次玩的游戏和那一句对白。设置支持浅色和深色，库在手机竖屏每行两张卡、横屏四张卡，可以切换横版与竖版封面。

## 怎么玩

- 进入新游戏前，在设置中编辑文本 API。生图服务可独立连接。预设包含 Mirrorium 的 `gpt-6.2-sol`（思考档位 `max`）和 UMAPIs 的 `gpt-image-2.6-flare`、`gpt-image-2.6-sunburst`。
- 新游戏一次生成连续的开场两节。舞台始终为横向 4:3，主角在左、对话角色从右向左排列。下方半透明的对话框内，右下角是「上一句 · 进度 · 下一句」。也可点画面前进，长按快进，松手停止。分支必须由玩家选择。右上角可打开章节目录、阅读设置，或提前给下一节提修改建议。
- 可以向 AI 提出续写建议，或重新写当前小节。分支一次准备三条路线各自的一节，进入其中一条后再继续。在设定中可以调整人物、写作偏好、系统提示词、生命或其他自定义状态条。
- 勾选自动绘图会在游玩时补齐当前场景和登场角色。背景按场景复用，一张九宫格裁出九张立绘，台本逐句选择表情。在「场景与立绘」中也可选九人、姿势、衣着或封面模板，单独绘图。UMAPIs 的 Image 2.6 立绘直接请求透明 PNG，保留绿色衣物和半透明发梢；封面与场景不请求透明。其他接口返回的透明图同样保留 alpha，仅对没有透明度的普通立绘尝试绿幕抠图。不会因供应商没返回透明背景而自动花费第二次额度。
- 本机的 `.data` 保存游戏、立绘、进度和 API 配置。在「设置 → 数据备份」导出整库，或在单部游戏的画面页导出该游戏。备份文件排除密钥，恢复时可保留副本或覆盖同 ID 的游戏。

## API、预算与缓存

支持 OpenAI Responses、Chat Completions 兼容服务、Anthropic Messages、Gemini，以及 OpenAI Images、Gemini 和 OpenRouter 的图像接口。可读取端点实际返回的模型 ID，也可手动填写。模型目录列出近一年发布的模型，支持按输入、输出模态和厂商检索。

独立版的两个内置预设也可读取服务端密钥文件 `.data/mirrorium.key` 和 `.data/umapis.key`（或用 `GAL_MIRRORIUM_KEY_FILE`、`GAL_UMAPIS_KEY_FILE` 指定路径）。文件中的密钥不会进入游戏数据库或备份，也不会在修改 API 地址后发送给新的主机。请只给运行游戏的本机账号读取权限。

每次请求前都预留调用次数和已知费用。可分别设置每日文本次数、图片次数、美元预算及单次输出上限。设定金额上限后，计价字段缺失的请求会提示补充价格。取消或中断的请求可能已在供应商侧计费，可以在用量记录中核对。

编剧规则、世界观、角色设定使用稳定的提示词前缀。选定路线的最近台本、累计记忆、状态和本次建议随后发送，每八节从该路线的累计笔记接续。重复生成相同分支和复用素材会先查本机。费用页的缓存命中率只统计供应商明确返回缓存数据的文本请求，标识和实际折扣取决于所连接的服务。

## 在 RAI 中玩

独立版使用本机的 API 和存档，不依赖 RAI。启用了游戏模块的 RAI 实例可以从侧边栏进入，用已有的 RPass 会话游玩。正式站的入口约定是 `https://rai.rick.sarl/?app=galgame`，需要站点部署对应版本才生效。无需向游戏粘贴 RAI 令牌或单独注册。嵌入版跟随 RAI 外观，不覆盖独立版的 Material Design 1。

托管版每个账户分别保存剧情、素材、进度、调用记录和游戏次数上限；文本和生图由 RAI 的计费接口执行，本机 API 密钥不会上传。服务若报告实际扣点，游戏会记录回执；没有报告的用量不猜测。两种模式不会自动同步，可用不含密钥的备份转移游戏。不要把本机单用户 HTTP 服务开放到公网。

给集成者：Node.js 24+ 下从 `zheye-story/hosted` 导入 `createHostedGame`。以 RAI 的 HTTPS 会话中间件鉴权后，把请求转给 `/galgame/` 挂载；`handle(req, res, context)` 的 `context.accountId` 必须取自服务端已验证的会话，不能取自 URL 或客户端自报的头。构造参数包括 `directory`、`textModel`、`imageModel`、`generateText(context, {prefix, tail, cacheKey, maxOutput, signal})` 和 `generateImage(context, {prompt, shape, transparent, signal})`。分别返回 `{text, usage?}` 或 `{bytes, usage?}`，可附实际 `model`、`pointsDeducted` 和 `remainingPoints`；仅在实际图像链路支持真透明时传 `transparentSprites: true`。供应商密钥、账户校验、扣点和失败结算由宿主负责。

## 素材和依赖

当前试玩美术由 `gpt-image-2.6-flare` 生成。前三部试玩共使用四张初稿：标题画、三地点背景图集、两张角色图集。随后用一次原生透明 PNG 生图替换了《潮汐来信》的角色：主角、许遥、老站长各三种表情。运行时加载本地 WebP，切换表情不会再请求供应商。

- 菜单、卡片、投影和水波纹使用经典 Materialize 1.x，MIT 许可证。[Materialize](https://github.com/materializecss/materialize)
- 模型能力与参考价格来自公开的 MIT 模型目录。[models.dev](https://github.com/anomalyco/models.dev)
- 多供应商协议的开源参考为 MIT 项目 pi 的 `pi-ai` 包。[pi-ai](https://github.com/earendil-works/pi/tree/main/packages/ai)

本项目的许可证待定。
