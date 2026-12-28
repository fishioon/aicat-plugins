# AICat Plugins

这里维护 AICat 接入 Agent 时仍需要的适配。支持直接安装的 Agent 使用上游发行包，由 AICat 的 ACP 宿主管理账号和会话。

| Agent | 安装入口 | 本仓库维护的内容 |
| --- | --- | --- |
| Claude | 扩展 → 添加 → ACP Registry → Claude | 无，直接使用目录中的 Claude Agent |
| CodeBuddy | 扩展 → 添加 → ACP Registry → CodeBuddy | 无，直接启动 CodeBuddy 的 ACP 服务 |
| [DeepSeek Harness](plugins/deepseek) | 扩展 → DeepSeek Harness | Bun 兼容和模型网关配置 |
| [Antigravity CLI](plugins/agy) | npm 发布后通过 `@aicat/agy` 安装 | 下载、校验并启动 Google 的原生 ACP 服务 |

旧版 Claude 和 CodeBuddy 插件的 ID 与目录版不同。安装目录版后，先验证登录和模型，切换默认 Agent 及相关 Room，再卸载旧版。旧会话与登录状态不会自动迁移。仓库根地址只用于获取源码。

## 开发与测试

需要 Go、Node.js、npm 和 Bun。以下命令假设 AICat 源码在相邻的 `../aicat` 目录，并已准备好内置 Bun。

```sh
export PATH="$PWD/../aicat/bin/channel-host:$PATH"
bun install --frozen-lockfile --ignore-scripts
bun plugins/agy/install.mjs
npm test
```

只验证 DeepSeek 适配可直接运行 `go test -C plugins/deepseek ./...`，无需下载 Antigravity。

宿主测试在临时目录使用真实 CLI，需联网下载依赖，不需要个人账号。指定其他宿主时，在命令末尾追加 `-- --aicat /absolute/path/to/aicat`。

```sh
npm run e2e:deepseek
npm run e2e -w @aicat/agy
```
