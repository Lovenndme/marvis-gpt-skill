# 给 Marvis 接入个人 ChatGPT 模型

把这个 Skill 交给能操作你电脑的 Agent，它会安装本机连接器，打开 ChatGPT 授权页，按你账号实际可用的模型配置腾讯 Marvis，并检查聊天和读文件工具是否能用。每个人在自己的电脑上登录自己的账号。

## 发给 Agent

把 [SKILL.md](https://github.com/Lovenndme/marvis-gpt-skill/blob/v0.3.0/skills/marvis-gpt/SKILL.md) 作为附件，或给 Agent [完整 Skill ZIP](https://github.com/Lovenndme/marvis-gpt-skill/releases/download/v0.3.0/marvis-gpt-skill.zip)，然后发这句话：

> 请使用这个 Skill 在我的电脑上为 Marvis 配置 GPT。我同意我发起的聊天和我明确启用的 Marvis 自动任务使用我的 ChatGPT 套餐。需要我登录时叫我，最后在 Marvis 里验证文字回复和一次只读工具调用。

已经安装 Marvis 的电脑才需要这一步。用 Codex 时也可把 ZIP 中的 `marvis-gpt` 目录放入自己的 Skills 目录，在能使用该 Skill 的新对话中调用 `$marvis-gpt`。完整 ZIP 带安装脚本；只发送 Markdown 时，Agent 会取得并校验同一版本的安装器。

| 电脑 | 安装后如何打开「账号与模型」 | 验证情况 |
| --- | --- | --- |
| Windows x64 | 按 Win 搜「Marvis 账号与模型」。运行时可右键任务栏通知区域的深蓝色 M，选「打开连接器」 | 已在 Windows 上验证开始菜单、托盘、个人 OAuth、真实 Marvis 回复与读文件工具 |
| macOS 13.5 及以上，Apple 芯片 | 运行时点菜单栏「M·GPT → 打开连接器」。退出后打开安装目录下的「启动连接器.command」 | 已校验分发包、arm64 运行时、脚本语法和可执行位。仍待 Mac 真机验收 |

安装后由你决定何时启动。关闭管理窗口后，连接器继续运行。要停止服务，请在托盘或管理页选「退出连接器」。电脑重启后按上表打开一次即可。

## 首次使用

1. Agent 安装连接器后，请在 OpenAI 授权页用自己的账号登录，选择允许使用 ChatGPT 套餐。能选择哪些模型取决于该账号的实时目录。
2. 连接器中的每个模型都有「接入 Marvis」「测试对话」「测试工具」。Marvis 的模型名称使用实际 ID，展示名称留空或填相同 ID。用户在效率模式的新对话右下角选定所保存的型号。
3. Agent 会尝试填写 Marvis 的新模型表单。如果系统只允许你操作 Marvis 的窗口，Agent 会准备好地址、名称和本机剪贴板中的配对密钥，你只需在 Marvis 完成那一步。
4. 最后在 Marvis 发一条文字测试，再让它读取连接器新建的临时样本。成功时，聊天窗口会显示本轮随机校验码。管理页同时显示最近完成请求的真实模型名。

管理服务与模型接口仅监听本机回环地址。Marvis 只接收本机模型接口的配对密钥。OAuth 凭据由本机连接器管理，使用 Windows 当前用户的 DPAPI 或 macOS 钥匙串保护。发给 GPT 的提示、工具说明和实际返回的工具内容会按请求传给 OpenAI。

## 发布文件与开发

[固定版本 v0.3.0](https://github.com/Lovenndme/marvis-gpt-skill/releases/tag/v0.3.0) 包含 Skill、两个平台的连接器 ZIP、两个安装脚本和 `SHA256SUMS.txt`。安装脚本校验下载包和文件清单，运行时已经内置。macOS 包仅供 Apple 芯片，目前未公证。

- `skills/marvis-gpt/` 是 Agent Skill，包含平台安装器与操作流程。
- `connector/app/` 提供 OAuth、模型协议转换、管理页服务、Agent 命令和真实 Marvis 验收。
- `connector/src/` 和 `connector/automation/` 包含启动器、托盘及原生辅助填写。Windows 有 .NET Framework 4.x 时，可将 `connector` 复制到构建目录，放入 `runtime/node.exe`，再运行 `src/build.ps1` 编译本地辅助程序并执行测试。
- `python tools/package.py --help` 列出归档输入。发布包使用 Node.js v24.14.0 Windows x64 / Darwin arm64。打包脚本只收入列出的源码、运行时、辅助程序和许可。Mac 菜单栏使用系统 AppKit。
- Windows 端到端验证可按 Skill 的 `challenge` 和 `verification` 操作。单元测试通过已解压包中的运行时执行 `--test tests/*.test.cjs`；在 PowerShell 中可以用 `Get-ChildItem` 展开测试文件名。

本项目以 MIT 许可发布。登录模块参考 AGY Lab，保留其 MIT 声明。分发包包含对应平台的 Node.js 许可。此项目由社区独立维护。[项目许可](LICENSE) · [第三方说明](connector/THIRD-PARTY.md)
