# 第三方组件与依赖

0.5.2 沿用已安装的编辑器/预览依赖并重新构建，没有增加第三方运行依赖。确切版本固定在 `package.json` 和 `package-lock.json`；前端清单和许可证生成于 `web/vendor/versions.json` 与 `web/vendor/IDE-LICENSES.txt`，随 APK 一起分发。运行时不使用 CDN。图标是本项目的内联 SVG，未引入外部图标字体或 Windows 图像资源。

| 组件 | 实际版本 | 许可证 |
|---|---|---|
| CodeMirror | codemirror 6.0.2，各模块见 versions.json | MIT |
| Marked | 18.1.2 | MIT |
| DOMPurify | 3.4.17 | MPL-2.0 或 Apache-2.0 |
| KaTeX | 0.19.1 | MIT，字体声明见随包许可 |
| PDF.js | 6.5.438 | Apache-2.0，附带字体声明随资源分发 |
| esbuild-wasm（构建工具） | 0.28.2 | MIT |
| node-pty | 1.1.0-beta42 | MIT（含相关上游声明） |
| @xterm/xterm | 6.1.0-beta.256 | MIT |
| @xterm/headless | 6.1.0-beta.256 | MIT |
| @xterm/addon-serialize | 0.15.0-beta.256 | MIT |
| ws | 8.21.0 | MIT |
| 本地验证 Node.js | 22.22.1 | Node.js 及其组成部分许可证 |

CodeMirror 语言包、Lezer、streamparser、find-cluster-break、crelt、style-mod、w3c-keyname 等也列入前端许可。APK 另附 xterm 许可；终端和 WebSocket 许可副本位于 `licenses/`。服务端组件不必全部装入手机。

最初 0.3 终端版复用了本机已有上游依赖；0.4 编辑器依赖由用户在普通 Windows 会话完成 npm 安装，随后在本工作区构建并测试。现在已有真实锁文件，尚未在另一台干净 Windows 电脑完整复现安装。终端组件保留已验证的预发布版本，不宣称其为最新稳定版本。

esbuild-wasm 启动兼容修复只修改本项目的构建入口和预加载脚本，没有修改第三方源码或替换系统随机数发生器。

`node_modules/` 和 `.tools/` 不进入源码版本控制。迁移后需安装依赖并测试，x64 原生模块的验证结果不能替代 ARM64 验证。`.tools/node` 为本地运行时；对外分发应采用官方完整安装包并保留其许可证与第三方声明。
