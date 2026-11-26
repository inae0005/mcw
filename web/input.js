// Reject malformed generated protocol replies without altering user text such as
// "echo NaN". No numeric conversion ever runs on a command editor's contents.
export function validTerminalInput(value) {
  if (typeof value !== 'string' || value.length === 0) return false;
  if (/^\x1b\[[?<>=>]?[\d;:.-]*(?:NaN|undefined|Infinity)(?:[\d;:.-]|NaN|undefined|Infinity)*[A-Za-z~_]$/.test(value)) return false;
  if (/^\x1bP[01]\$r(?:NaN|undefined|Infinity) q\x1b\\$/.test(value)) return false;
  return true;
}

// Codex and some other TUIs probe OSC 4/10/11/12 for the terminal palette. Over
// remote links on Windows ConPTY, xterm.js's replies can arrive after the probe
// times out and be read as prompt text, so discard these replies unconditionally
// while preserving ANSI output rendering.
export function stripTuiColorReplies(value) {
  if (typeof value !== 'string' || value.length === 0) return '';
  return value.replace(/(?:\x1b\]|\x9d)(?:10|11|12|4;\d{1,3})(?:;rgba?:[\da-f]{1,4}\/[\da-f]{1,4}\/[\da-f]{1,4}(?:\/[\da-f]{1,4})?)+(?:\x07|\x1b\\|\x9c)/gi, '');
}

// xterm.js 6.1 beta passes GestureEvent (missing clientX/clientY) into mouse
// wheel reporting during touch scroll on mobile TUIs, emitting \x1b[<64;NaN;NaNM.
// Repair wheel events to valid 1;1 coordinates and drop other NaN mouse events.
export function sanitizeTerminalData(value) {
  const withoutColors = stripTuiColorReplies(value);
  if (!withoutColors) return '';
  return withoutColors.replace(/\x1b\[<(\d+);(?:NaN|undefined|Infinity);(?:NaN|undefined|Infinity)([mM])/g, (_, code, suffix) => {
    const n = Number(code);
    return Number.isInteger(n) && (n & 64) ? `\x1b[<${n};1;1${suffix}` : '';
  });
}

export function commandInput(text, bracketedPaste = false) {
  if (typeof text !== 'string') throw new TypeError('Command must be text.');
  const content = text.replace(/[\r\n]+$/, '').replace(/\r?\n/g, '\r');
  // Match xterm's paste convention, but do not mutate its hidden IME textarea.
  return (bracketedPaste ? `\x1b[200~${content}\x1b[201~` : content) + '\r';
}

// In bracketed-paste TUIs (such as Codex, Claude Code, and AGY CLI), sending
// \x1b[200~...\x1b[201~ and \r in the same PTY write can be absorbed as a
// newline/paste burst instead of submitting slash commands like /model.
// Sending bare "/" opens the interactive slash menu without pressing Enter.
export function commandInputParts(text, bracketedPaste = false) {
  if (typeof text !== 'string') throw new TypeError('Command must be text.');
  const content = text.replace(/[\r\n]+$/, '').replace(/\r?\n/g, '\r');
  if (!bracketedPaste) return [`${content}\r`];
  if (content.trim() === '/') return ['/'];
  return [`\x1b[200~${content}\x1b[201~`, '\r'];
}

// Live-sync ASCII "/command" prefixes from the mobile composer directly into
// bracketed-paste CLIs (Codex, Claude Code, AGY) so users can filter long slash
// menus in real time without leaving the Chinese-friendly composer.
export function slashSyncDiff(synced, next) {
  if (typeof synced !== 'string' || typeof next !== 'string') return { seq: '', nextSynced: '' };
  if (next === '') return { seq: '\x7f'.repeat(synced.length), nextSynced: '' };
  if (!/^\/[a-zA-Z0-9_.:-]*$/.test(next)) return { seq: '', nextSynced: synced };
  let common = 0;
  while (common < synced.length && common < next.length && synced[common] === next[common]) common++;
  return { seq: '\x7f'.repeat(synced.length - common) + next.slice(common), nextSynced: next };
}

export function composerSubmitParts(text, { bracketedPaste = false, synced = '', pressEnter = true } = {}) {
  if (typeof text !== 'string') throw new TypeError('Command must be text.');
  const content = text.replace(/[\r\n]+$/, '').replace(/\r?\n/g, '\r');
  if (!synced) {
    if (!pressEnter) return content ? [content] : [];
    return commandInputParts(text, bracketedPaste);
  }
  let common = 0;
  while (common < synced.length && common < content.length && synced[common] === content[common]) common++;
  const del = '\x7f'.repeat(synced.length - common);
  const tail = content.slice(common);
  if (!pressEnter) {
    const out = del + tail;
    return out ? [out] : [];
  }
  if (!del && !tail) return ['\r'];
  if (!bracketedPaste) return [`${del}${tail}\r`];
  const body = tail ? `${del}\x1b[200~${tail}\x1b[201~` : del;
  return [body, '\r'];
}

export function terminalKeyInput(key, applicationCursorKeys = false) {
  const prefix = applicationCursorKeys ? '\x1bO' : '\x1b[';
  const map = {
    slash: '/',
    esc: '\x1b',
    tab: '\t',
    'shift-tab': '\x1b[Z',
    backspace: '\x7f',
    ctrlc: '\x03',
    ctrlz: '\x1a',
    ctrld: '\x04',
    up: `${prefix}A`,
    down: `${prefix}B`,
    right: `${prefix}C`,
    left: `${prefix}D`,
    home: `${prefix}H`,
    end: `${prefix}F`,
    enter: '\r'
  };
  return map[key] || '';
}

// A replacement socket can attach before the disconnected socket releases its
// input lease. Wait for that release, then attach again (never force a claim).
export class InputRecovery {
  sessionId = null;
  reset() { this.sessionId = null; }
  disconnected(session, writable) {
    if (writable && session?.status === 'running') this.sessionId = session.id;
  }
  shouldAttach(control, session) {
    if (control.sessionId !== session?.id) return false;
    if (control.writable || session.status !== 'running' || this.sessionId !== session.id) {
      this.reset(); return false;
    }
    if (control.controller != null) return false;
    const recover = this.sessionId === session.id;
    this.reset(); return recover;
  }
}
