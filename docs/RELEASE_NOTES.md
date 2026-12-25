# sshx 0.3.3-beta.10

这是面向 Windows 日常使用的公开测试版。稳定版仍为 [v0.3.2](https://github.com/doux93/sshd/releases/tag/v0.3.2)。

## Windows 快速试用

1. 下载 `sshx-Windows-amd64.zip` 和同名的 `.sha256` 文件。在 PowerShell 中运行 `Get-FileHash .\sshx-Windows-amd64.zip -Algorithm SHA256` 核对校验值。
2. 退出正在运行的旧版，备份配置数据库。解压到新目录，双击 `sshx.exe` 即可打开工作台。程序未做 Windows 代码签名。
3. 试用时可在该目录运行 `.\sshx.exe --data .\beta10.db`，使用独立配置数据库。正常升级保留原有数据库和系统凭据。回退时先退出测试版，再使用备份和原程序。

## SSH 主机代理

- 在主机的高级设置中勾选“使用 SOCKS5 代理”。关闭时保留有效地址，重新开启可复用。旧版已填代理地址的主机会继续使用代理。
- “高级设置”收起后仍显示连接方式。测试连接成功后会显示直连、SOCKS5 或跳板机。设置只影响新建的 SSH 连接。
- 同一主机同时指定代理和跳板机时，连接前会提示修正。需要两者配合时，在最先连接的跳板机上开启代理，目标主机只选择跳板机。
- 拦截错误格式、超出范围的端口和含账号密码的代理地址。代理连接失败时提示检查代理，不自动改用直连。

仅支持免认证 SOCKS5。填写运行 sshx 的机器可访问的地址，例如 `127.0.0.1:1080`。此设置不修改 Windows 系统代理或 AI 模型请求。

## 测试范围

在 Windows 和 Linux 上通过本地 SOCKS5 测试服务核对实际握手、关闭后直连和代理失败处理。发布前用同一份 Windows 包连接 WSL2 Ubuntu 22.04 和 24.04，验证跳板路径、SFTP 冲突、批量下载、tmux 断线恢复、鼠标模式下的剪贴板复制和三种 Chromium 显示缩放。用 Chromium 模拟拼音和选字，核对断线恢复后 Linux 收到的中文。Windows 10/11 实体桌面的输入法切换与候选窗口、托盘显示、睡眠唤醒、网络切换与长时间运行仍需试用反馈。

[Beta 6 稳定性排查](https://github.com/doux93/sshd/blob/v0.3.3-beta.10/docs/STABILITY_AUDIT.md) · [快速开始](https://github.com/doux93/sshd/blob/v0.3.3-beta.10/docs/QUICKSTART.md) · [桌面测试清单](https://github.com/doux93/sshd/blob/v0.3.3-beta.10/docs/WINDOWS_LINUX_ACCEPTANCE.md)
