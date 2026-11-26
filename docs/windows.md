# Windows 端使用说明

> 当前 Windows Agent 源码和 Android APK 均为 **0.5.2**，依赖与前端资源已准备好。APK 兼容仍在运行的 0.4 工作台 Agent。编辑、预览、Python/LaTeX 和两端操作见 [工作台使用指南](workbench.md)。

## 环境

- 推荐 Windows 11 x64；代码面向支持 ConPTY 的 Windows 10/11。
- Node.js 至少 22.13（Windows x64，当前验证为 22.22.1）。
- PowerShell（优先使用已安装的 PowerShell 7，否则使用 Windows PowerShell）或 CMD。
- 跨网连接使用 Tailscale；电脑保持开机、联网，且运行 Agent 的用户已经登录。

当前工作区包含 `.tools/node/node.exe` 和已验证的本地依赖，因此可直接启动。它们被 `.gitignore` 排除，不会随普通 Git 源码克隆自动带过去。

## 第一次启动

1. 当前工作区沿用已设置的密码。如果是全新复制的源码，先运行 `Install-Dependencies.cmd`，再双击 `Set-Password.cmd` 设置固定密码。然后双击根目录的 `Start-Windows.cmd`。
2. 保持窗口打开。程序默认仅监听 `127.0.0.1:4318`。
3. 新启动的窗口应显示 `Connection v0.5.2` 和“登录方式：固定密码”。先在本机浏览器打开 `http://127.0.0.1:4318`，输入设备名称和固定密码，可验证本地连接。
4. 创建一个会话，输入 `Get-Date`，确认输出正常。

程序会在项目的 `.connection-data` 目录创建配置和设备授权数据。启动脚本会将该目录权限限制为当前 Windows 用户与 SYSTEM；不要把这个目录上传到代码仓库、云盘共享目录或发送给别人。

如果提示缺少依赖，在安装 Node.js 后运行 `Install-Dependencies.cmd`。如果提示端口被占用，请检查是否已有 Agent 正在运行；不要同时启动前台与后台两份 Agent。

## 让手机通过移动网络连接

1. 电脑与手机分别安装 Tailscale，加入同一个网络并确认处于连接状态。
2. 在电脑运行 `Configure-Tailscale.cmd`。
3. 如果 Tailscale 显示需要启用 HTTPS 的网页链接，按照其官方页面提示完成设置，再运行脚本。
4. 脚本执行 `tailscale serve --bg http://127.0.0.1:4318`，并将正确的 HTTPS 地址写入 `.connection-data/config.json`。
5. 停止旧 Agent 后，重新运行 `Start-Windows.cmd`。
6. 手机浏览器打开启动信息中的 HTTPS 地址，如 `https://电脑名.网络名.ts.net`。

不要在手机中输入 `localhost` 或 `127.0.0.1`，它们指向手机自身。也不要用 `http://100.x.x.x:4318`；本方案把 Agent 保持在回环地址，通过 Tailscale Serve 提供 HTTPS/WSS。

这个配置会占用该电脑 Tailscale Serve 的站点根路径。如果电脑已经有自己的 Serve 配置，请先查看 `tailscale serve status`，避免覆盖已有用途。项目首版不支持子路径部署。

无需打开 Windows 防火墙的 4318 入站端口，无需在路由器转发 4318，也无需开启 Funnel。

## 密码与设备管理

### 从旧版更新到 0.5

已运行 0.4 工作台 Agent 时，这次界面和网络恢复更新可直接通过新版 APK 使用。早于 0.4 的 Agent 没有文件/编译接口，需要更新进程：先保存或结束正在运行的任务，再停止旧 Agent，双击 `Start-Windows.cmd`，显示 `Connection v0.5.2`。重启会结束原 Shell 和运行任务，保留原数据目录及 Tailscale 配置。不要删除 `.connection-data`。

窄屏 `ls` 修复继续保留。手机需覆盖安装 0.5.2 APK 才有平板横屏布局及 TUI 输入模式；只重启电脑不会更新旧 APK 的内置界面。

此次升级不更改密码、设备授权或目录权限，也没有替你停止日常使用的 Agent。已经能登录的设备可沿用授权。只有首次启用或修改固定密码时，旧设备才需重新登录。

手机覆盖安装 0.5.2 APK，或关闭后重新打开网页/PWA；无需清除站点或应用数据。

### 固定密码登录与修改

