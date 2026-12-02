# 折页

折页是一款本机运行的 AI 互动剧情游戏。玩家可以创建故事、塑造角色、选择剧情分支，并按需生成下一小节和插图。

## 启动

需要 Node.js 24 或更新版本。

```powershell
npm install
npm start
```

打开终端显示的本机地址，默认是 `http://127.0.0.1:4173`。首次启动会载入三部可试玩的示例故事。文本和图片 API 可分别在设置中连接。

应用把故事、图片和 API 设置保存在项目目录的 `.data` 中。API 密钥不会导出到备份。请勿分享 `.data` 目录或把密钥提交到版本库。

## 模型和费用

应用支持 OpenAI Responses、OpenAI 兼容 Chat Completions、Anthropic Messages、Gemini，以及 OpenAI 兼容图片生成接口。设置页可以读取供应商模型列表，公开模型目录用于补充能力和参考价格。模型列表、目录资料和实际供应商支持情况可能不同，使用前应确认端点及账户权限。

每次文本或图片生成都会先检查配置的调用次数和每日预算。调用记录显示供应商返回的用量、可识别的缓存用量、参考费用，以及需要手动核对的费用。供应商未返回用量或价格时，界面会如实标记。

## 项目依赖和参考

- [Materialize](https://github.com/materializecss/materialize) 提供响应式 Material Design 组件。
- [models.dev](https://github.com/anomalyco/models.dev) 提供公开模型目录，采用 MIT 许可证。
- [pi](https://github.com/earendil-works/pi) 的 `pi-ai` 展示了多供应商 LLM 接入方式，采用 MIT 许可证。

本项目尚未选择开源许可证。公开仓库中的项目代码仍保留默认版权保护。

## 示例图片来源

- `public/assets/demo-orbit-*` 改编自 NASA 国际空间站摄影 `ISS029-E-012564`。[NASA 原图记录](https://eol.jsc.nasa.gov/SearchPhotos/photo.pl?mission=ISS029&roll=E&frame=012564)
- `public/assets/demo-coast-*` 和 `public/assets/demo-glass-*` 的原始来源和再分发条款尚未确认。确定项目许可证前，请先核实或替换这两组图片。
