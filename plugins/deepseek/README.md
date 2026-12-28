# DeepSeek Harness for AICat

在 AICat「供应商」中启用支持 Chat Completions 的模型，在「扩展」安装 DeepSeek Harness 并选择模型。无需单独安装 Node.js、登录 DeepSeek 或向插件填写密钥。

官方 CLI 由 AICat 独立安装。这个 Go 模块为它配置 ACP、网关和 Bun 兼容层。宿主按 Go 模块版本引用适配代码，升级适配层需更新宿主依赖并重新构建。CLI 的版本和兼容层应一起验证。

每次启动使用单独的网关配置，避免并发会话相互覆盖模型。会话保存在稳定的独立目录中。支持原生工具调用，暂不支持 PTC 的 `run_code`。

在此目录运行 `go test ./...`。使用相邻的 AICat 源码和随附 Bun 验证官方 CLI 时，在仓库根目录运行 `npm run e2e:deepseek`。
