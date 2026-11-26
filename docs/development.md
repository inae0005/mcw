# 开发与构建

## 技术实现

- Windows 服务：Node.js 原生 ESM JavaScript，无需前置 TypeScript 编译步骤。
- 终端：node-pty + Windows ConPTY；每个原生终端运行在独立 Node 子进程中，避免原生句柄生命周期影响主服务退出。
- 终端状态：`@xterm/headless` 和 `@xterm/addon-serialize`，所有屏幕更新与快照操作顺序执行。
- 通信：HTTP JSON 认证接口 + WebSocket 终端协议；默认回环监听，由 Tailscale Serve 提供外部 HTTPS/WSS。
- 网页：HTML/CSS/JavaScript + xterm.js + CodeMirror 6；Markdown/KaTeX/PDF.js 本地预览，无 CDN。编辑器与预览组件由 esbuild-wasm 在构建时打包，运行不需要开发服务器。
- Android：Java Activity + 本地 WebView 资源 + Android Keystore，避免把私钥交给页面。

Windows 端使用原生 ESM，安卓端使用轻量系统 WebView 容器，没有引入 TypeScript 构建链或 Compose。0.2 打包时将原 Kotlin Activity 等效转换为 Java，取消 Kotlin 插件与运行库依赖，保持桥接方法、认证格式与界面资源一致，允许在没有 Gradle 下载权限时直接用本地 SDK 构建。

## 安装开发依赖

安装 Node.js 至少 22.13（建议 Windows x64，当前验证为 22.22.1），在项目根目录运行：

```powershell
npm ci
npm run build:web
npm run check
npm test
npm start
```

当前工作区离线验证所用 Node 运行时位于 `.tools/node/node.exe`。如果 PATH 没有 `node`，可直接执行：

```powershell
.\.tools\node\node.exe scripts/check.mjs
.\.tools\node\node.exe --test --test-concurrency=1 tests/auth.test.mjs tests/cli.test.mjs tests/sessions.test.mjs tests/server.test.mjs tests/folders.test.mjs tests/password.test.mjs tests/input.test.mjs tests/powershell-listing.test.mjs
.\.tools\node\node.exe tests/windows-pty.mjs
.\.tools\node\node.exe agent/main.mjs start
```

如果 node-pty 没有适配当前 Node/架构的预构建模块，npm 安装可能需要 Visual Studio Build Tools 的“使用 C++ 的桌面开发”、Windows SDK 和 Python。优先使用本次验证的 Windows x64 + Node 22。不要使用 `--ignore-scripts`，原生模块需要安装脚本准备。

`package.json` 与真实 `package-lock.json` 固定本次依赖，其中终端组件包含预发布版本。0.4 新增依赖已由用户在普通 Windows 会话安装，当前本地构建与测试通过；尚未在另一台干净 Windows 电脑完整复现。首次安装可运行 `Install-Dependencies.cmd`，它执行依赖安装、前端构建和语法检查。已有可用 node-pty 的旧工作区升级可用 `Install-Workbench.cmd`，它按锁定版本安装前端依赖并保留原生模块安装状态；不应用作跳过原生依赖准备的全新安装捷径。

## 目录

```text
agent/
  auth.mjs          设备身份、密码登录、挑战签名、短期连接凭证
  password.mjs      scrypt 密码校验、限流、配置导入
  powershell-startup.mjs  会话内的窄屏文件列表显示，不改 ls 或对象管道
  sessions.mjs      会话、终端屏幕、输入权、流控
  folders.mjs       认证后的只读目录枚举、盘符、筛选、分页
  pty-process.mjs   原生终端工作进程管理
  pty-worker.mjs    ConPTY 的实际运行进程
  server.mjs        HTTP、静态资源、WebSocket、授权检查
  main.mjs          命令行入口
web/                手机/电脑共用界面与 PWA
  display.js        主题、尺寸测量、视口与触摸平移、文本提取
  folders.js        文件夹选择器与本地最近目录
  input.js          命令发送序列与无效协议输入保护
android/            Java Android 工程（Gradle 配置使用 Kotlin DSL）
scripts/            Windows 启动、配置、构建与检查
tests/              单元、协议、浏览器、真实 ConPTY 测试
docs/               两端说明、架构和验证记录
licenses/           第三方许可证副本
artifacts/          测试截图、构建输出（不进入 Git）
.connection-data/   设备授权和本地配置（不进入 Git）
.connection-setup/  本次待导入的密码校验配置（不进入 Git）
.tools/             当前工作区的本地运行/构建工具（不进入 Git）
```

