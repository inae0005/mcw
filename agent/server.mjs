import http from 'node:http';
import https from 'node:https';
import { readFileSync, existsSync, createReadStream, statSync } from 'node:fs';
import { dirname, join, resolve, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { AuthStore, AppError, equalSecret, token, atomicJson } from './auth.mjs';
import { SessionManager } from './sessions.mjs';
import { FolderBrowser } from './folders.mjs';
import { LoginPassword } from './password.mjs';
import { Workbench } from './workbench.mjs';
import { publicUpdateInfo, resolveLocalApk } from './update.mjs';

const require = createRequire(import.meta.url);
const { WebSocketServer, WebSocket } = require('ws');
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const VERSION = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
const NATIVE_ORIGIN = 'https://appassets.androidplatform.net';
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs':'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2':'font/woff2', '.woff':'font/woff', '.ttf':'font/ttf', '.pfb':'application/octet-stream', '.bcmap':'application/octet-stream', '.wasm':'application/wasm', '.txt':'text/plain; charset=utf-8' };
const vendor = {
  '/vendor/xterm.js': join(ROOT, 'node_modules/@xterm/xterm/lib/xterm.js'),
  '/vendor/xterm.css': join(ROOT, 'node_modules/@xterm/xterm/css/xterm.css')
};
const messageText = error => error instanceof AppError ? error.message : '服务端发生错误，请查看电脑端日志。';

export async function createAgent(options = {}) {
  const host = options.host || '127.0.0.1';
  const port = options.port ?? 4318;
  if (!['127.0.0.1', '::1', 'localhost'].includes(host) && !options.tls) throw new Error('非回环监听必须配置 TLS。推荐使用 Tailscale Serve 转发本机 4318 端口。');
  const dataDir = resolve(options.dataDir || join(ROOT, '.connection-data'));
  const password = new LoginPassword(dataDir);
  const auth = new AuthStore(dataDir, { password });
  const adminSecret = token();
  const clients = new Set();
  const rate = new Map();
  let origin;
  let closing = false;
  const sendAll = message => { for (const c of clients) if (c.device) c.send(message); };
  const sessions = new SessionManager({ spawn: options.spawn, defaultCwd: options.defaultCwd, onChange: list => sendAll({ type: 'sessions', sessions: list }) });
  const folders = new FolderBrowser({ defaultPath: sessions.defaultCwd });
  const workbench = new Workbench({ protectedPaths: [dataDir, join(ROOT,'.connection-data'), join(ROOT,'.connection-setup')] });
  const allowed = () => new Set([origin, `http://127.0.0.1:${actualPort}`, `http://localhost:${actualPort}`, NATIVE_ORIGIN]);
  let actualPort = port;
  function allowedOrigin(value) { return !value || allowed().has(value); }
  function checkHost(req) {
    const validHosts = new Set([...allowed()].map(o => new URL(o).host));
    validHosts.delete(new URL(NATIVE_ORIGIN).host);
    return validHosts.has(req.headers.host);
  }
  function rateLimit(req) {
    const now = Date.now();
    const key = req.socket.remoteAddress;
    let entry = rate.get(key);
    if (!entry || entry.until < now) { entry = { count: 0, until: now + 60_000 }; rate.set(key, entry); }
    if (++entry.count > 90) throw new AppError('RATE_LIMIT', '请求过于频繁，请等待一分钟。', 429);
    if (rate.size > 1024) for (const [k, v] of rate) if (v.until < now) rate.delete(k);
  }
  async function body(req) {
    const chunks = []; let size = 0;
    for await (const chunk of req) { size += chunk.length; if (size > 8192) throw new AppError('TOO_LARGE', '请求过大。', 413); chunks.push(chunk); }
    const data = Buffer.concat(chunks).toString('utf8');
    try { const value = JSON.parse(data); if (!value || Array.isArray(value) || typeof value !== 'object') throw new Error(); return value; }
    catch { throw new AppError('INVALID_JSON', '请求必须为 JSON 对象。'); }
  }
  function json(res, status, value) { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(value)); }
  function revoked(id) {
    auth.revoke(id);
    workbench.close(id).catch(e => options.log?.(e));
    for (const c of clients) if (c.device?.id === id) { c.send({ type: 'revoked' }); c.ws.close(4003, 'Device revoked'); c.alive = false; sessions.detach(c); }
    sendAll({ type: 'devices', devices: auth.list() });
  }
  async function handle(req, res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; worker-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' blob:; font-src 'self'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    if (!checkHost(req) || !allowedOrigin(req.headers.origin)) return json(res, 403, { error: 'ORIGIN_DENIED', message: '访问来源未授权，请检查 publicUrl 配置。' });
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'no-store');
      if (url.pathname === '/api/health' && req.method === 'GET') return json(res, 200, { name: 'Connection', version: VERSION, serverId: auth.serverId, authMode: password.configured ? 'password' : 'pairing', requireUsername: password.requireUsername });
      if (url.pathname === '/api/update' && req.method === 'GET') return json(res, 200, publicUpdateInfo(ROOT, VERSION));
      if (url.pathname === '/api/update/apk' && ['GET', 'HEAD'].includes(req.method)) {
        const apk = resolveLocalApk(ROOT);
        if (!apk.available || !apk.filePath) throw new AppError('NOT_FOUND', '电脑端暂无可推送的 APK 安装包。', 404);
        res.writeHead(200, { 'Content-Type': 'application/vnd.android.package-archive', 'Content-Length': String(apk.bytes), 'X-APK-SHA256': apk.sha256, 'Content-Disposition': `attachment; filename="${apk.fileName.replace(/[^a-zA-Z0-9._-]/g, '_')}"`, 'Cache-Control': 'no-store' });
        if (req.method === 'HEAD') res.end(); else createReadStream(apk.filePath).pipe(res);
        return;
      }
      if (url.pathname.startsWith('/api/admin/')) {
        if (!equalSecret(req.headers['x-connection-admin'], adminSecret)) throw new AppError('FORBIDDEN', '此操作只能由电脑上的管理脚本执行。', 403);
        if (req.method !== 'POST') throw new AppError('METHOD', '请使用 POST。', 405);
        const input = await body(req);
        if (url.pathname === '/api/admin/pair') return json(res, 200, { ...auth.newPairing(), url: origin });
        if (url.pathname === '/api/admin/devices') return json(res, 200, { devices: auth.list() });
        if (url.pathname === '/api/admin/revoke') { revoked(input.deviceId); return json(res, 200, { ok: true }); }
        if (url.pathname === '/api/admin/stop') { json(res, 200, { ok: true }); setTimeout(() => close(), 50); return; }
        throw new AppError('NOT_FOUND', '接口不存在。', 404);
      }
      rateLimit(req);
      if (req.method !== 'POST') throw new AppError('METHOD', '请使用 POST。', 405);
      const input = await body(req);
      if (url.pathname === '/api/login') return json(res, 200, await auth.login(input));
      if (url.pathname === '/api/pair') return json(res, 200, auth.pair(input));
      if (url.pathname === '/api/challenge') return json(res, 200, auth.challenge(input.deviceId));
      if (url.pathname === '/api/auth') return json(res, 200, auth.authenticate(input));
      throw new AppError('NOT_FOUND', '接口不存在。', 404);
    }
    if (!['GET', 'HEAD'].includes(req.method)) throw new AppError('METHOD', '请求方法无效。', 405);
    let path;
    try { path = decodeURIComponent(url.pathname); } catch { throw new AppError('INVALID_PATH', '路径无效。'); }
    if (path.includes('\\') || path.includes('\0') || path.split('/').includes('..')) throw new AppError('INVALID_PATH', '路径无效。');
    const file = vendor[path] || join(ROOT, 'web', path === '/' ? 'index.html' : path);
    const isVendor = Object.hasOwn(vendor, path);
    if (!isVendor && !file.startsWith(join(ROOT, 'web') + (process.platform === 'win32' ? '\\' : '/'))) throw new AppError('NOT_FOUND', '文件不存在。', 404);
    if (!existsSync(file) || !statSync(file).isFile() || !mime[extname(file)]) throw new AppError('NOT_FOUND', '文件不存在。', 404);
    res.writeHead(200, { 'Content-Type': mime[extname(file)], 'Cache-Control': 'no-cache' });
    if (req.method === 'HEAD') res.end(); else createReadStream(file).pipe(res);
  }
  const listener = (req, res) => handle(req, res).catch(e => {
    if (!(e instanceof AppError)) options.log?.(e);
    if (!res.headersSent) json(res, e.status || 500, { error: e.code || 'INTERNAL', message: messageText(e) }); else res.end();
  });
  const server = options.tls ? https.createServer({ cert: readFileSync(options.tls.cert), key: readFileSync(options.tls.key) }, listener) : http.createServer(listener);
  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024 * 1024, perMessageDeflate: false });
  server.on('upgrade', (req, socket, head) => {
    if (req.url !== '/ws' || !checkHost(req) || !allowedOrigin(req.headers.origin) || clients.size >= 40) { socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); return; }
    wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
  });
  wss.on('connection', ws => {
    const c = { ws, id: randomUUID(), device: null, sessionId: null, alive: true, pong: true, pending: 0, chain: Promise.resolve(), inputWindow: Date.now(), inputBytes: 0, commands: 0,
      send(message) {
        if (ws.readyState !== WebSocket.OPEN) return;
        if (ws.bufferedAmount > 2 * 1024 * 1024) { ws.close(1013, 'Slow client; reconnect for snapshot'); return; }
        ws.send(JSON.stringify(message));
      }
    };
    clients.add(c);
    const deadline = setTimeout(() => { if (!c.device) ws.close(4001, 'Authentication required'); }, 5000);
    ws.on('pong', () => { c.pong = true; });
    ws.on('error', () => {});
    ws.on('close', () => { clearTimeout(deadline); c.alive = false; sessions.detach(c); clients.delete(c); });
    async function dispatch(m) {
      if (!c.alive) return;
      if (typeof m.type !== 'string') throw new AppError('PROTOCOL', '缺少消息类型。');
      if (!c.device) {
        if (m.type !== 'auth') throw new AppError('AUTH_FAILED', '请先验证身份。', 401);
        c.device = auth.consumeTicket(m.ticket); clearTimeout(deadline);
        c.send({ type: 'ready', deviceId: c.device.id, deviceName: c.device.name, serverId: auth.serverId, sessions: sessions.list() });
        return;
      }
      if (!auth.device(c.device.id)) { ws.close(4003, 'Device revoked'); return; }
      if (Date.now() - c.inputWindow > 1000) { c.inputWindow = Date.now(); c.inputBytes = 0; c.commands = 0; }
      c.inputBytes += typeof m.data === 'string' ? Buffer.byteLength(m.data) : 0;
      if (++c.commands > 300 || c.inputBytes > 128 * 1024) throw new AppError('RATE_LIMIT', '输入过快，请稍后重试。', 429);
      switch (m.type) {
        case 'workbench': {
          if (typeof m.requestId !== 'string' || !/^[a-zA-Z0-9_-]{8,80}$/.test(m.requestId)) throw new AppError('PROTOCOL','请求标识无效。');
          if ((c.workPending || 0) >= 4) throw new AppError('BUSY','文件任务繁忙，请稍后重试。');
          c.workPending = (c.workPending || 0) + 1;
          workbench.dispatch(c.device.id,m).then(result => {
            if (c.alive && auth.device(c.device.id)) c.send({ type:'workbench',requestId:m.requestId,result });
          }).catch(e => {
            if (c.alive && auth.device(c.device.id)) c.send({ type:'error',requestId:m.requestId,code:e.code,message:messageText(e) });
          }).finally(() => { c.workPending--; });
          break;
        }
        case 'browse': {
          if (typeof m.requestId !== 'string' || !/^[a-zA-Z0-9_-]{8,80}$/.test(m.requestId)) throw new AppError('INVALID_BROWSE', '文件夹请求标识无效。');
          if (Date.now() - (c.lastBrowse || 0) < 120) throw new AppError('RATE_LIMIT', '文件夹请求过于频繁，请稍后重试。', 429);
          c.lastBrowse = Date.now();
          // Run the bounded, read-only scan separately so it cannot block terminal input.
          if (c.browsing) throw new AppError('BROWSE_BUSY', '正在读取文件夹，请稍候再试。');
          c.browsing = true;
          folders.list(m).then(result => {
            if (c.alive && auth.device(c.device.id)) c.send({ type: 'folders', requestId: m.requestId, ...result });
          }).catch(error => {
            if (c.alive && auth.device(c.device.id)) c.send({ type: 'error', requestId: m.requestId, code: error.code || 'FOLDER_UNAVAILABLE', message: messageText(error) });
          }).finally(() => { c.browsing = false; });
          break;
        }
        case 'list': c.send({ type: 'sessions', sessions: sessions.list() }); break;
        case 'create': { const s = sessions.create(m); await sessions.attach(c, s.id); break; }
        case 'attach': await sessions.attach(c, m.sessionId); break;
        case 'detach': sessions.detach(c); break;
        case 'claim': sessions.claim(c, m.sessionId); break;
        case 'resize': await sessions.resize(c, m.sessionId, m.cols, m.rows); break;
        case 'input': { const result = sessions.input(c, m); c.send({ type: 'inputAck', inputId: m.inputId, ...result }); break; }
        case 'stop': sessions.stop(c, m.sessionId); break;
        case 'remove': await sessions.remove(m.sessionId); break;
        case 'devices': c.send({ type: 'devices', devices: auth.list() }); break;
        case 'revoke': revoked(m.deviceId); break;
        case 'ping': c.send({ type: 'pong' }); break;
        case 'updateInfo': c.send({ type: 'updateInfo', ...publicUpdateInfo(ROOT, VERSION) }); break;
        default: throw new AppError('PROTOCOL', '未知消息类型。');
      }
    }
    ws.on('message', (raw, binary) => {
      if (!c.device && raw.length > 8192) { ws.close(1008,'Authentication message too large'); return; }
      if (++c.pending > 128 || binary) { ws.close(1008, 'Invalid or excessive messages'); return; }
      c.chain = c.chain.then(async () => {
        let m;
        try { m = JSON.parse(raw.toString()); if (!m || typeof m !== 'object' || Array.isArray(m)) throw new Error(); }
        catch { throw new AppError('PROTOCOL', '消息必须为 JSON 对象。'); }
        try { await dispatch(m); }
        catch (e) {
          if (!(e instanceof AppError)) options.log?.(e);
          c.send({ type: 'error', code: e.code || 'INTERNAL', message: messageText(e), requestId: typeof m.requestId === 'string' ? m.requestId.slice(0, 80) : undefined });
          if (!c.device) ws.close(4001, 'Authentication failed');
        }
      }).catch(() => ws.close(1008, 'Invalid message')).finally(() => { c.pending--; });
    });
  });
  const heartbeat = setInterval(() => {
    auth.prune();
    for (const c of clients) { if (!c.pong) { c.ws.terminate(); continue; } c.pong = false; c.ws.ping(); }
  }, 20_000);
  heartbeat.unref();
  await new Promise((done, reject) => { server.once('error', reject); server.listen(port, host, done); });
  actualPort = server.address().port;
  origin = options.publicUrl || `${options.tls ? 'https' : 'http'}://127.0.0.1:${actualPort}`;
  const parsed = new URL(origin);
  if (parsed.username || parsed.password || parsed.pathname !== '/' || parsed.search || parsed.hash || !['http:', 'https:'].includes(parsed.protocol) || (parsed.protocol === 'http:' && !['127.0.0.1', 'localhost'].includes(parsed.hostname))) {
    clearInterval(heartbeat); server.close(); throw new Error('publicUrl 必须为 HTTPS 站点根地址；HTTP 仅允许 localhost。');
  }
  origin = parsed.origin;
  if (options.writeRuntime !== false) atomicJson(join(dataDir, 'runtime.json'), { port: actualPort, host, tls: !!options.tls, adminSecret, pid: process.pid, publicUrl: origin, serverId: auth.serverId });
  const pairing = password.configured ? null : auth.newPairing();
  async function close() {
    if (closing) return;
    closing = true; clearInterval(heartbeat);
    for (const c of clients) { c.send({ type: 'shutdown' }); c.alive = false; c.ws.close(1001, 'Agent stopped'); }
    const consolesClosed = sessions.close();
    const tasksClosed = workbench.close();
    setTimeout(() => { for (const c of clients) c.ws.terminate(); }, 100).unref();
    await new Promise(done => server.close(done));
    wss.close();
    await consolesClosed;
    await tasksClosed;
  }
  return { auth, sessions, workbench, server, port: actualPort, origin, adminSecret, pairing, close, revoked };
}
