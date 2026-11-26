import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { AppError } from './auth.mjs';
import { spawnPty } from './pty-process.mjs';
import { powershellArgs } from './powershell-startup.mjs';

const require = createRequire(import.meta.url);
const { Terminal } = require('@xterm/headless');
const { SerializeAddon } = require('@xterm/addon-serialize');
// Remote terminals (xterm.js) reply to OSC 4/10/11/12 palette queries with
// rgb:... sequences. Over Tailscale latency on Windows ConPTY, TUI color probes
// (such as Codex) time out before the reply returns and dump it into the prompt.
export function stripTerminalColorReplies(value) {
  if (typeof value !== 'string' || value.length === 0) return '';
  return value.replace(/(?:\x1b\]|\x9d)(?:10|11|12|4;\d{1,3})(?:;rgba?:[\da-f]{1,4}\/[\da-f]{1,4}\/[\da-f]{1,4}(?:\/[\da-f]{1,4})?)+(?:\x07|\x1b\\|\x9c)/gi, '');
}
export function dimensions(cols, rows) {
  if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 20 || cols > 300 || rows < 5 || rows > 120) throw new AppError('INVALID_SIZE', '终端尺寸应为 20–300 列、5–120 行。');
  return { cols, rows };
}
export function shellSpec(shell = 'powershell') {
  const system = process.env.SystemRoot || 'C:\\Windows';
  if (shell === 'cmd') return { file: join(system, 'System32', 'cmd.exe'), args: ['/Q'] };
  if (shell !== 'powershell') throw new AppError('INVALID_SHELL', '首版支持 PowerShell 和 CMD。');
  const pwsh = join(process.env.ProgramFiles || 'C:\\Program Files', 'PowerShell', '7', 'pwsh.exe');
  return { file: existsSync(pwsh) ? pwsh : join(system, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), args: powershellArgs() };
}