## 测试

```powershell
npm run check
npm test
npm run test:pty
npm run test:browser
npm run test:input
```

- `test`：使用真实 HTTP/WebSocket、真实签名与可控伪终端验证核心协议。
- `test:pty`：Windows 上运行真实 PowerShell 与 CMD，验证网络断开后进程状态、输出恢复、尺寸调整、Ctrl+C 和退出。
- `test:browser`：启动独立无界面 Chromium 配置目录，通过 DevTools 协议验证界面流程，并在 `artifacts/` 输出截图。
- `test:input`：使用真实 Windows ConPTY/PowerShell 与手机视口 Chrome，模拟普通输入及中文 composition；验证未确认候选词不会发送、命令只发送一次、直接输入仍可使用。这不是 Android WebView 真机输入法测试。
- `powershell-listing.test.mjs`：真实 PowerShell 在 20/40/50/80/120 列下列出超过一屏的文件，检查中文及长名称、筛选、递归、原始对象和显式格式；Windows 外跳过。

核心测试包含真实窄屏文件列表回归。真实 PTY 测试使用临时 PSReadLine 路径并关闭历史保存，不读取或写入个人命令历史。0.5.2 更新响应式工作台布局和 TUI 输入模式，不增加运行依赖。

0.2 浏览器检查覆盖手机 320px 窄屏、390×380 压缩视口、触屏横屏、深浅主题和刷新持久化、横向触摸滑动、只读多端尺寸、完整中文长行、文件夹导航与 cwd、错误恢复和最近目录。压缩视口不是实际安卓 IME 测试。测试使用独立服务端口与授权目录，不停止用户正在运行的 Agent。

0.3 核心测试增加固定密码、错误密码、限流、身份复用、改密后失效、一次性配置导入及真实 HTTP 登录，合计 29 项。界面测试改用密码登录，确认不会把密码写入 localStorage。原始 `NaN` 现象没有在模拟环境复现，不以测试通过宣称已定位唯一原因。

图标由 `node scripts/generate-icons.mjs` 从现有终端标记的几何形状生成，未新增图片处理依赖。

浏览器测试自动查找 Chrome 或 Edge，也可设置 `CONNECTION_TEST_BROWSER` 为浏览器可执行文件路径。测试使用独立配置目录，不读取个人浏览器数据。为兼容受限测试环境，无界面测试启动参数包含 `--no-sandbox`，只访问本地测试服务；产品自身不会以这个参数启动用户浏览器。

## Android 构建

### 0.5 真机调试

本次使用 USB 授权设备，ADB 转发 WebView 调试端口到 `127.0.0.1:9223`。重新安装后 WebView 进程号会变化，需要重新设置转发。查找方式：

```powershell
$adb = Join-Path $env:LOCALAPPDATA 'Android\Sdk\platform-tools\adb.exe'
& $adb devices
& $adb shell cat /proc/net/unix | Select-String webview_devtools
# 把下行的 PID 换成上一步显示的数字
& $adb forward tcp:9223 localabstract:webview_devtools_remote_PID
```

`tests/android-control.mjs` 从标准输入接收 JSON 的 `expression` 字段，检查 APK 页面；手机截图采用 ADB screencap 的原始字节，避免 PowerShell 文本重定向损坏 PNG。`tests/android-workbench.mjs` 在 artifacts 新建独立项目，检查文件、编辑、主题、输出、Markdown 和 PDF；仅操作名为 `Connection 0.5 USB test` 的测试会话。运行前确保用户草稿已保存。脚本头部的 ADB 路径和设备序列号需按实际设备调整。

