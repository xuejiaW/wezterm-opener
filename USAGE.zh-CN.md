# WezTerm 文件打开器

在 WezTerm 里打开文件时，可以指定使用哪个应用，以及在当前窗格的哪个方向启动。每次分屏都创建新窗格，之前打开的文件保持原样。

## 快速使用

1. 在本机终端输出文件路径，例如 `docs/design.md`，带空格的路径请加引号。
2. Windows 按住 Ctrl + Shift 单击，macOS 按住 Cmd + Shift 单击。Markdown 和代码默认由本地 Neovim 打开，图片、HTML 和 PDF 默认交给 Viewer。
3. 换一种方式打开时，选中完整路径，再按 Ctrl + Alt + O 或 macOS 的 Cmd + Option + O。没有选中文本时会弹出文件列表，可进入目录或输入路径。
4. 选中终端应用后，用 V 向右分屏，S 向下，H 向左，K 向上。选择 VS Code 或系统默认应用会直接启动外部程序。
5. 在 Neovim 中照常编辑、保存并用 `:q` 退出。Viewer 内用 Q 退出、R 刷新、加减号缩放。查看 PDF 时用 P 和 N 翻页。
6. 在 HTML 窗格里松开组合键后单击按钮或链接。B 返回上一页，F 前进。首页按 B 会保留当前页面。R 重新加载最初的文件。

Windows 版 Viewer 启动时通过系统自带的 Windows PowerShell 为当前窗格开启虚拟终端输入，让点击和滚轮事件传给页面。若底栏提示无法启用鼠标，可以按 O 在浏览器里打开原页。

## 链接和本地应用

| 操作 | Windows | macOS |
| --- | --- | --- |
| 系统打开文件或网页 | Ctrl + 单击 | Cmd + 单击 |
| 使用默认规则，网页默认在右边打开 | Ctrl + Shift + 单击 | Cmd + Shift + 单击 |
| 为鼠标指向的文件或网址选择应用 | Ctrl + Alt + 单击 | Cmd + Option + 单击 |

如果终端程序接管了鼠标，可以额外按住 Shift。也可以选中地址后按 Ctrl + Alt + O。公网网页使用独立的浏览器环境，不共享登录状态。GitHub 等公开页面可以直接查看，登录、跨站操作或下载请选 Browser。

对于本机运行的网页，支持带端口的 localhost、127.0.0.1 和 [::1] 链接，无需 .html 后缀。只打开自己信任的服务。Viewer 支持同源 GET、HEAD、POST、事件流和 WebSocket。

### 在右侧批注 Codex 的上一条回复

安装 Viewer 后，确认终端能运行 `plannotator` 和 `wezterm`。使用默认 Codex 目录时，在仓库根目录用 PowerShell 执行一次

```powershell
New-Item -ItemType Junction -Path "$HOME/.codex/skills/plannotator-side" -Target "$PWD/skills/plannotator-side"
```

macOS 或 Linux 可执行 `ln -s "$PWD/skills/plannotator-side" ~/.codex/skills/`。请保留目录链接，脚本会使用仓库里的 Viewer。

在 WezTerm 里的 Codex 输入 **`$plannotator-side`**。它会启动本地批注服务，直接在右侧 45% 的窗格打开页面并等待反馈。原来的 `$plannotator-last` 和浏览器偏好保持不变。

拖选一段文字，点击 Comment。输入框聚焦后底栏会显示 INPUT 或“输入模式”，可以直接输入批注。按 Esc 退出输入模式，再点 Save 和 Send Feedback。特殊编辑器仍可用 T 手动进入输入模式。动态页面可按 L 定期重绘。在查看模式下直接按 Q 关闭窗格时，脚本会等几秒再取消它启动的批注会话。

也可以手动运行 `plannotator last --browser none`，再按 Ctrl + Shift 单击输出的本地地址，macOS 使用 Cmd + Shift。已有会话可以用 `node skills/plannotator-side/scripts/open.mjs --url <本地地址>` 打开，反馈仍由原命令接收。若无法确定在哪个窗格旁打开，可加 `--pane-id <编号>`。

## 查看器语言

