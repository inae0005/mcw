# Changelog

All notable changes to **Connection** are documented in this file.
Versioning follows [Semantic Versioning](https://semver.org/) (`MAJOR.MINOR.PATCH`), and Android `versionCode` increments monotonically with each release.

## [0.8.0] - 2026-11-27

### Added
- **Windows Desktop GUI Launcher (`Connection.exe`)**:
  - Compiled native Windows desktop frontend (`scripts/desktop/Connection.cs` via `Build-Desktop.ps1` / `Build-Desktop.cmd`) included directly at the root of the portable Windows release (`Connection-Windows-v0.8.0-portable/Connection.exe`).
  - Provides one-click **启动服务 / 停止服务**, **用户名 + 密码设置**, **一键配置 Tailscale HTTPS 与复制手机连接地址**, **已授权手机设备管理与撤销**, live agent logs, and minimize-to-tray background operation.

## [0.7.0] - 2026-11-26

### Added
- **In-App Android APK Auto-Update**:
  - Windows Agent now exposes `GET /api/update` and `GET /api/update/apk` (`agent/update.mjs`), serving release metadata and verified APK downloads over your private Tailscale HTTPS connection.
  - Android client (`MainActivity.java` + `ApkUpdateProvider.java`) automatically checks for newer APKs after connecting, displays a topbar update badge and Settings update panel, streams downloads with progress feedback, verifies SHA-256 checksums strictly before installation, and hands off directly to the Android system installer.
- **Username + Password Launch Authentication with Silent Reconnect**:
  - Windows `Set-Password.cmd` (`agent/password.mjs`, `agent/auth.mjs`) now supports setting both a login username (optional, backward compatible) and a salted scrypt password.
  - Mobile client defaults to requiring username + password on cold app launch (`sessionStorage` unlock), while keeping all in-session disconnects, Wi-Fi/5G handoffs, and background resumes 100% silent via P-256 hardware key challenge-response (configurable in Settings between launch-login and remember-device modes).

## [0.6.0] - 2026-11-26

### Added
- **Portable All-in-One Release Pipeline** (`Build-Release.cmd` / `scripts/Build-Release.ps1`):
  - Packages a zero-install **Windows x64 portable archive** (`Connection-Windows-v0.6.0-win64-portable.zip`) with bundled Node.js runtime, minimal runtime dependencies, prebuilt workbench assets, and a guided one-click launcher (`Setup-And-Start.cmd`).
  - Packages the matching signed **Android APK** (`Connection-Android-v0.6.0.apk`, `versionCode 8`), `SHA256SUMS.txt`, `release-manifest.json`, and GitHub `RELEASE-NOTES.md` under `release/v0.6.0/`.
- **Separate Built-in & Standalone Multi-Terminal Support** (`web/terminals.js`):
  - The editor's built-in terminal dock and the bottom navigation bar's standalone `终端` tab now manage independent terminal session pools without stealing or resizing each other.
  - Added multi-terminal tab bar (`#terminal-tabs`) with one-tap switching, `+` creation, and `×` stop/delete in both built-in and standalone views (up to 8 concurrent persistent ConPTY sessions).
- **Enhanced Mobile CLI Support (Codex, Claude Code, AGY CLI)**:
  - Live `/` command filtering right from the mobile command composer: tap `/` or type `/...` to filter long slash-command lists in real time, with backspace sync and deduplicated submit.
  - Added `键入` (type without Enter) button next to `发送 ↵` for submenu search/filter inputs (e.g. AGY `/model` search box).
  - Reordered terminal keybar so `/`, `Esc`, `↑`, `↓`, `←`, `→`, `Enter` are immediately accessible on the first screen, plus `DECCKM` application cursor key support.

### Fixed
- **Codex / AGY `rgb:...` Prompt Leak**: Unconditionally strip OSC `4/10/11/12` palette color query replies on both the web/APK client (`web/input.js`, `web/app.js`) and the Windows Agent (`agent/sessions.mjs`) so delayed Tailscale replies never leak into TUI prompts.
- **`检测到异常终端输入` on Touch Scroll**: Repair `@xterm/xterm` 6.1 beta touch-scroll SGR wheel events with `NaN` coordinates (`\x1b[<64;NaN;NaNM` -> `\x1b[<64;1;1M`) and silently drop broken non-wheel mouse sequences.
- **`/model` Submission in Bracketed-Paste TUIs**: Split bracketed paste body (`\x1b[200~...\x1b[201~`) and Enter (`\r`) with a 150ms interval so Codex, Claude Code, and AGY CLI reliably open slash-command pickers.
- **Built-in Terminal Scope & Fullscreen**: Built-in dock now appears strictly inside the Editor view (hidden in Files and Preview), and its `全屏` / `还原` button expands to true 100% viewport height while hiding topbar, navigation bar, and editor and re-fitting xterm dimensions.

## [0.5.2] - 2026-11-26

### Added
- VS Code-style mobile & tablet landscape workbench with Explorer, CodeMirror 6 editor, Markdown/KaTeX/PDF preview, Python & LaTeX task runner, and TUI mode.
- Automatic input-ownership recovery across Wi-Fi / mobile-data switches.

## [0.5.1] - 2026-11-26

### Added
- Offline Android APK build pipeline (`Build-Android-Offline.cmd`) and USB on-device verification.