`tests/android-network.mjs` 会实际开关 Wi-Fi/移动数据，要求两者初始已启用、上述测试终端有输入权；finally 中恢复初始无线状态。它用新命令返回验证同一会话，输出 android-network-results.json。仅在已获用户授权的手机上执行，不自动更改 VPN 或电池策略。

本次发现 VPN 默认网络可一直存在，因此 MainActivity 监听具有 Internet 能力的非 VPN 网络。前端检查心跳并恢复旧会话输入；input.test.mjs 和 browser-smoke.mjs 覆盖旧连接迟到释放输入权的竞争情况。代码不使用强制 claim 自动接管其他在线设备，也不重放命令。

Gradle 工具版本为 AGP 8.7.3、Gradle 8.9；compile/target SDK 35、min SDK 26、Java 17 字节码，使用 JDK 17 或 21。当前 App 没有外部 Android 库依赖。

本次已验证的离线构建不依赖 Gradle，使用 SDK Build-Tools 35.0.0 的 AAPT2、D8、zipalign、apksigner 与 JDK javac/keytool：

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\Build-AndroidOffline.ps1 -JdkHome '你的 JDK 目录' -SdkRoot '你的 Android SDK 目录'
```

输出 `artifacts/Connection-debug.apk`、`.sha256` 与 `android-build.json`。签名保存在 `.tools/android-signing/debug.keystore`，需要保留以便后续覆盖安装；Gradle 检测到它时会复用。离线脚本从 `app/build.gradle.kts` 读取包名、版本和 SDK 数值，只支持当前 Java/系统 API 工程。它不执行 Gradle lint、单元测试或发行混淆；添加外部依赖后需使用 Gradle。实际执行记录见 [验证记录](verification.md)。

`artifacts/android-lint.html` 是 0.3 基线的 standalone lint 报告（0 个错误、2 条建议）；它不是 0.5 的新增验证结果。当前 0.5 完成 Java/资源编译、APK 校验、浏览器流程及 USB 真机测试，未执行 Gradle `lintDebug`。

常规 Gradle 构建：

```powershell
.\Build-Android.cmd
```

构建脚本先检查 SDK 与 JDK，然后下载 Gradle 官方分发并比对官方 SHA-256。Gradle 下载与缓存均放在项目 `.tools/` 内。

如果已在 PATH 安装 Gradle 8.9，可执行：

```powershell
npm run android:assets
gradle -p android assembleDebug
```

`preBuild` 也会自动同步前端资源。安装包内 xterm.js 与服务端来自同一个依赖目录，避免终端版本不一致。修改前端后需重新构建 APK；网页版本刷新即可获取更新。

## 配置与部署

默认数据目录是项目内 `.connection-data`。可使用 `--data-dir` 或 `CONNECTION_DATA_DIR` 指向其他目录；管理命令必须使用同一个目录。

```powershell
node agent/main.mjs start --port 4318 --public-url https://pc.example.ts.net
node agent/main.mjs devices
node agent/main.mjs revoke --device-id 设备ID
node agent/main.mjs stop
```

`runtime.json` 中含本机管理密钥，不得返回给网页或进入版本控制。`devices.json` 保存服务端 ID、授权设备公钥和撤销状态。服务端设备 ID 必须稳定，不能在更新时删除数据目录。

交互设置密码用 `Set-Password.cmd`（隐藏输入）；CLI `node agent/main.mjs set-password` 从标准输入读取一行密码，不接受密码参数。自定义目录加 `--data-dir 路径`。`password.json` 仅保存 scrypt 校验值；密码修改需要重启 Agent。不要把真实密码写进源码、测试、命令参数、构建资源或文档。`.connection-setup` 仅用于本次受保护目录的配置交接，普通源码安装应本地设置密码。

提供的 Windows 启动脚本会限制数据目录 ACL。直接使用 `node agent/main.mjs start` 或自定义数据目录时，需要由部署者确保该目录只允许运行 Agent 的用户访问。

开发时可在 `localhost` 使用 HTTP。非回环监听必须提供 TLS，客户端拒绝普通远程 HTTP。反向代理部署需保留站点根路径、正确 Host、WebSocket 升级，并设置与外部地址一致的 `publicUrl`。

## 发布前仍需完成

1. 使用现有锁文件，在另一台干净 Windows 环境复现 `npm ci`、构建和测试。
2. APK 离线编译已完成；仍需完成 Gradle 构建验证、安装、Keystore 与 WebView 真机验证。
3. 在实际 Wi-Fi / 蜂窝网络和 Tailscale 中继环境验证重连。
4. 验证目标交互程序、中文输入法和设备型号；不把普通 Shell 测试等同于所有 TUI 兼容。
5. 按分发方式增加发行签名、升级策略及所需安装封装。

## 0.4 工作台开发补充

新增模块：`agent/workspace.mjs`（项目内文件操作与冲突保护）、`agent/tasks.mjs`（Python/LaTeX/Git 任务）、`agent/workbench.mjs`（认证后 RPC 分发）、`web/workbench.js`（手机工作台）、`web/preview.js`（Markdown/PDF）、`web/drafts.js`（本机草稿）。

前端构建执行 `npm run build:web`。构建输出保存在 `web/vendor/`，包含编辑器、Markdown、数学公式、PDF、字体和许可证，运行时不使用 CDN。本次用户已完成依赖安装；构建、完整工作台浏览器测试和 0.5.2 APK 打包均已完成。执行工具的网络限制仍存在，但不再阻塞当前交付。

新增验证命令：

```powershell
.\.tools\node\node.exe --test --test-concurrency=1 tests/*.test.mjs
.\.tools\node\node.exe tests/workbench-tools.mjs
.\.tools\node\node.exe tests/browser-workbench.mjs
.\.tools\node\node.exe scripts/check.mjs
```

真实任务测试在 `artifacts/workbench-tools-*` 临时目录执行，结束后清理，保留 `workbench-test.pdf` 与结果 JSON。浏览器工作台测试需要先生成前端资源和该测试 PDF；它会实际验证编辑保存、手机视口、公式预览、PDF 翻页、Python、LaTeX、冲突和搜索。

只有这些检查完成后才运行 APK 构建。`sync-android-assets.mjs` 和 Gradle 均检查新组件是否存在，缺少时明确失败，避免把旧终端资源误标为新版工作台。打包失败不会替换已交付 APK。

---

## Windows 构建报随机数初始化错误

现象：npm 显示已安装包，但构建在 `esbuild-wasm/wasm_exec.js` 的 `crypto.getRandomValues` 处报 `ERR_OSSL_ENTROPY_SOURCE_STRENGTH_TOO_WEAK`，随后 `The service was stopped`。

本机 Node 22.22.1 的单独随机数调用正常，但 esbuild-wasm 子进程首次启动随机源时失败。其启动器会清理大部分环境变量；准确的系统熵源触发条件未完全确认。已验证有效的修复是：在构建子进程进入 WASM 前，先初始化同一个原生加密随机源。

`scripts/build-web.mjs` 仅在 Windows 构建期间，通过子进程继承的 NODE_OPTIONS 加载 `scripts/esbuild-crypto-init.cjs`，调用原生 `randomBytes(32)`。结束后恢复原 NODE_OPTIONS；不改系统设置、不修改第三方源码、不使用 Math.random 或弱随机数替代。实际编辑器和预览构建已重复成功。

当前工作区已构建完成，无需重新下载。日后修改打包入口，可在项目目录单独执行：

```powershell
.\.tools\node\node.exe scripts/build-web.mjs
.\.tools\node\node.exe scripts/check.mjs
```

仅更新前端资源不会自动更换已安装 APK；之后还需运行 Android 构建并覆盖安装。
