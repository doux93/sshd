# sshx 0.3.3-beta.9

这是面向 Windows 日常使用的公开测试版。稳定版仍为 [v0.3.2](https://github.com/doux93/sshd/releases/tag/v0.3.2)。

## Windows 快速试用

1. 下载 `sshx-Windows-amd64.zip` 和同名的 `.sha256` 文件。在 PowerShell 中运行 `Get-FileHash .\sshx-Windows-amd64.zip -Algorithm SHA256` 核对校验值。
2. 退出正在运行的旧版，备份配置数据库。解压到新目录，双击 `sshx.exe` 即可打开工作台。程序未做 Windows 代码签名。
3. 试用时可在该目录运行 `.\sshx.exe --data .\beta9.db`，使用独立配置数据库。正常升级保留原有数据库和系统凭据。回退时先退出测试版，再使用备份和原程序。

## 中文选字、分屏与粘贴

- 在 SSH 里使用 Codex CLI 等交互程序时，即使选字键漏报输入法状态，终端也会等到选字结束再发送文字，避免提前发出拼音、回车或切换标签。
- 重新连接时，回放历史画面会跳过已完成的光标位置、终端状态和颜色查询，避免重复向远端发送应答。实时查询照常处理。
- 进入分屏、切换排列和退出分屏后，键盘回到当前在线终端。窗口宽度不超过 1100 像素时自动上下排列，隐藏暂时无效的方向按钮。
- 右键粘贴等待期间，切换应用或隐藏页面都会取消这次读取，回到窗口后不会补发旧内容。
- 键盘和右键粘贴都会拦截 ESC 等控制字符。含制表符的文本会先显示 ⇥ 标记，确认后才按原样发送制表符。

如果英文正常、中文只出拼音，先确认 Windows 输入法处于中文模式。可直接点击终端工具栏的“中文输入”（小窗口显示“中”），或在终端中右键选择。插入前请清除远端已有的多余拼音。输入框内容可见，请勿用于密码。

## 测试范围

发布前在 Windows 与 Linux 上构建并运行回归测试，用同一份 Windows 包连接 WSL2 Ubuntu 22.04 和 24.04，验证跳板路径、SFTP 冲突、批量下载、tmux 断线恢复、鼠标模式下的剪贴板复制和三种 Chromium 显示缩放。用 Chromium 模拟拼音和选字，核对断线恢复后 Linux 收到的中文。Windows 10/11 实体桌面的输入法切换与候选窗口、托盘显示、睡眠唤醒、网络切换与长时间运行仍需试用反馈。

[Beta 6 稳定性排查](https://github.com/doux93/sshd/blob/v0.3.3-beta.9/docs/STABILITY_AUDIT.md) · [快速开始](https://github.com/doux93/sshd/blob/v0.3.3-beta.9/docs/QUICKSTART.md) · [桌面测试清单](https://github.com/doux93/sshd/blob/v0.3.3-beta.9/docs/WINDOWS_LINUX_ACCEPTANCE.md)
