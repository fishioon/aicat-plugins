# CodeBuddy for AICat

通过 ACP 运行 CodeBuddy Code。选择 AICat 网关中支持 Chat Completions 的模型。

## 安装和使用

在 AICat「扩展 → 添加 → 自定义安装插件」中输入 `npm pack` 生成的 `aicat-codebuddy-*.tgz` 文件的绝对路径。首次安装需联网获取依赖。

插件保留 WorkBuddy 账号适配代码。当前 AICat 宿主未提供该登录入口，使用时请先在「供应商」配置网关模型。

## 开发

安装依赖、测试和打包参见[工作区说明](https://github.com/fishioon/aicat-plugins#本地开发)。

账号适配依赖 Magpie 的 WorkBuddy 登录模块提供的 OpenCode v1 钩子，升级该依赖时需核对入口及凭据刷新行为。图标授权见 [NOTICE](NOTICE)。
