# sshx 0.3.3-beta.5

这是面向 Windows 日常使用的公开测试版。稳定版仍为 [v0.3.2](https://github.com/doux93/sshd/releases/tag/v0.3.2)。

## Windows 快速试用

1. 下载 `sshx-Windows-amd64.zip` 和同名的 `.sha256` 文件。在 PowerShell 中运行 `Get-FileHash .\sshx-Windows-amd64.zip -Algorithm SHA256` 核对校验值。
2. 退出正在运行的旧版，备份配置数据库。解压到新目录，双击 `sshx.exe` 即可打开工作台。程序未做 Windows 代码签名。
3. 试用时可在该目录运行 `.\sshx.exe --data .\beta5.db`，使用独立配置数据库。正常升级保留原有数据库和系统凭据。回退时先退出测试版，再使用备份和原程序。

## 重连与中文输入

- 工作台断线时暂停终端输入，丢弃未确认的拼音和仍在读取的剪贴板内容。当前通道恢复后可继续输入。正在搜索或填写对话框时，保留原来的输入位置。
- 如果仍看不到中文候选框，右键点“恢复键盘输入”。此操作会重新聚焦终端，不会重启 SSH。输入法语言仍由 Windows 控制。
- 普通 SSH 手动重连会新建远端会话，复用原标签并保留固定状态。要保留原来的任务，需在断线前启用 tmux 保活。
- 再次点击当前标签、收起文件面板、鼠标打开常用命令并关闭后，键盘回到当前终端。

## 测试范围

发布前在 Windows 与 Linux 上构建并运行回归测试，用同一份 Windows 包连接 WSL2 Ubuntu 22.04 和 24.04，验证跳板路径、SFTP 冲突、批量下载、tmux 断线恢复、鼠标模式下的剪贴板复制和三种 Chromium 显示缩放。用 Chromium 模拟拼音和选字，核对断线恢复后 Linux 收到的中文。Windows 10/11 实体桌面的输入法切换与候选窗口、托盘显示、睡眠唤醒、网络切换与长时间运行仍需试用反馈。

[快速开始](https://github.com/doux93/sshd/blob/v0.3.3-beta.5/docs/QUICKSTART.md) · [桌面测试清单](https://github.com/doux93/sshd/blob/v0.3.3-beta.5/docs/WINDOWS_LINUX_ACCEPTANCE.md)
