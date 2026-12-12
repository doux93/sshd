# sshx 0.3.3-beta.1

这是面向 Windows 日常使用的公开测试版。稳定版仍为 [v0.3.2](https://github.com/doux93/sshd/releases/tag/v0.3.2)。

## Windows 快速试用

1. 下载 `sshx-Windows-amd64.zip` 和同名的 `.sha256` 文件。在 PowerShell 中运行 `Get-FileHash .\sshx-Windows-amd64.zip -Algorithm SHA256` 核对校验值。
2. 退出正在运行的旧版，备份配置数据库。解压到新目录，双击 `sshx.exe` 即可打开工作台。程序未做 Windows 代码签名。
3. 试用时可在该目录运行 `.\sshx.exe --data .\beta.db`，使用独立配置数据库。正常升级保留原有数据库和系统凭据。回退时先退出测试版，再使用备份和原程序。

## 本次更新

- Windows 本地模式默认常驻托盘。单击图标或重新启动可打开工作台，右键可退出。使用 `--tray=false` 可关闭托盘。
- 测试连接显示每一跳的耗时与失败位置。导入 OpenSSH 配置前可预览和去重，删除跳板机时会检查引用。
- 在“会话库”勾选“断线后自动恢复保活终端”，已打开的 tmux 会话断线时最多自动重试三次。默认关闭，远端需要已安装 tmux。
- 在文件面板点 **Aa**，编辑不超过 512 KiB 的 UTF-8 普通文本。支持 Ctrl+S、同目录备份和内容冲突提示。重要文件建议先备份，替换保存可能改变所有者和 ACL。
- 终端支持 Ctrl+Shift+F 搜索。改进文件筛选、键盘导航、弹窗焦点及小屏布局。

## 测试范围

发布前在 Windows 与 Linux 上构建并运行回归测试，用同一份 Windows 包连接 WSL2 Ubuntu 22.04 和 24.04，验证跳板路径、SFTP 编辑冲突及 tmux 断线恢复。Windows 10/11 实体桌面的托盘显示、睡眠唤醒、网络切换与长时间运行仍需试用反馈。

[快速开始](https://github.com/doux93/sshd/blob/v0.3.3-beta.1/docs/QUICKSTART.md) · [桌面测试清单](https://github.com/doux93/sshd/blob/v0.3.3-beta.1/docs/WINDOWS_LINUX_ACCEPTANCE.md)
