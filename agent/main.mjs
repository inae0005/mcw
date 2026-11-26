import { readFileSync, existsSync, rmSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAgent } from './server.mjs';
import { setLoginPassword, installPasswordSetup } from './password.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const args = process.argv.slice(2);
const command = args.shift() || 'start';
const flags = {};
while (args.length) {
  const key = args.shift();
  if (!key.startsWith('--') || !args.length) throw new Error('参数格式：--public-url https://电脑名.tailnet.ts.net --port 4318 --data-dir 路径');
  flags[key.slice(2)] = args.shift();
}
const dataDir = resolve(flags['data-dir'] || process.env.CONNECTION_DATA_DIR || join(root, '.connection-data'));
function printPair(p) {
  console.log(`\nConnection 设备配对\n访问地址：${p.url}\n配对码（5 分钟有效，仅可使用一次）：${p.code}\n浏览器快捷配对链接：${p.url}/#pair=${p.code}\n`);
}
try {
  if (command === 'set-password') {
    // Read from stdin, never a command argument or log line.
    let input = '';
    process.stdin.setEncoding('utf8');
    for await (const chunk of process.stdin) {
      input += chunk.toString('utf8');
      if (Buffer.byteLength(input) > 1024) throw new Error('密码输入过长。');
    }
    const raw = input.replace(/\r?\n$/, '');
    let username = '', password = raw;
    if (raw.startsWith('{')) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && typeof parsed.password === 'string') {
          password = parsed.password;
          username = typeof parsed.username === 'string' ? parsed.username : '';
        }
      } catch {}
    }
    await setLoginPassword(dataDir, password, username);
    input = '';
    // An explicit local password change supersedes any unimported setup.
    if (dataDir === join(root, '.connection-data')) rmSync(join(root, '.connection-setup', 'password.json'), { force: true });
    console.log(username.trim()
      ? `登录账号（用户名：${username.trim()} + 加盐 scrypt 密码）已保存。请重启 Agent 生效；旧设备需要重新登录。`
      : '固定登录密码已保存（加盐 scrypt 校验值）。请重启 Agent 生效；旧设备需要重新登录。');
  } else if (command === 'start') {
    if (process.platform !== 'win32' && process.env.CONNECTION_ALLOW_NON_WINDOWS !== '1') throw new Error('此版本的 Agent 面向 Windows 10/11。');
    if (dataDir === join(root, '.connection-data') && installPasswordSetup(join(root, '.connection-setup'), dataDir)) {
      console.log('已导入准备好的固定密码配置。');
    }
    const configPath = join(dataDir, 'config.json');
    const config = existsSync(configPath) ? JSON.parse(readFileSync(configPath, 'utf8')) : {};
    const port = Number(flags.port || config.port || 4318);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('端口必须为 1–65535。');
    const app = await createAgent({ dataDir, port, publicUrl: flags['public-url'] || config.publicUrl, host: flags.host || config.host, defaultCwd: config.defaultCwd, tls: config.tls, log: e => console.error('[Agent]', e) });
    console.log(`Connection v${version} 已启动。\n本地管理端口：${port}\n设备身份：${app.auth.serverId}\n数据目录：${dataDir}\n按 Ctrl+C 停止 Agent（会结束所有会话和编译任务）。`);
    if (app.pairing) printPair({ ...app.pairing, url: app.origin });
    else console.log(`\n访问地址：${app.origin}\n登录方式：固定密码（手机输入密码即可，无需配对码）\n`);
    console.log('设置/更换密码：运行 Set-Password.cmd\n查看/撤销设备：运行 Manage-Devices.cmd\n');
    for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, async () => { await app.close(); process.exit(0); });
  } else {
    if (!['pair', 'devices', 'revoke', 'stop'].includes(command)) throw new Error('可用命令：start / set-password / pair / devices / revoke --device-id ID / stop');
    const runtime = JSON.parse(readFileSync(join(dataDir, 'runtime.json'), 'utf8'));
    if (runtime.tls) throw new Error('自定义 TLS 模式下请通过已授权客户端管理设备。');
    const response = await fetch(`http://127.0.0.1:${runtime.port}/api/admin/${command}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Connection-Admin': runtime.adminSecret }, body: JSON.stringify({ deviceId: flags['device-id'] }), signal: AbortSignal.timeout(5000) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.message);
    if (command === 'pair') printPair(result);
    else if (command === 'devices') console.table(result.devices.map(d => ({ id: d.id, name: d.name, state: d.revokedAt ? '已撤销' : '已授权' })));
    else console.log('操作完成。');
  }
} catch (e) { console.error(`Connection：${e.message}\n${['pair', 'devices', 'revoke', 'stop'].includes(command) ? '请确认 Agent 正在运行。' : ''}请参阅 docs/windows.md。`); process.exitCode = 1; }