export class SessionManager {
  constructor({ spawn, onChange = () => {}, maxSessions = 8, defaultCwd = homedir() } = {}) {
    this.spawn = spawn || spawnPty;
    this.onChange = onChange;
    this.maxSessions = maxSessions;
    this.defaultCwd = defaultCwd;
    this.sessions = new Map();
  }
  list() { return [...this.sessions.values()].map(s => this.info(s)); }
  info(s) { return { id: s.id, title: s.title, shell: s.shell, cwd: s.cwd, cols: s.cols, rows: s.rows, status: s.status, createdAt: s.createdAt, exitCode: s.exitCode, controller: s.controller?.device.name || null }; }
  get(id) { const s = this.sessions.get(id); if (!s) throw new AppError('SESSION_UNKNOWN', '会话不存在，Agent 可能已重启。', 404); return s; }
  create({ shell = 'powershell', cwd, title, cols = 80, rows = 24 } = {}) {
    if (this.sessions.size >= this.maxSessions) throw new AppError('SESSION_LIMIT', `最多保留 ${this.maxSessions} 个会话，请删除已结束会话。`);
    dimensions(cols, rows);
    const spec = shellSpec(shell);
    if (cwd !== undefined && (typeof cwd !== 'string' || cwd.length > 4096)) throw new AppError('INVALID_CWD', '工作目录格式无效。');
    const dir = resolve(cwd || this.defaultCwd);
    try { if (!statSync(dir).isDirectory()) throw new Error(); } catch { throw new AppError('INVALID_CWD', '工作目录不存在或无法访问。'); }
    if (title !== undefined && (typeof title !== 'string' || title.length > 60 || /[\x00-\x1f]/.test(title))) throw new AppError('INVALID_TITLE', '会话名称最多 60 个字符。');
    const headless = new Terminal({ cols, rows, scrollback: 3000, allowProposedApi: true });
    const serializer = new SerializeAddon();
    headless.loadAddon(serializer);
    const env = { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor' };
    for (const k of Object.keys(env)) if (k.startsWith('CONNECTION_')) delete env[k];
    let pty;
    try { pty = this.spawn(spec.file, spec.args, { name: 'xterm-256color', cols, rows, cwd: dir, env, useConpty: true, useConptyDll: true }); }
    catch (e) { headless.dispose(); throw new AppError('SPAWN_FAILED', `无法启动终端：${e.message}`); }
    const s = { id: randomUUID(), title: title?.trim() || (shell === 'cmd' ? 'CMD' : 'PowerShell'), shell, cwd: dir, cols, rows, status: 'running', createdAt: Date.now(), pty, headless, serializer, clients: new Set(), controller: null, queue: Promise.resolve(), seq: 0, queuedBytes: 0, paused: false, seenInputs: new Map() };
    this.sessions.set(s.id, s);
    // With no input owner, answer terminal queries so offline applications can continue.
    // With an attached owner, its terminal supplies the responses through the normal input path.
    headless.onData(data => {
      if (!s.controller && s.status === 'running') {
        const clean = stripTerminalColorReplies(data);
        if (clean) pty.write(clean);
      }
    });
    pty.onData(data => {
      const size = Buffer.byteLength(data);
      s.queuedBytes += size;
      if (s.queuedBytes > 512 * 1024 && !s.paused) { s.paused = true; pty.pause(); }
      this.enqueue(s, async () => {
        await new Promise(done => headless.write(data, done));
        s.seq++;
        this.broadcast(s, { type: 'output', sessionId: s.id, seq: s.seq, data });
      }).finally(() => {
        s.queuedBytes -= size;
        if (s.paused && s.queuedBytes < 128 * 1024 && s.status === 'running') { s.paused = false; pty.resume(); }
      }).catch(() => {});
    });
    pty.onExit(({ exitCode }) => {
      this.enqueue(s, () => {
        s.status = 'exited'; s.exitCode = exitCode; s.controller = null;
        this.broadcast(s, { type: 'exit', sessionId: s.id, exitCode });
        this.changed();
      }).catch(() => {});
    });
    this.changed();
    return this.info(s);
  }
  enqueue(s, fn) {
    const next = s.queue.then(fn);
    s.queue = next.catch(() => {});
    return next;
  }
  changed() { this.onChange(this.list()); }
  broadcast(s, message) { for (const client of s.clients) client.send(message); }
  async attach(client, id) {
    this.detach(client);
    const s = this.get(id);
    await this.enqueue(s, () => {
      if (!client.alive) return;
      s.clients.add(client); client.sessionId = id;
      if (!s.controller && s.status === 'running') s.controller = client;
      client.send({ type: 'snapshot', session: this.info(s), seq: s.seq, data: s.serializer.serialize(), historyLimit: 3000 });
      this.ownership(s);
    });
    this.changed();
  }
  detach(client) {
    const s = this.sessions.get(client.sessionId);
    if (s) {
      s.clients.delete(client);
      if (s.controller === client) { s.controller = null; this.ownership(s); this.changed(); }
    }
    client.sessionId = null;
  }
  ownership(s) { for (const c of s.clients) c.send({ type: 'control', sessionId: s.id, writable: s.controller === c && s.status === 'running', controller: s.controller?.device.name || null }); }
  claim(client, id) {
    const s = this.get(id);
    if (!s.clients.has(client)) throw new AppError('NOT_ATTACHED', '请先打开会话。');
    if (s.status !== 'running') throw new AppError('SESSION_ENDED', '会话已经结束。');
    s.controller = client; this.ownership(s); this.changed();
  }
  async resize(client, id, cols, rows) {
    const s = this.get(id); this.requireControl(client, s); dimensions(cols, rows);
    await this.enqueue(s, () => {
      this.requireControl(client, s);
      s.pty.resize(cols, rows); s.headless.resize(cols, rows); s.cols = cols; s.rows = rows;
      this.broadcast(s, { type: 'resized', sessionId: id, cols, rows });
    });
  }
  requireControl(client, s) {
    if (s.status !== 'running') throw new AppError('SESSION_ENDED', '会话已经结束。');
    if (s.controller !== client) throw new AppError('READ_ONLY', '当前为只读模式，请先取得输入权。', 403);
  }
  input(client, { sessionId, inputId, data }) {
    const s = this.get(sessionId); this.requireControl(client, s);
    if (typeof inputId !== 'string' || !/^[a-zA-Z0-9_-]{8,80}$/.test(inputId) || typeof data !== 'string' || Buffer.byteLength(data) > 32768) throw new AppError('INVALID_INPUT', '输入无效或超过 32 KB。');
    const key = `${client.device.id}:${inputId}`;
    if (s.seenInputs.has(key)) return { duplicate: true };
    const clean = stripTerminalColorReplies(data);
    if (clean) s.pty.write(clean);
    s.seenInputs.set(key, true);
    if (s.seenInputs.size > 2048) s.seenInputs.delete(s.seenInputs.keys().next().value);
    return { duplicate: false };
  }
  stop(client, id) { const s = this.get(id); this.requireControl(client, s); s.pty.kill(); }
  async remove(id) {
    const s = this.get(id);
    if (s.status === 'running') throw new AppError('SESSION_RUNNING', '请先结束会话再删除。');
    await s.queue;
    for (const c of s.clients) { c.sessionId = null; c.send({ type: 'removed', sessionId: id }); }
    s.clients.clear(); s.headless.dispose(); this.sessions.delete(id); this.changed();
  }
  async close() {
    for (const s of this.sessions.values()) if (s.status === 'running') { try { s.pty.kill(); } catch {} }
    await Promise.all([...this.sessions.values()].map(async s => { await s.pty.closed; await s.queue; s.headless.dispose(); }));
  }
}
