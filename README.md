# Connection · 手机远程开发工作台

从安卓手机通过 Tailscale 安全连接 Windows 电脑，编辑项目代码、预览 Markdown/数学公式/PDF、运行 Python/LaTeX，并使用支持 **Codex / Claude Code / AGY CLI** 的多标签持久命令行。

当前版本：**v0.7.0（Windows Agent 0.7.0 / Android APK 0.7.0，versionCode 9）**。变更记录见 [CHANGELOG.md](CHANGELOG.md)。

## 快速上手（移植即用版）

如果你从 `release/v0.7.0/` 或 GitHub Releases 下载了成品包，**电脑端无需安装 Node.js 或 npm**：

1. **两端安装 Tailscale**：在 Windows 电脑和 Android 手机安装并登录同一个 Tailscale 账号（[tailscale.com/download](https://tailscale.com/download)）。
2. **电脑端解压即用**：解压 `Connection-Windows-v0.7.0-win64-portable.zip`，双击 **`Setup-And-Start.cmd`**：
   - 首次运行会引导设置登录用户名和密码（8–128 位）；
   - 自动配置私有 `tailscale serve` HTTPS 转发；
   - 启动内嵌 Node.js 的 Windows Agent 并显示手机连接地址。
3. **手机端安装 APK**：安装 `Connection-Android-v0.7.0.apk`，打开 Tailscale 后打开 Connection，填入电脑显示的 HTTPS 地址、设备名称、用户名和密码即可连接。
   - **默认启动验证 + 断线静默重连**：每次冷启动应用输入用户名与密码验证，运行期间切网/锁屏/断线全部静默重连，无需反复输入（可在设置中切换）。
   - **应用内自动更新**：手机连接后自动检测电脑端 `release/` 或 `artifacts/` 中的新版 APK，校验 SHA-256 后直接在应用内一键下载并调起系统安装。

> `.connection-data/` 保存你的密码哈希、已授权手机公钥和本机 Tailscale 地址，仅保存在运行目录本地，切勿上传到公开仓库。

## 核心功能

- **双区多终端（内置终端 + 独立终端）**：
  - **编辑界面内置终端**：在代码编辑器工具栏点击 `终端` 呼出/收起，仅在编辑页显示（切到文件/预览自动隐藏），支持一键真全屏（`全屏` / `还原`）和多标签切换。
  - **独立终端（底部导航栏最后一个「终端」）**：与内置终端完全独立，互不抢占会话和排版尺寸，支持最多 8 个后台持久 ConPTY 会话与顶部标签栏一键切换 / `＋` 新建。
- **移动端 AI CLI 深度适配（Codex / Claude Code / AGY CLI）**：
  - 客户端与服务端双重过滤 OSC 4/10/11/12 配色查询应答，彻底消除远程高延迟下的 `rgb:...` 乱码前缀；
  - 修复触屏滚动触发的 SGR 鼠标 `NaN` 异常输入；
  - 支持 `/` 实时输入筛选命令菜单、`键入`（不回车直接输入，适合二级搜索框）、括号粘贴分段提交与首屏快捷方向/回车键。
- **移动代码工作台**：
  - 文件树、新建文件/目录、重命名/移动、项目回收目录、全文搜索；
  - CodeMirror 6 编辑器：多标签、语法高亮、查找替换、代码折叠、本机离线草稿与保存冲突合并；
  - Markdown + KaTeX 公式预览、图片与 PDF 分页浏览；
  - Python 运行/语法检查、XeLaTeX/pdfLaTeX/LuaLaTeX + latexmk 编译与 Git 只读状态/差异。

## 从源码构建与发布到 GitHub

### 生成移植版发布包（`release/vX.Y.Z/`）

```powershell
# 运行语法检查、单元测试，并打包 Windows 便携版 + Android APK + SHA256 校验
.\Build-Release.cmd
```

生成产物位于 `release/v0.6.0/`（已在 `.gitignore` 中排除，避免大体积二进制直接进入 Git 历史）：
- `Connection-Windows-v0.6.0-win64-portable.zip` — Windows x64 免安装便携包（内置 Node.js 与精简运行依赖）
- `Connection-Windows-v0.6.0-portable/` — 解压即用目录
- `Connection-Android-v0.6.0.apk` — 签名校验通过的安卓安装包
- `SHA256SUMS.txt`、`release-manifest.json`、`RELEASE-NOTES.md`

### 推送源码并发布 GitHub Release

```powershell
git init
git add .
git commit -m "Release v0.6.0"
git tag v0.6.0
git remote add origin https://github.com/<你的用户名>/<仓库名>.git
git push -u origin main --tags

# 使用 GitHub CLI 一键创建 Release 并上传电脑端+手机端成品包（或直接在网页 Releases 拖入）
gh release create v0.6.0 `
  release/v0.6.0/Connection-Windows-v0.6.0-win64-portable.zip `
  release/v0.6.0/Connection-Android-v0.6.0.apk `
  release/v0.6.0/SHA256SUMS.txt `
  -F release/v0.6.0/RELEASE-NOTES.md
```

## 文档

| 文档 | 内容 |
|---|---|
| [CHANGELOG.md](CHANGELOG.md) | 语义化版本变更记录 |
| [Windows 说明](docs/windows.md) | 启动、Tailscale、密码、后台运行和设备管理 |
| [安卓说明](docs/android.md) | APK/PWA、输入、主题、会话和构建 |
| [工作台指南](docs/workbench.md) | 编辑、预览、Python、LaTeX、草稿和示例 |
| [开发与构建](docs/development.md) | 依赖、构建异常修复、测试和 Android 工具链 |
| [架构与协议](docs/architecture.md) | 认证、会话、流控和工作台接口 |
| [第三方组件](docs/third-party.md) | 版本和许可证 |
