# AICat Plugins

AICat 官方轻量插件，共用一个源码仓库。用户在 AICat 的「扩展」页按需安装，插件之间没有运行时依赖。

| 插件 | Agent ID | 安装方式 |
| --- | --- | --- |
| [DeepSeek Harness](plugins/deepseek) | `dsh` | 从「扩展」直接安装官方 `@deepseek-ai/dsh` |
| [Claude](plugins/claude) | `claude` | 在「扩展 → 添加」输入 `@aicat/claude-code` 打包生成的本地 `.tgz` 绝对路径 |
| [CodeBuddy](plugins/codebuddy) | `codebuddy` | 在「扩展 → 添加」输入 `@aicat/codebuddy` 打包生成的本地 `.tgz` 绝对路径 |
| [Antigravity CLI](plugins/agy) | `agy` | npm 发布后按包名 `@aicat/agy` 添加，以便执行 CLI 安装和校验 |

仓库根目录仅管理工作区，不能把仓库地址当成单个插件的安装地址。已有的 Git 安装会继续跟随原来的仓库。迁移到本地包时，在「扩展 → 添加」导入对应的新包，之后用同样方式更新。

## 本地开发

需要 Go、Node.js、npm 和 Bun。建议使用 AICat 随附的 Bun。以下命令从仓库根目录执行。

```sh
export PATH="$PWD/../aicat/bin/channel-host:$PATH"
bun install --frozen-lockfile --ignore-scripts
bun plugins/agy/install.mjs
npm test
```

第三步下载和校验 Google CLI，仅 Antigravity 的集成测试需要。只改一个插件时，可以单独运行测试并打包。每个 npm 包在自己的目录中维护版本和发布文件清单。

```sh
npm test -w @aicat/claude-code
npm pack --ignore-scripts -w @aicat/claude-code
npm pack --ignore-scripts -w @aicat/codebuddy
go test -C plugins/deepseek ./...
```

三个 npm 包都可以在相邻的 AICat 源码上执行宿主测试。CodeBuddy 测试本地打包、安装与卸载。Claude 和 Antigravity 还会在临时目录运行本地 npm 仓库、模型和 MCP 服务，下载实际 CLI 并验证升级。指定其他宿主时，在命令末尾追加 `-- --aicat /absolute/path/to/aicat`。

```sh
npm run e2e -w @aicat/claude-code
npm run e2e -w @aicat/codebuddy
npm run e2e -w @aicat/agy
```
