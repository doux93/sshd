# sshx 0.3.3-beta.3

这是面向 Windows 日常使用的公开测试版。稳定版仍为 [v0.3.2](https://github.com/doux93/sshd/releases/tag/v0.3.2)。

## Windows 快速试用

1. 下载 `sshx-Windows-amd64.zip` 和同名的 `.sha256` 文件。在 PowerShell 中运行 `Get-FileHash .\sshx-Windows-amd64.zip -Algorithm SHA256` 核对校验值。
2. 退出正在运行的旧版，备份配置数据库。解压到新目录，双击 `sshx.exe` 即可打开工作台。程序未做 Windows 代码签名。
3. 试用时可在该目录运行 `.\sshx.exe --data .\beta3.db`，使用独立配置数据库。正常升级保留原有数据库和系统凭据。回退时先退出测试版，再使用备份和原程序。

## 相比 Beta 2

- 主机、标签、终端、文件支持右键操作。可批量移动主机，添加生产、测试等彩色标识。复制连接时需重新填写认证信息。
- 支持标签排序、固定、中键关闭、找回误关标签。底部状态栏新增连接诊断、脱敏报告、界面密度、字号和版本检查。
- 普通文件上传前与提交前复核已确认的远端内容，重试仍沿用原校验值。新文件遇到同名项会停止。重要文件仍应先备份。
- 文件列表支持路径跳转、多选和 ZIP 下载，限同一目录下最多 100 个普通文件、合计 64 MiB。上传仍不支持按字节续传。
- 优化 Windows 缩放下的桌面布局。本地版点击“检查更新”才查询 GitHub 发布列表，不会自动安装。

## 测试范围

发布前在 Windows 与 Linux 上构建并运行回归测试，用同一份 Windows 包连接 WSL2 Ubuntu 22.04 和 24.04，验证跳板路径、SFTP 冲突、批量下载、tmux 断线恢复和三种 Chromium 显示缩放。Windows 10/11 实体桌面的托盘显示、睡眠唤醒、网络切换与长时间运行仍需试用反馈。

[快速开始](https://github.com/doux93/sshd/blob/v0.3.3-beta.3/docs/QUICKSTART.md) · [桌面测试清单](https://github.com/doux93/sshd/blob/v0.3.3-beta.3/docs/WINDOWS_LINUX_ACCEPTANCE.md)
