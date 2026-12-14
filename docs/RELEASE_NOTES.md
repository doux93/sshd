# sshx 0.3.3-beta.2

这是面向 Windows 日常使用的公开测试版。稳定版仍为 [v0.3.2](https://github.com/doux93/sshd/releases/tag/v0.3.2)。

## Windows 快速试用

1. 下载 `sshx-Windows-amd64.zip` 和同名的 `.sha256` 文件。在 PowerShell 中运行 `Get-FileHash .\sshx-Windows-amd64.zip -Algorithm SHA256` 核对校验值。
2. 退出正在运行的旧版，备份配置数据库。解压到新目录，双击 `sshx.exe` 即可打开工作台。程序未做 Windows 代码签名。
3. 试用时可在该目录运行 `.\sshx.exe --data .\beta2.db`，使用独立配置数据库。正常升级保留原有数据库和系统凭据。回退时先退出测试版，再使用备份和原程序。

## 相比 Beta 1

- 首页可直接找回后台终端。单击在线主机切换标签。优化深浅色主题、窄窗口布局和文件列表，粘贴多行内容前可核对主机和换行位置。
- 本地模式支持从首页或会话库勾选并恢复一组 tmux 终端，恢复顺序和焦点。自动恢复仍需手动开启，浏览器报告离线时会等待联网。
- “上传文件夹”保留目录层级并拒绝合并已有目录。空目录会跳过，最多 32 层、100 个文件。支持暂停后续任务及保活终端恢复后的手动重试，不支持按字节续传。
- 文件旁的铅笔图标打开 UTF-8 文本编辑器（最大 512 KiB）。冲突时可对照远端、跳到首处差异、下载草稿。更新基准后仍需再次保存。重要文件请先备份，替换保存可能改变所有者和 ACL。

## 测试范围

发布前在 Windows 与 Linux 上构建并运行回归测试，用同一份 Windows 包连接 WSL2 Ubuntu 22.04 和 24.04，验证跳板路径、SFTP 编辑冲突及 tmux 断线恢复。Windows 10/11 实体桌面的托盘显示、睡眠唤醒、网络切换与长时间运行仍需试用反馈。

[快速开始](https://github.com/doux93/sshd/blob/v0.3.3-beta.2/docs/QUICKSTART.md) · [桌面测试清单](https://github.com/doux93/sshd/blob/v0.3.3-beta.2/docs/WINDOWS_LINUX_ACCEPTANCE.md)
