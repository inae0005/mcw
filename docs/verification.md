# 0.5.2 验证记录

日期：2026-11-26。电脑：Windows x64、Node.js 22.22.1、独立配置的 Chrome、JDK 17.0.20.1、SDK 35 / Build-Tools 35.0.0。手机：USB 连接的 PKC110，系统报告 Android 17，WebView 视口 360×736，DPR 3。

电脑自动化使用独立端口、授权目录和项目。真机使用手机已保存的设备身份，在 `artifacts/device-workbench-*` 内新建测试文件，仅操作名为 `Connection 0.5 USB test` 的测试终端。没有重启日常 Agent，也没有读取或修改 `.connection-data`、密码或授权 ACL。

## 自动化回归

| 检查 | 结果 |
|---|---|
| 核心/集成 | 42 / 42 通过，含认证、文件、编码、保存冲突、真实窄屏 PowerShell |
| JavaScript 语法与资源 | 51 个文件通过 |
| 前端构建 | esbuild-wasm 构建成功，沿用 Windows 原生随机源预初始化修复 |
| ANSI 输出 | 16/256 色、真彩色、重置、标题/链接控制串过滤、回车进度输出通过；不把日志作为 HTML 执行 |
| 断网输入恢复 | 重现新连接已附加、旧连接尚未释放输入权；释放后恢复原会话，命令只发送一次 |
| 终端浏览器 | 320px、横向触摸、完整长行、主题、键盘压缩、只读尺寸保护、刷新/重连通过 |
| PowerShell 输入 | 中文组合输入模拟、编辑框发送、可选直接输入、完整 ls 名称通过，无测试生成的 NaN |
| 工作台浏览器 | 中文编辑保存、创建/重命名/回收、搜索、主题、320px、断线草稿及合并保护通过 |
| 键盘空间 | 390×380 压缩视口下编辑区域 232.5px，无整页横向溢出 |
| 运行与预览 | 真实 Python、Markdown/KaTeX、PDF 翻页、真实 latexmk + XeLaTeX 编译并打开 PDF 通过 |

完整流程见 [workbench-browser-results.json](../artifacts/workbench-browser-results.json)。浏览器检查同时验证未捕获异常、模块加载与 CSP。LaTeX 浏览器测试在测试进程的 PATH 中优先使用现有 TeX Live 2025；没有改系统 PATH 或日常 Agent 环境。PATH 中另一个 MiKTeX 的 latexmk 曾因找不到 Perl 失败，测试通过不代表日常 Agent 已自动切换工具链。

## 安卓真机

通过 ADB 覆盖安装后，原 Keystore 身份自动连接。实测包括：在子目录新建文件夹/文件、中文保存、目录位置保留、两种主题与等宽字体、ANSI 彩色输出、编辑/输出上下分栏、面板收起、PowerShell 执行新命令、实际软键盘布局、明确的 ESC 控制字符标记、Markdown 公式、WebView PDF Worker 和两页 PDF 翻页。

结果：[android-workbench-results.json](../artifacts/android-workbench-results.json)。横屏实测视口为 752×304dp：活动栏 48dp、文件树 230dp、编辑区 474dp；TUI 直输固定 80 列并保留 ANSI 真彩色。以下是 **ADB 真机截图**：

- [资源管理器·深色](../artifacts/device-files-dark.png) · [浅色](../artifacts/device-files-light.png)
- [编辑与输出·深色](../artifacts/device-editor-output-dark.png) · [浅色](../artifacts/device-editor-output-light.png)
- [实际软键盘](../artifacts/device-editor-keyboard.png) · [内置终端](../artifacts/device-integrated-terminal.png) · [TUI 直输](../artifacts/device-tui-input-mode.png)
- [控制字符标记](../artifacts/device-control-characters.png) · [Markdown](../artifacts/device-markdown.png) · [PDF](../artifacts/device-pdf.png) · [平板横屏工作台](../artifacts/device-workbench-tablet-landscape.png)

