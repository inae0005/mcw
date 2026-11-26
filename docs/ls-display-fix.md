# 0.3.1：手机 ls 文件列表修复

## 原因

已在 Windows PowerShell 实际复现：终端为 40–50 列时，`ls`（`Get-ChildItem` 的别名）的默认表格保留 Mode、LastWriteTime 等靠前的列，最后的 Name 列可能完全消失。文件仍然被枚举，只是名字没有进入终端输出；纯文本阅读或网页换行不能补回没有生成的内容。

## 修改

0.3.1 Windows Agent 创建的 PowerShell 会话在终端不足 80 列时，将最终显示的文件/目录对象改为两行式列表：

```text
src/
  d-----  2026-11-02 10:30
中文项目说明文档.txt
  -a----  2026-11-02 10:31  128 B
```

名称单独显示，长名称按终端宽度换行，不添加省略号。目录后加 `/`；下一行保留 Mode、修改时间，文件还显示字节数。按父目录分组，递归结果仍能区分所在目录。80 列及以上保留 PowerShell 原有表格。

修复只作用于 Connection 会话的最终输出阶段：`ls` 仍指向 `Get-ChildItem`，`-File`、`-Filter`、`-Recurse`、赋值、对象属性与管道不变。显式使用 `Format-Table` 或 `Format-List` 时尊重该格式。没有修改系统 PowerShell 配置、用户 profile 或执行策略。

## 如何生效

1. 保存或结束现有终端任务。
2. 停止旧 Windows Agent，再运行 `Start-Windows.cmd`，确认版本 **0.3.1**。
3. 手机重新连接，新建 PowerShell 会话，再执行 `ls`。

重启 Agent 会结束旧 Shell；不要删除 `.connection-data`。固定密码、Tailscale 和手机设置保持原有配置。**本次只更新电脑端，现有 0.3.0 APK 可以继续使用，无需重新安装。**

暂时不方便重启时，旧会话可以先执行下面的命令，只列完整名称：

```powershell
ls -Name
```

需要包含隐藏项时使用 `ls -Force -Name`；新版 `ls` 也仍需要 `-Force` 才会按 PowerShell 规则显示隐藏项。

## 验证

- 真实 Windows PowerShell/ConPTY：20、40、50、80、120 列下检查普通文件、目录、中文名、空格/单引号及长名称。
- 检查超过一屏的文件列表，筛选数量、递归数量、原始 FileInfo 对象、`ls` 别名和显式 `Format-List`。
- 390×844 手机视口浏览器连接真实 PowerShell，执行 `ls`；截图位于 `artifacts/mobile-ls.png`。
- 本机使用 Windows PowerShell 5.1；未进行 PowerShell 7 或安卓真机验证。
