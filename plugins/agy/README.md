# Antigravity CLI for AICat

Google 在 ACP Registry 中提供二进制包。AICat 目前从该目录安装 npm 包，因此这里负责下载、校验和启动官方 CLI。登录、模型、工具调用和会话恢复均由官方 ACP 服务处理。

## 安装与更新

需要支持 `aicat.agent.nativeAuth` 的 AICat。npm 发布后，在「扩展 → 添加」输入 `@aicat/agy`，在扩展详情中使用自己的账号登录。0.2 版移除了旧的 Gemini 协议转换和网关模型配置，升级后需重新选择原生模型，旧会话无法直接续接。

安装时需要访问 npm 和 Google Cloud Storage。只有通过官方 npm 包名安装才能执行下载脚本。直接导入压缩包或 Git 地址会跳过该脚本。CLI 自更新已关闭，使用 AICat「检查更新」升级。

## 开发

[工作区说明](../../README.md#开发与测试)包含本地测试命令。更新 CLI 时，核对[平台清单](releases.json)中各平台的 Google 下载地址、版本和 SHA-512。npm 包不包含 Google 的二进制文件。图标许可见 [NOTICE](NOTICE)。
