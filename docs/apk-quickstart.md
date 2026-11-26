# Connection 0.5.2 APK 快速试用

## 安装包

- [Connection-0.5.2-debug.apk](../artifacts/Connection-0.5.2-debug.apk)：**0.5.2，versionCode 7**，包名 `app.connection.terminal`；[Connection-debug.apk](../artifacts/Connection-debug.apk) 是同一安装包。
- Android 8.0 / API 26 及以上，Android System WebView 保持更新。
- 本包供个人体验，已完成编译、签名、ZIP 对齐和包内资源校验，并已通过 USB 安装到当前连接的手机。真机验证范围见[验证记录](verification.md)。
- [SHA-256](../artifacts/Connection-debug.apk.sha256) · [构建记录](../artifacts/android-build.json)。
- 编辑器、Markdown/公式和 PDF 组件内置，不从 CDN 加载界面资源。

## 电脑端

1. 保持 Tailscale 连接。当前工作区依赖和前端资源已准备好，不用重复安装。
2. 已运行 0.4 工作台 Agent 时，本次 APK 可以直接连接，不必立即重启电脑端。
3. 首次启动或以后更新进程时，双击 `Start-Windows.cmd`，显示 **Connection v0.5.2**。若旧 Agent 尚在运行，先保存或结束任务再停止它；重启会结束原 Shell 和运行/编译任务。
4. 沿用原 HTTPS 根地址、密码和设备授权，保留 `.connection-data`。无需重新配置 Tailscale 或密码。
5. Python 运行需要电脑解释器；LaTeX 编译需要 TeX Live/MiKTeX、latexmk、相应引擎和 Perl。文件编辑与 Markdown 预览不依赖这些工具。

全新电脑请先按 [Windows 说明](windows.md) 安装依赖并设置密码。

## 手机端

1. 将本次 APK 传到手机，用文件管理器打开安装。它复用原调试签名，可覆盖安装本项目旧版。
2. 不要先卸载或清除应用数据，以保留身份、设置和草稿。
3. 打开 Tailscale，再打开 Connection。已有登录可继续使用；如需登录，填写原 HTTPS 根地址、设备名称和电脑端密码。
4. 菜单 → **打开项目文件夹** → 逐层选择目录 → **使用此文件夹**，进入工作台。
5. 竖屏使用底部 **文件 / 编辑 / 预览 / 终端**；平板横屏使用 VS Code 风格左侧文件树与活动栏。编辑器下方可开嵌入式终端；**独立终端** 保留全屏会话界面，彼此可切换。
6. 文件页上方直接点 **新建文件 / 新建文件夹**，创建位置为当前目录。右上 **更多 → 项目终端** 可创建项目 Shell。
7. 用 Codex、Claude 等全屏终端程序时点终端 **TUI**，启用 80 列、直接键盘输入和原始 ANSI 配色；退出后会恢复此前的输入及行宽设置。程序须安装在电脑端。

APK 不含登录密码。App 与 Chrome/PWA 使用各自的设备身份，需分别登录一次。改密并重启 Agent 后，原设备需重新登录。

## 第一轮体验

打开本项目的 `examples/mobile-workbench`：

1. 打开 `demo.py`，编辑中文 → 保存 → 运行，查看输出。
2. 打开 `README.md` → 预览，查看公式和排版，切换深/浅色。
3. 打开 `main.tex` → 运行/编译 → 打开 PDF，翻到第二页。
4. 新建 `notes.md`，尝试查找替换、换行、字号及中文键盘。
5. 断开后继续写草稿，重连并保存；电脑同时改动文件时，合并两端内容后再保存。
6. 在项目终端执行 `ls`，检查完整文件名、中文输入和断线恢复。

## 遇到问题

| 现象 | 处理 |
|---|---|
| 仍是旧布局 | 检查已覆盖安装 0.5.2 APK；电脑 Agent 需有 0.4 或更新工作台接口 |
| 无法连接 | 用手机 Chrome 打开同一 HTTPS 地址，检查 Tailscale、Agent 和电脑睡眠 |
| 换网络后一直重连 | 先查看 Tailscale 是否连通；给 Tailscale 开启后台运行/不受电池优化限制。隧道恢复后 Connection 自动连接，不用重新登录 |
| 证书错误 | 使用 Tailscale Serve 的 HTTPS 域名，App 不跳过证书检查 |
| 提示电脑端旧版 | 保存任务后重启 Agent；覆盖安装 APK 不会更新旧进程 |
| 找不到 Python/latexmk | 查看“编辑 → 更多 → 解释器与编译设置”；安装后重启 Agent 继承 PATH |
| 保存冲突 | 对照磁盘内容合并草稿，采用后再次保存 |
| 签名冲突 | 使用原 `.tools/android-signing/debug.keystore` 构建；卸载会丢失身份和草稿 |
| 键盘遮挡或 WebView 异常 | 记录手机型号、系统/WebView 版本、输入法、触发步骤并截图 |

完整说明：[工作台指南](workbench.md) · [安卓说明](android.md) · [Windows 说明](windows.md) · [验证记录](verification.md)。
