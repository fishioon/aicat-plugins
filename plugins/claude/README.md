# Claude for AICat

`@aicat/claude-code` 通过 ACP 接入 AICat。使用 AICat 网关提供的 Messages 模型，每个会话有独立的工作目录和配置，只向 Claude Code 提供当前 Room 授权的 MCP 服务。无需预装 Claude Code，也不会使用桌面客户端或个人命令行的登录信息。

## 安装与更新

需要支持外部 `claude` 扩展的 AICat 版本。原内置版用户需重新添加，扩展沿用原 Agent ID 和会话目录。

1. 在「扩展 → 添加」输入 `npm pack` 生成的本地 `.tgz` 绝对路径。
2. 在供应商中启用支持 Messages 的对话模型，在 Claude 扩展页选择默认模型。
3. 更新时添加新版本压缩包。

首次安装需要访问 npm。扩展固定官方 `@anthropic-ai/claude-code` 版本，直接启动其平台依赖中的可执行文件，无需运行依赖的安装脚本。CLI 自更新已关闭。独立目录不提供操作系统级沙箱。

## 开发

安装依赖、测试和打包参见[工作区说明](https://github.com/fishioon/aicat-plugins#本地开发)。

端到端测试覆盖升级前后恢复会话、授权轮换、重复检查、拒绝损坏版本和卸载。

图标来源及许可见 [NOTICE](NOTICE)。
