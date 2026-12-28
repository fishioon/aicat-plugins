# CodeBuddy for AICat

通过 ACP 运行 CodeBuddy Code。可使用 WorkBuddy 订阅，或直接选择 AICat 网关中支持 Chat Completions 的模型。

## 安装和使用

在 AICat「扩展 → 添加 → 自定义安装插件」中输入 `npm pack` 生成的 `aicat-codebuddy-*.tgz` 文件的绝对路径。首次安装需联网获取依赖。

在扩展中点击「登录 WorkBuddy」进入供应商页，按浏览器提示完成授权。首次登录默认开启模型共享，其他 Agent 和本机应用可通过 AICat 网关使用已启用的模型并消耗账号额度。在供应商页关闭共享后，仅 CodeBuddy 可用此账号。插件使用独立登录目录，不读取桌面客户端的账号。

## 开发

安装依赖、测试和打包参见[工作区说明](https://github.com/fishioon/aicat-plugins#本地开发)。

账号适配依赖 Magpie 的 WorkBuddy 登录模块提供的 OpenCode v1 钩子，升级该依赖时需核对入口及凭据刷新行为。图标授权见 [NOTICE](NOTICE)。
