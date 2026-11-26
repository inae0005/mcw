import { cpSync, mkdirSync, existsSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const destination = join(root, 'android/app/src/main/assets/web');
const xterm = join(root, 'node_modules/@xterm/xterm');
if (!existsSync(join(xterm, 'lib/xterm.js'))) throw new Error('请先执行 npm install。');
for (const asset of ['editor.js','preview.js','pdf.mjs','pdf.worker.mjs','katex.min.css','IDE-LICENSES.txt','versions.json']) {
  if (!existsSync(join(root,'web/vendor',asset))) throw new Error(`缺少工作台资源 ${asset}。请先运行 Install-Workbench.cmd 或 npm run build:web；不会打包缺少编辑器的 APK。`);
}
mkdirSync(join(destination, 'vendor'), { recursive: true });
cpSync(join(root, 'web'), destination, { recursive: true });
cpSync(join(xterm, 'lib/xterm.js'), join(destination, 'vendor/xterm.js'));
cpSync(join(xterm, 'css/xterm.css'), join(destination, 'vendor/xterm.css'));
cpSync(join(xterm, 'LICENSE'), join(destination, 'vendor/XTERM-LICENSE.txt'));
console.log('Android bundled web assets are ready.');
