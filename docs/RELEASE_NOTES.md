# sshx 0.3.3-beta.11

这是面向 Windows 日常使用的公开测试版。稳定版仍为 [v0.3.2](https://github.com/doux93/sshd/releases/tag/v0.3.2)。

## Windows 快速试用

1. 下载 `sshx-Windows-amd64.zip` 和同名的 `.sha256` 文件。在 PowerShell 中运行 `Get-FileHash .\sshx-Windows-amd64.zip -Algorithm SHA256` 核对校验值。
2. 退出正在运行的旧版，备份配置数据库。解压到新目录，双击 `sshx.exe` 即可打开工作台。程序未做 Windows 代码签名。
3. 试用时可在该目录运行 `.\sshx.exe --data .\beta11.db`，使用独立配置数据库。正常升级保留原有数据库和系统凭据。回退时先退出测试版，再使用备份和原程序。

## 配置保存与生效范围

- 修改已保存的 SSH 主机地址、端口或用户名时，需要重填密码或明确清除原密码。更改私钥路径时同样检查私钥口令。测试连接与保存采用相同的检查，取消编辑不会删除凭据。
- 监控采集间隔为 2 到 3600 秒。CPU、内存、磁盘阈值为 0 到 100，负载可以超过 100。收起高级设置仍会检查已启用的监控。关闭监控会保留有效间隔和规则，改动对新连接生效。
- AI 设置只改模型 ID 可保留原密钥。更换服务商或地址时需要重填密钥。密钥存储失败时继续使用原配置。模型请求遇到跨来源重定向会停止，请填写最终服务地址。
- 浏览器存储受限时，字号等偏好可临时使用。常用命令和主机标签未能保存时会保留输入，恢复权限或释放空间后可重试。若浏览器禁用标签页存储，刷新后可能需要从托盘重新打开工作台。
- 兼容旧版已配置的密钥。新保存的密钥使用独立的凭据库条目，回退旧版或恢复旧数据库备份后可能需要重填 API Key。

## 测试范围

通过浏览器验证凭据清除与取消、开关监控后的新旧会话、AI 模型配置及主题、密度和快捷键。使用本地模拟服务和测试凭据。在 Windows 和 Linux 上通过本地 SOCKS5 测试服务核对实际握手、关闭后直连和代理失败处理。发布前用同一份 Windows 包连接 WSL2 Ubuntu 22.04 和 24.04，验证跳板路径、SFTP 冲突、批量下载、tmux 断线恢复、鼠标模式下的剪贴板复制和三种 Chromium 显示缩放。用 Chromium 模拟拼音和选字，核对断线恢复后 Linux 收到的中文。Windows 10/11 实体桌面的输入法切换与候选窗口、托盘显示、睡眠唤醒、网络切换与长时间运行仍需试用反馈。

[Beta 6 稳定性排查](https://github.com/doux93/sshd/blob/v0.3.3-beta.11/docs/STABILITY_AUDIT.md) · [快速开始](https://github.com/doux93/sshd/blob/v0.3.3-beta.11/docs/QUICKSTART.md) · [桌面测试清单](https://github.com/doux93/sshd/blob/v0.3.3-beta.11/docs/WINDOWS_LINUX_ACCEPTANCE.md)
