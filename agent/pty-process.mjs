import { fork } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';

/** One worker owns one native console. Worker lifetime bounds native handle cleanup. */
export function spawnPty(file, args, options) {
  const child = fork(fileURLToPath(new URL('./pty-worker.mjs', import.meta.url)), [], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'], windowsHide: true });
  const events = new EventEmitter();
  let exited = false;
  let stopping = false;
  let killTimer;
  const notifyExit = code => { if (!exited) { exited = true; events.emit('exit', { exitCode: code }); } };
  const closed = new Promise(resolve => child.once('exit', code => { clearTimeout(killTimer); notifyExit(code ?? 1); resolve(); }));
  const send = message => { if (!exited && child.connected) child.send(message, error => { if (error) notifyExit(1); }); };
  child.on('message', m => { if (m.type === 'data') events.emit('data', m.data); else if (m.type === 'exit') notifyExit(m.exitCode); });
  child.on('error', error => { events.emit('data', `\r\n[Connection] ${error.message}\r\n`); notifyExit(1); });
  child.stderr.on('data', data => process.stderr.write(data));
  send({ type: 'start', file, args, options });
  return {
    closed,
    onData(fn) { events.on('data', fn); return { dispose: () => events.off('data', fn) }; },
    onExit(fn) { events.on('exit', fn); return { dispose: () => events.off('exit', fn) }; },
    write(data) { send({ type: 'input', data }); },
    resize(cols, rows) { send({ type: 'resize', cols, rows }); },
    pause() { send({ type: 'pause' }); },
    resume() { send({ type: 'resume' }); },
    kill() {
      if (exited || stopping) return;
      stopping = true; send({ type: 'stop' });
      killTimer = setTimeout(() => { if (child.exitCode === null) child.kill(); }, 8000);
      killTimer.unref();
    }
  };
}
