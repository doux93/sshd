# sshx 0.3.3-beta.4

这是面向 Windows 日常使用的公开测试版。稳定版仍为 [v0.3.2](https://github.com/doux93/sshd/releases/tag/v0.3.2)。

## Windows 快速试用

1. 下载 `sshx-Windows-amd64.zip` 和同名的 `.sha256` 文件。在 PowerShell 中运行 `Get-FileHash .\sshx-Windows-amd64.zip -Algorithm SHA256` 核对校验值。
2. 退出正在运行的旧版，备份配置数据库。解压到新目录，双击 `sshx.exe` 即可打开工作台。程序未做 Windows 代码签名。
3. 试用时可在该目录运行 `.\sshx.exe --data .\beta4.db`，使用独立配置数据库。正常升级保留原有数据库和系统凭据。回退时先退出测试版，再使用备份和原程序。

## 终端复制修复

- 修复 Beta 3 在远端启用鼠标上报时，右键导致选区丢失、复制按钮变灰的问题。现在左键拖选后，即使右键点到选区外，也能复制原来的整段文字。
- 在 tmux、Vim 等程序接管鼠标时，按住 `Shift` 拖选，再松开 `Shift` 点右键。也可以直接用 `Ctrl+Shift+C` 复制选区。`Ctrl+C` 仍传给远端。
- 在桌面 Chromium 中，没有选区时右键点击文字会临时选中该词。关闭菜单后临时选区消失。右键点空白处会提示如何拖选。

## 其他修复

- 复制不可用时，打开菜单直接按回车不会粘贴。按方向键选择操作后再按回车，或直接点击菜单项。
- 用 `Alt+数字` 切换标签时，按键不再传给原终端。切换分屏会关闭旧菜单。再次按 `Ctrl+Shift+F` 会聚焦已有的搜索框，避免把搜索词输入远端。
- 文件操作的响应较慢时，切换目录不再被旧目录的自动刷新打断。

## 测试范围

发布前在 Windows 与 Linux 上构建并运行回归测试，用同一份 Windows 包连接 WSL2 Ubuntu 22.04 和 24.04，验证跳板路径、SFTP 冲突、批量下载、tmux 断线恢复、鼠标模式下的剪贴板复制和三种 Chromium 显示缩放。Windows 10/11 实体桌面的托盘显示、睡眠唤醒、网络切换与长时间运行仍需试用反馈。

[快速开始](https://github.com/doux93/sshd/blob/v0.3.3-beta.4/docs/QUICKSTART.md) · [桌面测试清单](https://github.com/doux93/sshd/blob/v0.3.3-beta.4/docs/WINDOWS_LINUX_ACCEPTANCE.md)
