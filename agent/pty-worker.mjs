import { createRequire } from 'node:module';
const { spawn } = createRequire(import.meta.url)('node-pty');
let pty;
let stopped = false;
let parentPaused = false;
let ipcPaused = false;
function finish(exitCode) {
  if (stopped) return;
  stopped = true;
  const done = () => process.exit(0);
  if (process.connected) process.send({ type: 'exit', exitCode }, done); else done();
  setTimeout(done, 500).unref();
}
process.on('message', message => {
  try {
    if (message.type === 'start' && !pty) {
      pty = spawn(message.file, message.args, message.options);
      pty.onData(data => {
        if (!process.connected || stopped) return;
        const drained = process.send({ type: 'data', data }, () => {
          if (ipcPaused && !stopped) { ipcPaused = false; if (!parentPaused) pty.resume(); }
        });
        if (!drained && !ipcPaused) { ipcPaused = true; pty.pause(); }
      });
      pty.onExit(({ exitCode }) => finish(exitCode));
    } else if (pty && !stopped) {
      if (message.type === 'input') pty.write(message.data);
      else if (message.type === 'resize') pty.resize(message.cols, message.rows);
      else if (message.type === 'pause') { parentPaused = true; pty.pause(); }
      else if (message.type === 'resume') { parentPaused = false; if (!ipcPaused) pty.resume(); }
      else if (message.type === 'stop') pty.kill();
    }
  } catch (e) {
    if (process.connected) process.send({ type: 'data', data: `\r\n[Connection] 终端错误：${e.message}\r\n` });
    if (pty && !stopped) { try { pty.kill(); } catch {} }
    finish(1);
  }
});
process.on('disconnect', () => {
  if (pty && !stopped) { try { pty.kill(); } catch {} }
  setTimeout(() => process.exit(0), 1500).unref();
});