- 首次登录输入设备名称和固定密码，之后客户端用设备密钥自动连接，不保存明文密码。
- 不再需要 `Pair-Device.cmd`。密码模式下，一次性配对接口会拒绝请求。
- 更换密码：双击 **`Set-Password.cmd`**，隐藏输入新密码（8–128 个字符），再重启 Agent。新密码在重启后生效，所有之前记住的设备都需要重新登录。
- 如果手机丢失或密码泄露，应更换密码并重启；单独撤销设备不会阻止知道密码的人再次登录。
- 未配置密码的全新源码仍保留旧配对协议用于兼容；新版客户端需要先设置固定密码。

### 设备管理

- 双击 `Manage-Devices.cmd` 查看设备名称与设备 ID。
- 撤销某台设备，在项目目录的 PowerShell 执行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\Manage.ps1 -Action revoke -DeviceId "要撤销的设备ID"
```

也可以在已授权的手机上点击“管理已授权设备”。撤销会立即断开该设备，但不会结束它创建的终端会话。

浏览器和原生 App 使用各自的设备身份。在电脑上用 `localhost`、`127.0.0.1` 和 HTTPS 域名访问，也会形成不同的浏览器存储空间，需要分别用同一个密码登录一次。

## 会话的日常操作

点击“新建会话”，填写可选名称、选择 Shell、指定可选工作目录。留空工作目录时使用运行 Agent 的 Windows 用户主目录。

`cd`、Shell 变量和运行中的程序会保留在对应 Shell 进程内。手机连接关闭不会重新启动 Shell。工作目录必须已经存在。

同一会话只有一个客户端拥有输入权。电脑浏览器与手机可同时查看；点击“取得输入权”会把另一端切换为只读。两端窗口大小不同时，以当前输入端请求的尺寸为准。

“结束”会关闭当前终端；“断开”保留会话。已结束会话仍占用会话名额，可在列表中删除。

## 后台运行和用户登录时启动

确认前台版本正常后，先停止它，再执行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\Start-Background.ps1
```

日志位于 `.connection-data/agent.log` 和 `.connection-data/agent-error.log`。脚本会限制数据目录的访问权限为当前 Windows 用户与 SYSTEM。固定密码不写入启动日志。

安装当前用户的登录启动项：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\Install-Autostart.ps1
```

移除登录启动项：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\Install-Autostart.ps1 -Remove
```

这是用户登录后启动，不是无人登录时运行的系统服务。安装启动项后不要移动项目目录，否则快捷方式会失效。本次交付不会自动为你的电脑安装启动项。

## 停止和卸载

双击 `Stop-Windows.cmd`，或在前台窗口按 Ctrl+C。**停止 Agent 会关闭所有终端会话。**

不再使用时，先移除登录启动项，再停止 Agent。若 Tailscale Serve 根站点只用于本项目，可执行 `tailscale serve --https=443 off` 关闭该站点；有其他 Serve 用途时，应先检查其配置。

## 常见问题

| 现象 | 处理 |
|---|---|
| 手机打不开页面 | 确认两端 Tailscale 已连接、Agent 已启动、电脑未睡眠；检查 `tailscale serve status` |
| 页面显示来源未授权 | 配置 HTTPS 地址后重启 Agent；确认使用域名与 `config.json` 中 `publicUrl` 完全一致 |
| 密码不正确 | 检查大小写和空格；忘记密码时运行 `Set-Password.cmd` 后重启 Agent |
| 提示尚未设置密码 / 电脑端旧版 | 完成密码设置并重启新版 Agent；工作台至少需要 0.4，当前源码启动显示 0.5.2 和固定密码登录提示 |
| ls 只有权限、时间，没有文件名 | 更新并重启 Agent 后新建会话；旧会话暂用 `ls -Name` |
| 构建报 entropy source strength too weak | 使用已修复的 `scripts/build-web.mjs` 重新构建，见开发说明；无需重复下载依赖 |
| 连接成功但无法输入 | 检查是否只读；点击“取得输入权” |
| 超过 8 个会话 | 结束不需要的会话并删除已结束会话 |
| 电脑睡眠后无法连接 | 唤醒电脑；首版不包含远程唤醒 |
| Agent 重启后找不到旧会话 | 原进程已结束，需重新创建；未更换密码时设备登录仍然有效 |
| PowerShell 提示编码或显示异常 | 先用 PowerShell 7 测试，并记录具体命令；复杂终端程序需单独验证 |
| 原生模块加载失败 | 使用受支持的 x64 Node.js，重新安装依赖；见开发说明 |

## 手动配置

`.connection-data/config.json` 示例（JSON 内 Windows 路径需要双反斜杠）：

```json
{
  "port": 4318,
  "publicUrl": "https://pc-name.tailnet-name.ts.net",
  "defaultCwd": "D:\\Projects"
}
```

修改后重启 Agent。直接在局域网监听其他地址需要自行配置受信任的 TLS 证书；首版推荐始终使用 Tailscale Serve。
