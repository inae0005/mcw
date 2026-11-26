# 架构、协议与边界

## 部署

```text
Android Chrome / PWA / 本地资源 WebView
        │ HTTPS + WSS
        ▼
Windows 上的 Tailscale Serve（私有 tailnet）
        │ HTTP + WS，仅本机回环
        ▼
Connection Agent 127.0.0.1:4318
        ├─ 设备授权 / 挑战认证
        ├─ WebSocket 连接 / 输入权
        └─ SessionManager
             ├─ 会话 A → 独立 Node 工作进程 → ConPTY → PowerShell
             ├─ 会话 B → 独立 Node 工作进程 → ConPTY → CMD
             └─ xterm headless → 序列化屏幕快照
```

无需自建云端中继。Tailscale Serve 的 TLS 终止点位于用户的 Windows 电脑；回环 HTTP 不在局域网监听。网页从同一个受信任 HTTPS 地址加载资源，原生 App 从 APK 加载资源。

## 设备认证

1. 电脑本地设置固定登录密码。Agent 只保存随机 16 字节盐及 scrypt 校验值（N=32768、r=8、p=1，32 字节结果），不保存明文密码。
2. 手机生成 P-256 密钥对。网页私钥是不可导出的 Web Crypto 对象，存于 IndexedDB；Android App 使用 Android Keystore。
3. 客户端通过 HTTPS 提交密码、设备名称和 SPKI DER/Base64 公钥至 `/api/login`，取得 `deviceId` 与稳定的 `serverId`；之后清空页面密码字段，仅记住设备身份。原生 APK 与前端资源不内置密码。
4. 每次连接获取 30 秒有效挑战，签名内容为：

```text
connection-v1
serverId
deviceId
challengeId
nonce
```

5. 服务端校验 ECDSA/SHA-256 签名。浏览器使用 IEEE-P1363 格式，Android 使用 DER 格式。
6. 验证通过返回 30 秒有效、只能使用一次的连接 ticket。
7. WebSocket 连接后首条消息提交 ticket；ticket 不放进 URL。5 秒内未认证关闭连接。

挑战被验证一次后即删除，失败也不允许重放。撤销设备会更新持久化授权状态、作废尚未消费的挑战与 ticket，并立即关闭该设备所有 WebSocket。

密码校验额外限制为每分钟最多 10 次失败尝试、最多 2 个并发校验，成功时清空失败计数。密码相同且设备公钥相同的重复登录复用已有有效身份。更换密码后需重启 Agent；启动时撤销关联旧密码配置的设备身份，保持 `serverId` 不变。单独撤销设备不能阻止知道密码的人再次登录。

密码文件位于 `.connection-data/password.json`。本工作区因授权目录 ACL 无法由开发工具直接写入，将用户指定密码的校验值预备于 `.connection-setup/password.json`；只有默认数据目录的正常 `start` 才会导入并删除待导入文件，构建和测试不触碰真实授权目录。显式本地改密会取代待导入配置。使用 `--data-dir` 的自定义部署应自行运行 `set-password` 配置。密码未配置时仍保留旧配对协议兼容测试和旧客户端；启用密码后 `/api/pair` 与生成配对码均被禁用。

HTTPS 校验使用系统信任机制，不提供“忽略证书错误”的开关。`serverId` 用于检测意外连到另一个 Agent，不能替代 TLS 身份验证。

## HTTP 接口

| 接口 | 方法 | 用途 |
|---|---|---|
| `/api/health` | GET | 服务版本、登录模式和非敏感服务端 ID |
| `/api/login` | POST | 固定密码登录，登记或复用设备身份 |
| `/api/pair` | POST | 仅未配置密码时保留旧版一次性配对 |
| `/api/challenge` | POST | 获取设备签名挑战 |
| `/api/auth` | POST | 验证签名并发放短期 ticket |
| `/api/admin/pair` | POST | 仅未配置密码时保留生成配对码 |
| `/api/admin/devices` | POST | 电脑脚本列出设备 |
| `/api/admin/revoke` | POST | 电脑脚本撤销设备 |
| `/api/admin/stop` | POST | 电脑脚本停止 Agent |

管理接口要求独立的本机管理密钥，不使用手机 ticket。API 请求体限制 8 KB；认证路径有请求速率限制。所有身份接口禁止缓存，检查 Origin 和 Host，避免浏览器跨站调用与 DNS 重绑定式访问。

## WebSocket 消息

所有消息均为 JSON 文本帧。最大入站帧 64 KB。错误响应包含 `type=error`、`code` 和用户可读 `message`。

| 客户端消息 | 服务端结果 |
|---|---|
| `auth {ticket}` | `ready`，含设备信息、现有会话列表 |
| `list` | `sessions` |
| `browse {requestId,path?,query?,offset?}` | 认证后返回 `folders {requestId,path,parent,breadcrumbs,entries,total,nextOffset,truncated}` |
| `create {shell,cwd,title,cols,rows}` | 创建后附着，返回 `snapshot` 与 `control` |
| `attach {sessionId}` | 原子快照，然后接收后续输出 |
| `detach` | 解除附着，保留进程 |
| `claim {sessionId}` | 切换唯一输入权，通知各客户端 |
| `input {sessionId,inputId,data}` | `inputAck` |
| `resize {sessionId,cols,rows}` | 更新伪终端和屏幕状态，广播 `resized` |
| `stop {sessionId}` | 关闭原生终端，随后广播 `exit` |
| `remove {sessionId}` | 仅允许删除已结束会话 |
| `devices` / `revoke {deviceId}` | 设备管理 |
| `ping` | `pong` |

