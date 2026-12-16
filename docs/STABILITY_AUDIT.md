# Windows 日常使用稳定性排查 · 0.3.3-beta.6

本轮以 0.3.3-beta.5 为基线，集中检查操作还没结束时用户切换任务的情况。优先核对实际发送的内容、接收会话和文件目标。没有修改数据库结构、凭据存储或 SSH 认证流程。

## 发现与回归

| 场景 | 旧版表现 | 本版验收条件 |
|---|---|---|
| 右键粘贴后打开搜索，或继续打字 | 延迟返回的剪贴板内容仍会发往终端 | 搜索框保有焦点，终端只收到主动输入。回到终端后旧粘贴仍然失效，新粘贴正常 |
| 手动恢复 tmux 时切到另一标签或关闭原标签 | 恢复结果可能抢走当前焦点 | 只替换仍打开的原标签，保留固定状态，不重新打开已关闭的视图 |
| 打开上级目录遇到临时错误 | “重试”刷新了原目录 | 再次请求失败的目标，成功后可后退至原目录 |
| 检查同名文件时切走又返回 | 旧的覆盖询问仍会弹出 | 丢弃旧请求结果，要求重新选择。原有内容校验仍然生效 |
| 取消传输后立即重试 | 上一次请求还在收尾，点击被忽略 | 先排队，再串行发送，避免两个请求同时写同一文件 |
| 长期连续上传 | 成功记录随上传次数增长 | 仅保留最近 100 条成功记录，失败文件仍可重试 |

另核对了混合换行文本。服务端会拒绝编辑，界面显示原因并禁用保存。删除和重命名提示现在包含主机与完整路径。

## 可重复检查

- [分屏与中文输入](../web/e2e/ime-reconnect.spec.ts)打开三个标签，切换分屏并手动重连一次 SSH。随后交替调整窗口大小和输入窗格，在拼音未确认时断开工作台 WebSocket。恢复后逐轮比对发送的中文和通道对应的会话，再核对对话框草稿与焦点。
- [文件与剪贴板](../web/e2e/stability.spec.ts)控制剪贴板和文件校验的返回顺序，并模拟一次目录读取失败。[恢复测试](../web/tests/auto-resume.test.cjs)与[队列测试](../web/tests/transfers.test.cjs)检查延迟完成和立即重试。
- [多会话负载](../web/e2e/session-load.spec.ts)逐通道发送不同标记，检查串流、缺失和异常关闭，最后删除测试会话并确认列表为空。使用仓库测试服务，不连接个人主机。
- [完整流水线](../.github/workflows/verify.yml)覆盖 Go 静态检查、Linux 竞态测试、Windows 原生凭据测试、前端单元和浏览器验收、打包与校验。Windows ZIP 还要通过 [WSL2 两版 Ubuntu 验收](WINDOWS_LINUX_ACCEPTANCE.md)。每个版本的实际结果以 [GitHub Actions](https://github.com/doux93/sshd/actions/workflows/verify.yml) 对应提交为准。

按 Verify 构建前端、应用和测试服务并安装 Chromium 后，在仓库根目录的 PowerShell 中加跑以下两项。常规回归默认运行 4 轮分屏重连和 20 个并发会话。

```powershell
try {
  $env:SSHX_STABILITY_ROUNDS = "180"
  npm --prefix web run test:e2e -- --project=desktop -g "split sessions keep"
  if ($LASTEXITCODE) { throw "分屏重连测试失败" }
  $env:SSHX_SOAK_SECONDS = "480"
  npm --prefix web run test:e2e -- --project=desktop session-load.spec
  if ($LASTEXITCODE) { throw "多会话测试失败" }
} finally {
  Remove-Item Env:SSHX_STABILITY_ROUNDS, Env:SSHX_SOAK_SECONDS -ErrorAction SilentlyContinue
}
```

## 仍需实机确认

| 环境 | 检查点 |
|---|---|
| Windows 10/11 实体桌面、微软拼音或第三方输入法 | 断线后立即切换中英文，检查候选窗、首次选字、重复上屏及快捷键 |
| 笔记本睡眠、Wi-Fi 与 VPN 切换 | 检查连接提示、未确认输入、恢复后目标会话和文件队列 |
| 多屏不同 DPI、托盘、长时间运行 | 跨屏菜单位置，最小化后重新打开，持续工作一个班次的内存和连接稳定性 |

Chromium 组合输入可以验证网页收到的输入事件。实体输入法切换键和候选窗口由操作系统控制。短时并发与反复断线测试不能证明全天运行稳定。
