# sshx 0.3.3-beta.6

这是面向 Windows 日常使用的公开测试版。稳定版仍为 [v0.3.2](https://github.com/doux93/sshd/releases/tag/v0.3.2)。

## Windows 快速试用

1. 下载 `sshx-Windows-amd64.zip` 和同名的 `.sha256` 文件。在 PowerShell 中运行 `Get-FileHash .\sshx-Windows-amd64.zip -Algorithm SHA256` 核对校验值。
2. 退出正在运行的旧版，备份配置数据库。解压到新目录，双击 `sshx.exe` 即可打开工作台。程序未做 Windows 代码签名。
3. 试用时可在该目录运行 `.\sshx.exe --data .\beta6.db`，使用独立配置数据库。正常升级保留原有数据库和系统凭据。回退时先退出测试版，再使用备份和原程序。

## 本次稳定性修复

- 等待读取剪贴板时，切到搜索框、切换窗格或继续输入会取消上一次粘贴，避免把过期内容发到终端。
- 从原标签手动重连时，保留标签位置和固定状态。等待 tmux 恢复时切换或关闭原标签，恢复完成后保持当前选择。
- 文件面板的“重试”重新打开失败的目录。核对同名文件期间离开目录会取消旧的覆盖确认。删除与重命名会显示主机和完整路径。
- 取消上传后可立即排队重试，等上一次请求结束后再发送。队列保留最近 100 条成功记录，仍可重试的文件不随成功记录淘汰。

如果重连后没有中文候选框，可以右键点“恢复键盘输入”。普通 SSH 手动重连仍会启动新会话。保留原任务需要事先启用 tmux 保活。

## 测试范围

发布前在 Windows 与 Linux 上构建并运行回归测试，用同一份 Windows 包连接 WSL2 Ubuntu 22.04 和 24.04，验证跳板路径、SFTP 冲突、批量下载、tmux 断线恢复、鼠标模式下的剪贴板复制和三种 Chromium 显示缩放。用 Chromium 模拟拼音和选字，核对断线恢复后 Linux 收到的中文。Windows 10/11 实体桌面的输入法切换与候选窗口、托盘显示、睡眠唤醒、网络切换与长时间运行仍需试用反馈。

[稳定性排查与复测方法](https://github.com/doux93/sshd/blob/v0.3.3-beta.6/docs/STABILITY_AUDIT.md) · [快速开始](https://github.com/doux93/sshd/blob/v0.3.3-beta.6/docs/QUICKSTART.md) · [桌面测试清单](https://github.com/doux93/sshd/blob/v0.3.3-beta.6/docs/WINDOWS_LINUX_ACCEPTANCE.md)
