# Windows 客户端连接 Linux 的发布包验收

主要使用场景是 Windows 本地运行 `sshx.exe`，通过浏览器操作 Linux SSH 服务器。

[Verify](https://github.com/doux93/sshd/actions/workflows/verify.yml) 在构建完成后调用 Windows 验收，用同一次运行的 `package-Windows` 分别连接 Ubuntu 22.04 和 24.04。两项都通过后，正式版本与编号测试版才进入发布步骤，发布使用同一次构建的 ZIP。也可以手动运行 [Windows to Linux acceptance](https://github.com/doux93/sshd/actions/workflows/windows-linux.yml)，下载指定 Release 复验。两条路径都会校验 SHA-256 和 VERSION，直接运行包内的 `sshx.exe`，并在结果中记录包来源和哈希。

从 `v0.3.3-beta.1` 起，候选包和按标签复验都会额外检查两跳连接与跳板机删除保护、浏览器编辑与保存冲突、TCP 断开后自动恢复 tmux 标签，共 13 项。从 `v0.3.3-beta.2` 起，每套 Ubuntu 另检查冲突对照和草稿导出、含中文子目录的上传与同名文件保护、强制退出后从工作区选择恢复，共 16 项。从 `v0.3.3-beta.3` 起，每套 Ubuntu 共 19 项，新增同长度文件内容变化后拒绝重试覆盖、ZIP 载荷与中文文件名，以及 125%、150%、175% 三种 Chromium 设备缩放模拟。后者不覆盖实体显示器跨屏切换。从 `v0.3.3-beta.4` 起，每套 Ubuntu 共 20 项，新增 tmux 开启鼠标后按住 Shift 拖选、松开后右键复制，回读 Windows Chromium 剪贴板并核对浏览器没有发出额外终端输入。从 `v0.3.3-beta.5` 起，每套 Ubuntu 共 21 项，新增 SSH 中断并恢复 tmux 后自动聚焦、模拟 Chromium 输入法组合输入和远端 UTF-8 字节核对。此项不覆盖 Windows 系统输入法切换键和实际候选窗口。旧版保留当时支持的检查。

从 `v0.3.3-beta.7` 起，每套 Ubuntu 共 22 项。恢复终端后模拟候选方向键，检查未确认的拼音不会发出。再通过“中文输入”插入一段中英文文本，单独按回车后检查远端读取的 UTF-8 字节。这里运行真实 tmux 和 Shell，浏览器模拟输入法事件。未启动 Codex 服务或调用模型。

2026-11-17 的 [v0.3.2 正式包验收](https://github.com/doux93/sshd/actions/runs/43997156861)中，两个 Ubuntu 版本分别通过全部 10 个阶段。

| 远端系统 | OpenSSH 服务端 | tmux | 结果 | 证据 |
|---|---|---|---|---|
| Ubuntu 22.04 | 1:8.9p1-3ubuntu0.18 | tmux 3.2a | 10/10 通过 | [JSON](evidence/windows-ubuntu-22.04-v0.3.2.json) · [截图](images/windows-ubuntu-22.04-v0.3.2.png) |
| Ubuntu 24.04 | 1:9.6p1-3ubuntu13.20 | tmux 3.4 | 10/10 通过 | [JSON](evidence/windows-ubuntu-24.04-v0.3.2.json) · [截图](images/windows-ubuntu-24.04-v0.3.2.png) |

两组 Windows 包 SHA-256 均为 `d4ab1fba6addf02a0434c39b546930f5e700f82a3c6971a6ece588efdf9909e6`，与 [v0.3.2 Release](https://github.com/doux93/sshd/releases/tag/v0.3.2) 一致。新增验证默认 Ctrl+K 在真实 Bash 中清除待执行内容，而不是打开 AI 助手。浏览器刷新和退出登录的上传保护在 [Windows/Linux 浏览器回归](https://github.com/doux93/sshd/actions/runs/43996693464)中验证。

v0.3.1 的 Ubuntu 22.04 / tmux 3.2a 回放修复仍保留；历史证据见 [0.3.1 结果](evidence/windows-ubuntu-22.04-v0.3.1.json) 和 [0.3.0 失败证据](evidence/windows-ubuntu-22.04-v0.3.0-failure.json)。

## 环境与范围

- 客户端：GitHub 托管 Windows Server 2025，原生 `sshx.exe`、Windows Credential Manager 和 Chromium。
- 服务器：分别在独立测试机内安装 WSL2 Ubuntu 22.04、24.04，运行真实 OpenSSH、internal-sftp 和 tmux。脚本读取 `/etc/os-release` 校验实际发行版，并记录 OpenSSH/tmux 版本。
- 数据：随机临时 Linux 用户、密码、密钥、独立数据库和测试文件，退出时清理；不使用用户服务器或凭据。
- 网络中断：关闭仅转发本次 SSH 流量的 TCP 连接，重新连接后检查原进程；不修改宿主机网络配置。

这是受控环境下的跨系统实测，不能替代用户 Windows 10/11 桌面、实际网络、VPN、跳板机、企业安全软件或具体 Linux 发行版的验收。

## 检查内容

1. 被测包内程序从含中文及空格的 Windows 路径启动；未认证 API 被拒绝。
2. 真实 SSH 主机指纹确认，错误密码拒绝，草稿测试不保存主机或创建终端。
3. 密码经 Windows 凭据库保存后连接 Linux；私钥位于 Windows 中文及空格路径时也能登录。
4. 浏览器键盘输入进入真实 Linux Shell；默认 Ctrl+K 正确传递给 Bash。
5. 浏览器上传 2 MiB 随机二进制文件，中文及空格文件名正确；Linux 文件校验、下载内容校验和重命名一致。
6. SSH TCP 连接中断后，恢复同一 tmux Shell、后台进程、环境变量与目录。
7. 强制结束 Windows 工作台进程，重新启动同一数据库，再读取 Windows 保存的密码恢复原终端；旧工作台 Token 失效。
8. 浏览器能找回恢复后的终端，并保存实际界面截图。
9. 结束远端终端需要显式确认，确认后实际 tmux 会话消失；删除测试主机与文件。

两个 Ubuntu 版本分别运行，不因其中一个失败而跳过另一个。结果见各自 `windows-linux-acceptance-Ubuntu-22.04` / `windows-linux-acceptance-Ubuntu-24.04` 附件中的 `results.json` 和 `windows-linux-recovery.png`。只有 `success: true` 才代表完整检查通过；失败时保留此前通过的项目及失败原因。实际运行结论另记入 [验证记录](VALIDATION.md)。

## 复现

在 Actions 中选择上述工作流，点击 Run workflow，填写已发布标签，例如 `v0.3.3-beta.7`（默认 `v0.3.2`）。脚本仅允许在临时 GitHub Windows runner 中执行，避免修改个人 WSL 环境。它会创建临时 Linux 用户并启动隔离 SSH 服务。

## Windows 10/11 桌面候选包验收

在平时使用的 Windows 电脑上解压候选 ZIP，用 `Get-FileHash .\sshx-Windows-amd64.zip -Algorithm SHA256` 核对配套的 `.sha256`。从包内运行 `.\sshx.exe --version`，记录版本、提交、Windows 版本和浏览器。用专用测试主机和独立的 `--data` 文件检查下列场景。

| 场景 | 通过条件 |
|---|---|
| 托盘 | 关闭工作台网页后单击托盘图标重开，重复启动同一配置能重开工作台，确认退出后图标消失，重新启动可正常连接。 |
| 日常输入 | 用常用浏览器和中文输入法编辑主机名称，在终端输入、选词和粘贴中文。确认显示及远端回显完整，每次回车只提交一次。 |
| 睡眠与网络切换 | 开启 tmux 保活，在远端测试终端记录 `echo $$` 并启动持续任务。让 Windows 睡眠后唤醒，再通过日常网络或 VPN 重新接入。确认 shell PID 一致、任务仍有输出。 |
| 凭据与重启 | 用日常采用的密码、私钥或 ssh-agent 连接。关闭并重新启动 `sshx.exe`，使用同一测试数据库重新打开工作台，确认保存的凭据及主机指纹仍可用，用旧启动令牌请求受保护 API 时返回 401。 |
| SFTP | 上传一个带中文和空格文件名的测试文件并下载，比对原件和下载件的 SHA-256。覆盖已有测试文件时中断传输，检查旧文件内容完整，再重试并核对新文件。 |

记录每项的通过、失败或未测。失败时附版本、操作步骤和实际结果。长期运行另记起止时间、断线次数及恢复结果。

## 多会话压力测试

浏览器回归会用独立测试服务建立 20 个同时在线的 SSH 会话，检查每条通道的回显和清理。使用仓库测试夹具，只收发测试标记，不接入个人主机。

需要延长测试时，先按 README 构建测试二进制并安装浏览器。在 PowerShell 中执行以下命令，示例使用 50 个会话运行 5 分钟。

```powershell
$env:SSHX_SOAK_SECONDS = '300'
try { npm --prefix web run test:e2e -- --project=desktop session-load } finally { Remove-Item Env:SSHX_SOAK_SECONDS }
```

日志会输出轮数、收取字节和持续时间。短时测试不能证明长期内存稳定性。进行 24 小时测试时可将秒数设为 86400，另行记录工作台进程内存、句柄和 CPU 趋势。
