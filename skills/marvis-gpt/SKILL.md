---
name: marvis-gpt
license: MIT
description: 在当前用户的 Windows x64 或 Apple 芯片 Mac 上为腾讯 Marvis 配置个人 ChatGPT 订阅模型。需要安装或打开本机连接器、通过本人 OAuth 登录、添加真实模型、验证 Marvis 的文字及工具回复时使用。
---

# 为这台电脑的 Marvis 配置 GPT

使用本机终端和 Marvis 的正常设置界面完成配置。每台使用者的电脑安装一份连接器，登录本人的一个 ChatGPT 账号。这个 Skill 也可以只作为一个 Markdown 文件交给有本机操作权限的 Agent。用户只要求“打开连接器”时直接执行下文的「再次打开」。

## 安装连接器

确认用户正在运行 Windows x64，或 macOS 13.5 及以上的 Apple 芯片 Mac。先确认这台电脑安装了 Marvis。仅打开已有入口时跳过安装。完整 Skill 附带 `scripts/install.ps1`、`scripts/install.sh`。优先使用这两个脚本，按下表校验对应脚本的 SHA-256。

| 平台 | 脚本 | v0.3.0 脚本 SHA-256 |
| --- | --- | --- |
| Windows x64 | install.ps1 | 8108251288ddfcf4db7c4fba32b46b6de4362290940e3d5d9ef3784415823763 |
| macOS Apple Silicon | install.sh | 86ce6e43928985794bbfb2c3ef196f5db64af361cca76b65380460f8d39f5a7a |

只有本文件时，使用操作系统自带的下载工具，从固定版本 `https://github.com/Lovenndme/marvis-gpt-skill/releases/download/v0.3.0/` 下载对应脚本到新建临时目录。Windows 用 `Get-FileHash -Algorithm SHA256 -LiteralPath`，Mac 用 `shasum -a 256`。匹配上表后才执行。下载或校验失败时报告具体错误。

Windows PowerShell 执行以下命令。令 `$installer` 指向通过校验的脚本。

```powershell
$result = & $installer
if (-not $?) { throw '安装未完成。' }
$install = $result | ConvertFrom-Json
& $install.runtime --use-env-proxy $install.cli status
```

macOS 执行 `/bin/sh "$installer"` 并解析标准输出最后一行的 JSON。两种安装器均返回绝对路径 `runtime` 和 `cli`，连接器自带 Node.js。后续用返回的运行时执行 `--use-env-proxy`、CLI 路径和子命令，将每个参数独立传递。安装器可以重复运行，默认按用户安装。Windows 安装器注册开始菜单「Marvis 账号与模型」。连接器只在本机提供服务，由使用者按需启动。

## 登录与选择模型

1. 执行 `setup`。当用户已同意其 Marvis 聊天和其明确启用的自动任务使用本人 ChatGPT 套餐时，执行 `setup --enable`。若只要求配置模型，先完成配置，说明用户可以在管理页点「启用连接」。
2. 看到 `user_login_required`，告诉用户在刚打开的 OpenAI 授权页登录并允许使用 ChatGPT 套餐。由本人操作登录和授权。执行 `wait-login --seconds 50` 检查，可以分段等待，不反复发起登录。看到 `authorized` 后再执行 `setup`，带上已获同意的 `--enable`。授权被拒、套餐或组织受限时，说明实际提示。
3. `status` 的 `available` 是此账号的真实模型 ID，`configured` 是已添加的 ID。使用用户指定且实际可用的型号，可以重复 `--model`。首次未指定型号时采用目录首项；已配置时沿用现有选择。重复配置保持幂等。不要用测试别名代替真实 ID。
4. `ports_in_use` 表示已有程序在使用本机端口。如果确定是旧版连接器，使用旧版管理页「退出连接器」后重试；如为其他程序，报告占用情况。管理页关闭只关闭窗口。连接器账号、密钥与浏览器管理凭据一律留在本人电脑，避免在会话、截图或日志中披露。

## 写入 Marvis

先观察 Marvis 界面。如果同一真实 ID 已指向本机连接器，直接选择该配置。为每个新模型单独创建配置。

1. 打开 Marvis，在效率模式从对话右下角「配置自定义模型」进入，也能从「设置 → 模型管理 → 配置模型 → 自定义模型」进入。把刚打开的空白表单置于前台。
2. 执行 `fill-form --model MODEL_ID`。它会识别当前表单并尝试填写和保存。收到 `saved_requested` 后，等待 Marvis 完成校验，观察已保存的模型名称。`form_not_open` 时先导航到正确的表单；`form_not_empty` 时检查已有条目，避免改写用户的其他配置。
3. 如果系统的桌面权限限制了填写，使用有权限的正常界面完成必要步骤。请求地址为 `http://127.0.0.1:48932/v1/chat/completions`。模型名称填真实 ID，展示名称留空或填同一个 ID。执行 `copy-key --model MODEL_ID` 后将剪贴板粘贴到 API Key 字段。它复制的是这台电脑的配对密钥。也可在连接器中点该模型的「接入 Marvis」逐项复制。只有当前 Agent 无法操作时，请用户完成受限的点击或输入，再由 Agent 接着验收。
4. 新建效率模式对话，右下角选中所保存的真实模型 ID。保存配置时的校验请求和普通聊天是两次不同的请求。

## 验收

执行 `challenge --kind text --model MODEL_ID`。把返回的 `verification.prompt` 原样发到 **Marvis 对话**，然后执行 `verification --seconds 45`，确认 `marvis_verified` 且界面显示模型回复。接着用 `challenge --kind tool --model MODEL_ID` 重复一次。读文件用例只使用连接器创建的临时样本；匹配实际模型名、工具调用 ID、返回的样本文字和最终可见回复后才通过。每次完成一个挑战，再开始下一个。用户只要求打开窗口时无需向模型发送测试。

若桌面无法发送消息，请用户在已经选好模型的对话中发送生成的提示，再检查 `verification`。超过等待时间先看 `status.last`、Marvis 当前选项与界面报错。每个挑战有效八分钟。排查连接器本身时可单独执行 `check --kind text --model MODEL_ID` 或 `check --kind tool --model MODEL_ID`。自测和 Marvis 验收分别报告；已有测试运行时查询 `status`。这些调用会使用本人套餐额度。

## 再次打开

- Windows 运行中，右键任务栏通知区域深蓝色 M 图标，选「打开连接器」。图标可能在右下角的上箭头内。双击图标也可打开。
- Windows 已退出或电脑刚重启，按 Win 搜索「Marvis 账号与模型」，按 Enter。此快捷方式可以启动连接器，也能打开已在运行的管理页。
- macOS 运行中，点菜单栏「M·GPT → 打开连接器」。退出后，打开安装目录中的「启动连接器.command」。
- Agent 可直接执行 `open`。已安装的默认 CLI 路径为 Windows 的 `%LOCALAPPDATA%\Programs\MarvisGPTConnector\0.3.0\app\agent.cjs` 或 Mac 的 `~/Library/Application Support/MarvisGPTConnector/releases/0.3.0/app/agent.cjs`，运行时位于同级安装目录的 `runtime` 内。