服务端输出使用 `output {sessionId,seq,data}`。序号单调递增。快照包含该时刻的 `seq`；客户端只接收之后的输出，发现缺口时重新附着。

### 文件夹选择

`browse` 只在已认证 WebSocket 中可用；空路径列出主目录、默认工作目录和可访问的 Windows 盘符。其他请求必须使用本地绝对路径，拒绝 UNC、设备路径、盘符相对路径、控制字符与 NTFS 流语法。目录通过 Node 文件系统 API 读取，不拼接 Shell 命令。

每连接最多一个进行中的目录读取，读取在终端消息队列外执行，避免目录枚举阻塞输入；响应前再次检查连接和设备授权。每页最多 80 项，单次扫描最多 10000 项并明确返回截断标记。筛选仅作用于当前目录，分页以名称排序后的偏移为准；目录并发变化时用户可刷新列表。

前端通过 `requestId` 对应响应，并在断线、超时或对话框关闭后丢弃失效结果。最近目录仅存本地，按电脑地址分隔。选择动作只是填写 `create.cwd`，不自动向已有终端发送命令。

### 移动端显示

界面高度跟随 VisualViewport，按实际可见空间压缩工具栏。调整尺寸会防抖，只有输入端发送 `resize`；只读端保留服务器行列数并在外层提供滚动空间。横向触摸手势由外层处理，纵向优先保留 xterm 滚动缓冲操作；只读屏幕本身高于视口时，可先滚动外层。双指手势不作为单指平移处理，缩放时不改远端尺寸。

深浅主题同时设置 CSS 变量和 xterm 调色板。纯文本阅读通过公开 buffer API 提取当前文字、合并软换行，在独立只读视图中折行；不改变真实终端内容，也不是完整命令日志。

### 移动端输入

手机默认使用独立 textarea 编辑命令，终端隐藏 textarea 设置只读并关闭软键盘输入；点击终端时聚焦底部编辑框。编辑框追踪 compositionstart/compositionend，输入法仍在组合候选词时不发送。确认后规范化换行，遵守当前 bracketed-paste 模式，把文本和一次回车放入同一条输入消息，不调用会改写终端隐藏输入框的 paste 路径。快捷键仍直接发送控制字符；逐键交互可在设置切回终端直接输入。

输入保护仅拒绝非字符串、空串及特定格式的无效数值终端响应，不删除正常命令中的 `NaN` 字面文本。用户手机出现 `NaN` 的原始问题尚未复现；这些是隔离输入路径与防御性修复，不能当作已经确认根因。

### PowerShell 窄屏文件列表（0.3.1）

PowerShell 启动时使用当前运行时的 `ProxyCommand.Create` 创建会话内 `Out-Default` 代理。只有最终输出为 `System.IO.FileSystemInfo` 且当前终端不足 80 列时，才显示完整名称和下一行元信息；其他对象与宽屏输出交给原始 cmdlet。显式格式化结果照常传递。文件枚举命令及对象管道不变，不加载外部格式文件、不改执行策略或用户 profile。启动代码以 UTF-16LE 编码传给 PowerShell，避免命令行转义影响脚本内容。

## 会话与恢复

运行中的 Shell 属于 Windows Agent 的会话，不属于 WebSocket 连接。每个原生终端使用独立工作进程；会话结束后工作进程退出，以界定 ConPTY 句柄和线程的生命周期。Agent 异常断开 IPC 时，工作进程也会清理终端。

服务器持续把终端输出交给 headless 模拟器，保留最多 3000 行滚动缓冲。附着时，输出解析、快照生成、客户端订阅在同一个顺序队列中执行，避免“快照和实时输出之间漏一段”。无输入客户端时，headless 会回答支持的终端查询；有人持有输入权时由该客户端的终端回答。

这里保存的是**终端显示状态**，不是 Shell 进程检查点。电脑或 Agent 重启后，运行中的 Shell 不能恢复。序列化组件不能保证重建所有特殊 TUI 的全部内部状态，目标程序需要逐项验证。

输入不会在断线重连时自动重试。服务端对每个会话最近 2048 个输入 ID 去重；这不是跨重启的“严格恰好一次执行”。`inputAck` 表示输入已接受并排入终端传输，不代表命令执行成功或任务已完成。

## 资源与流控

- 最多 8 个保留会话、32 台授权设备、40 个同时连接。
- 终端尺寸限制为 20–300 列、5–120 行。
- 单次输入上限 32 KB，单连接每秒输入与消息数有限制。
- 等待屏幕解析的输出超过 512 KB 时暂停 PTY 读取，低于 128 KB 时恢复。
- 工作进程 IPC 传输同样处理背压。
- WebSocket 待发送缓冲超过 2 MB 时断开慢客户端，让它通过新快照恢复；不无限堆积输出。
- Agent 通过 WebSocket ping/pong 检查连接；前台客户端也检查应用层响应并重连。

## 权限模型

这是面向个人电脑的完整 Shell 工具。被授权客户端具有运行 Agent 的 Windows 用户权限；没有命令白名单，也不隔离不同授权设备之间的文件访问。不要用管理员身份运行来图方便。

没有自定义加密算法，没有在中继上接收明文终端内容，没有绕过 WebView 证书校验。前端避免向终端页面加载任意 URL，所有动态设备名称和消息使用文本节点，不作为 HTML 拼接。

## 尚未实现

二维码扫描、多个电脑配置列表、SFTP/文件传输、任务完成通知、程序级会话恢复、管理员权限终端、自建中继、自动更新、远程唤醒，以及任意现有终端窗口接管。