Viewer 默认使用英文。设置 `WEZTERM_VIEWER_LANG=zh-CN` 可以切换到简体中文，未识别的值会回退到英文。可在仓库根目录用 PowerShell 试运行

```powershell
$env:WEZTERM_VIEWER_LANG = 'zh-CN'
node viewer/src/viewer.mjs --help
```

要让 WezTerm 打开的新窗格也使用中文，可以在 WezTerm 启动前设置环境变量，或在 `wezterm.lua` 返回配置前加入

```lua
config.set_environment_variables = config.set_environment_variables or {}
config.set_environment_variables.WEZTERM_VIEWER_LANG = 'zh-CN'
```

语言设置只影响 Viewer 的界面和提示。网页沿用 Chromium 的语言偏好，文档原文、中文文件名和输入功能均不受影响。

## 清晰度和缩放

滚动或拖选时，Viewer 会优先用网页布局尺寸快速更新画面。停下约 150 毫秒后，Viewer 会按设定的清晰度重新渲染。拖选时可以直接看到选区变化。J、K、方向键和翻页键会优先滚动窗格中心的正文区域。

按 **I** 查看实际输出的 PNG 分辨率、网页布局尺寸（CSS）和缩放比例，再按一次隐藏。默认按窗格内图片区域的实际像素渲染。例如，页面可以保持 1203 × 1404 的布局，同时输出 1649 × 1924 的图片。用 `+`、`-`、`0` 调节页面大小时，图片分辨率仍然匹配窗格。如果无法从 WezTerm CLI 读取窗格尺寸，Viewer 会按每个字符格 10 × 22 像素估算。

通常保持默认值即可。需要手动调节时，在启动 Viewer 的进程中设置环境变量 `WEZTERM_VIEWER_RENDER_SCALE`，取值范围为 0.5 到 2，默认为 1。设为 0.75 可以降低渲染开销，超过 1 会进行超采样，可能让滚动变慢。已经打开的窗格需要按 Q 关闭后重新打开。

## 安装

在 GitHub 上克隆本项目。使用 [WezTermConfig](https://github.com/xuejiaW/WezTermConfig) 时，将安装路径放在 `~/Github/wezterm-opener`、`~/Dropbox/Projects/wezterm-opener` 或 Windows 的 `D:/Github/wezterm-opener`。也可通过环境变量 `WEZTERM_OPENER_DIR` 指向本项目。使用自定义配置时，按 [README](README.md#install) 加载 Lua 入口。

内置查看器推荐使用 Node.js 24 LTS，PDF.js 要求至少 22.13。安装 Edge 或 Chrome 后，在项目的 viewer 目录中执行以下命令。

```sh
npm ci --omit=optional --ignore-scripts
node src/viewer.mjs "demo/海岸 预览.html"
```

运行 `npm link --ignore-scripts` 可额外安装独立的 `wezterm-viewer` 命令。安装以后重新加载 WezTerm 配置。

## 测试

确认 `wezterm` 和 `wezterm-mux-server` 都在 PATH 中。macOS 的标准安装目录是 `/Applications/WezTerm.app/Contents/MacOS`。执行 `wezterm --config-file <tests/smoke.lua 的绝对路径> show-keys`，检查输出中是否有 `Opener tests passed`。安装 Viewer 依赖后，在 `viewer/` 目录运行 `npm test`。

[自动测试](.github/workflows/test.yml) 在 Windows 和 macOS 上使用 Node.js 24、无头 Chromium 和独立的 WezTerm 窗格。侧栏测试通过 `--url` 打开临时本地编辑器。要验证实际安装的 Plannotator，还需在测试会话里拖选文字、添加批注并发送，检查返回内容。

## 自定义规则

[默认规则](plugin/resolver.lua) 按顺序匹配。可以在调用 `apply_to_config` 时传入自己的 `rules` 表替换整组规则。把最常用的打开方式放在 `use` 第一项。希望每次都选择时，设置 `ask = true`。匹配方式包括路径通配符和按扩展名推断的 MIME 类型。示例见 [配置说明](README.md#configure)。

打开器只解析本地文件，不读取 Codex 日志。请只打开信任的文件，HTML 中的脚本会运行。Viewer 的文件上限为 32 MiB。查看网页和 Markdown 时，请把引用的本地资源放在文档所在目录或其子目录。
