# Antigravity CLI for AICat

扩展以 ACP 接入 Room，将 Antigravity 的 Gemini 请求转给 AICat 的 Chat Completions 网关。使用 AICat 配置的模型，无需在系统里安装或登录 AGY。

## 安装与更新

包发布后，在 AICat「扩展 → 添加」输入 `@aicat/agy`，然后选择网关模型。原内置版用户也需要重新添加，扩展沿用 `agy` 标识和原会话目录。安装需要能访问 npm 和 Google Cloud Storage。直接导入本地压缩包或 Git 地址会跳过安装脚本，无法获得 CLI。

内置 Bun 执行包内的 `postinstall`，按 [平台清单](releases.json) 从 Google 下载 CLI，核对 SHA-512 和可执行文件版本。npm 包不包含 Google 二进制。CLI 自更新已关闭，使用 AICat「检查更新」升级。每个会话使用独立目录，当前 Room 的 MCP 授权在一轮结束后清理。独立目录不提供操作系统级沙箱。

## 开发

安装依赖、测试和打包参见[工作区说明](https://github.com/fishioon/aicat-plugins#本地开发)。

更新 CLI 时，对照 Google 的[更新清单](https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/darwin_arm64.json)，为 darwin、linux、windows 的 amd64 和 arm64 分别更新 URL、版本及 SHA-512。测试通过后提升扩展版本。发布前确认 npm 组织归属，并用 `npm pack --ignore-scripts --dry-run` 检查包内容。