## 实际网络变化

测试通过新生成的远程命令返回值确认可用，没有仅凭“已连接”文字判断。

| 场景 | 结果 | 本次耗时 |
|---|---|---|
| 关闭 Wi-Fi，使用移动数据 | 新命令成功返回 | 约 9.9 秒 |
| 从移动数据回到 Wi-Fi | 原终端继续执行 | 约 4.9 秒 |
| 两种网络全部关闭后恢复 | 自动连接并恢复原会话输入，无需登录 | 约 14.4 秒 |

耗时包括等待网络变化、检查及命令确认，是单次观测值。三项使用同一会话，收到 7 次原生网络变化通知。测试结束后两种网络均恢复到初始开启状态。记录：[android-network-results.json](../artifacts/android-network-results.json)。

测试发现并处理了两个问题：

1. 新连接早于旧连接释放输入权，导致已连接但只读。客户端现在记住断线前拥有的会话，等旧连接释放后重新附加；不会强抢另一个在线设备的输入权，也不重发未确认输入。浏览器有确定性回归测试。
2. 完全断网后，手机 Tailscale 曾没有恢复隧道，系统 ping 也无法解析电脑域名或连接电脑 Tailscale IP。打开 Tailscale 后恢复；本次通过 ADB 将 **Tailscale 加入系统电池优化豁免**，之后三项测试通过。该设置可以在手机电池优化中撤销；它不是 APK 自动修改的设置。

APK 监听实际 Wi-Fi/移动网络变化，而非只监听可能一直存在的 VPN 默认网络。应用采用单实例 Activity，重复打开不会创建多个争用终端的 WebView。

结果确认当前手机和网络条件下的短时恢复。电脑仍需唤醒，Agent 与两端 Tailscale 需运行；尚未覆盖整夜息屏、全部厂商省电策略、强制停止 VPN、不同中继/漫游网络。

## 安装包核验

- [Connection-0.5.2-debug.apk](../artifacts/Connection-0.5.2-debug.apk) 与 [Connection-debug.apk](../artifacts/Connection-debug.apk) 内容相同。
- 包名 `app.connection.terminal`，0.5.2 / versionCode 7，min API 26，target/compile API 35。
- AAPT2 → javac → D8 → zipalign → apksigner 离线构建；v2/v3 签名、ZIP 对齐及全部 **288 个资源**摘要通过。
- 复用调试证书，SHA-256：`d98077213d45441aa1b3ded3eaa0c433abdb346d073077658f94a08f65f242eb`。
- 手机已安装 `base.apk` 的 SHA-256 与交付文件对比见 [android-installed.json](../artifacts/android-installed.json)；构建摘要见 [android-build.json](../artifacts/android-build.json) 和 [校验文件](../artifacts/Connection-debug.apk.sha256)。
- 综合状态：[workbench-status.json](../artifacts/workbench-status.json)。

## 复现

```powershell
.\.tools\node\node.exe scripts/build-web.mjs
.\.tools\node\node.exe scripts/check.mjs
.\.tools\node\node.exe --test --test-concurrency=1 tests/*.test.mjs
.\.tools\node\node.exe tests/browser-smoke.mjs
.\.tools\node\node.exe tests/browser-input.mjs
# 需要 PATH 中可用的 latexmk、XeLaTeX 与 Perl
.\.tools\node\node.exe tests/browser-workbench.mjs
```

USB 测试前提与操作见[开发说明](development.md)。网络测试会切换手机 Wi-Fi/移动数据，仅用于已授权调试的手机。

尚未在另一台干净 Windows 完整安装，未运行本版 Gradle lintDebug，未穷尽实际中文输入法候选交互。旧 android-lint 和 workbench-tools-results.json 属于历史记录，不能代替本次验收；原始 NaN 症状的唯一根因仍未在真机重现确认。
