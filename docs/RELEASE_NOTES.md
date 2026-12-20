# sshx 0.3.3-beta.7

这是面向 Windows 日常使用的公开测试版。稳定版仍为 [v0.3.2](https://github.com/doux93/sshd/releases/tag/v0.3.2)。

## Windows 快速试用

1. 下载 `sshx-Windows-amd64.zip` 和同名的 `.sha256` 文件。在 PowerShell 中运行 `Get-FileHash .\sshx-Windows-amd64.zip -Algorithm SHA256` 核对校验值。
2. 退出正在运行的旧版，备份配置数据库。解压到新目录，双击 `sshx.exe` 即可打开工作台。程序未做 Windows 代码签名。
3. 试用时可在该目录运行 `.\sshx.exe --data .\beta7.db`，使用独立配置数据库。正常升级保留原有数据库和系统凭据。回退时先退出测试版，再使用备份和原程序。

## Codex CLI 与中文输入

- 修复终端在部分输入法选字时提前发送拼音、方向键或回车的问题。交互程序重绘引起光标落在全角字的后半格时，保持输入法定位框具有非零宽度。
- 工具栏和右键菜单新增“中文输入”。在标准文本框里完成选字后，点击“插入终端”，再核对远端内容。仅支持单行，不会自动发送回车。

如果英文正常、中文只出拼音，先确认 Windows 输入法处于中文模式。可直接点击终端工具栏的“中文输入”（小窗口显示“中”），或在终端中右键选择。插入前请清除远端已有的多余拼音。输入框内容可见，请勿用于密码。

## 测试范围

发布前在 Windows 与 Linux 上构建并运行回归测试，用同一份 Windows 包连接 WSL2 Ubuntu 22.04 和 24.04，验证跳板路径、SFTP 冲突、批量下载、tmux 断线恢复、鼠标模式下的剪贴板复制和三种 Chromium 显示缩放。用 Chromium 模拟拼音和选字，核对断线恢复后 Linux 收到的中文。Windows 10/11 实体桌面的输入法切换与候选窗口、托盘显示、睡眠唤醒、网络切换与长时间运行仍需试用反馈。

[Beta 6 稳定性排查](https://github.com/doux93/sshd/blob/v0.3.3-beta.7/docs/STABILITY_AUDIT.md) · [快速开始](https://github.com/doux93/sshd/blob/v0.3.3-beta.7/docs/QUICKSTART.md) · [桌面测试清单](https://github.com/doux93/sshd/blob/v0.3.3-beta.7/docs/WINDOWS_LINUX_ACCEPTANCE.md)
