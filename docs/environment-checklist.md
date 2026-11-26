# 开发环境限制与当前状态

核对日期：2026-11-26。这里描述执行开发工具的受管会话，不代表用户的 Windows 账户、手机或产品本身有相同限制。

**当前依赖已安装，编辑器/预览构建错误已修复，0.5.2 APK 正在构建和设备验收。无需先解除下列全部权限才能使用。** 启动与安装见 [APK 快速试用](apk-quickstart.md)。

| 项目 | 当前实际状态 | 对本次交付的影响 |
|---|---|---|
| 外网下载 | 开发 Shell 的 npm/Gradle 网络请求曾被 EACCES/Socket 权限拒绝；用户已在普通终端完成新增 npm 依赖安装 | 使用已安装依赖和本机 SDK，当前不再阻塞 |
| 构建随机源 | esbuild-wasm 启动报 entropy source strength too weak，已通过构建子进程预初始化原生随机源修复并验证 | 不需放宽权限或重装 Node，详见开发说明 |
| 文件写入 | 限于工作区与临时目录；.git/.agents/.codex/.aws 等受保护目录有更严格规则 | 缓存和构建输出均写入项目 .tools / artifacts |
| 自动审批 | 当前 sandbox_approval、rules、skill_approval 为 false | 本轮未重新请求提权，没有需用户逐项放行的动作 |
| 运行授权目录 | .connection-data 受实际 Windows ACL 保护 | 不读取或修改其权限/凭据；测试用隔离目录，升级沿用现有配置 |
| Tailscale 服务 | Windows 服务命名管道此前受限；本次通过手机现有授权、ADB 和实际远程命令验收 | 无需重配 Windows 网络；手机 Tailscale 已加入系统电池优化豁免，三种网络切换测试通过 |
| Node/npm | 本地 Node 22.22.1 可用，新依赖和真实锁文件已存在 | JS 检查、核心测试、浏览器及真实任务测试通过 |
| SDK/JDK | SDK 35 / Build-Tools 35.0.0 / JDK 17 可用 | APK 已离线编译、签名和校验 |
| 安卓真机 | PKC110 / Android 17 已通过 USB 授权调试 | 已覆盖安装，检查文件、编辑、主题、输出和网络恢复；完整范围见验证记录 |

本次没有更改系统沙盒、目录 ACL、密码或用户正在运行的 Agent。原始配置导入属于此前版本的安装流程，不应为了本次升级重新设置密码或清空数据。

## 现在的使用顺序

1. 新版 APK 覆盖安装并完成验证后，已有 0.4 工作台 Agent 可继续运行；以后需更新进程时保存任务再重启到 0.5.2。
2. 按工作台指南体验编辑、预览、Python 和 LaTeX。
3. 手机保持 Tailscale 可在后台运行；本次修复后已验证换网与完全断网后恢复原会话。厂商省电策略和长时间后台仍需结合日常使用观察。
4. 以后需要下载新的工具链时，只处理实际失败的下载或特定路径权限。无需开放整个磁盘，也无需让远程 Agent 以管理员身份运行。

## 需要排查时的只读命令

在自己的普通 PowerShell 中可执行：

```powershell
& "$env:ProgramFiles\Tailscale\tailscale.exe" status
& "$env:ProgramFiles\Tailscale\tailscale.exe" serve status
node --version
npm --version
java -version
$env:JAVA_HOME
$env:ANDROID_HOME
```

本地 Node 检查和离线构建不依赖全局环境变量：

```powershell
.\.tools\node\node.exe scripts/check.mjs
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\Build-AndroidOffline.ps1 -JdkHome 'D:\Work\pycharm\PyCharm 2024.3.1.1\jbr' -SdkRoot "$env:LOCALAPPDATA\Android\Sdk"
```

只有在真实需要访问外部路径或下载新依赖时，才需对应的运行环境支持。聊天中的授权不会自动改变执行器策略，但本次交付已不依赖额外授权。
