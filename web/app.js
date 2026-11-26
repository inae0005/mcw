import { isNative, baseUrl, setBaseUrl, api, publicKey, sign, savedDevice, saveDevice, forgetDevice, savedUsername, saveUsername, launchLoginRequired, setLaunchLoginRequired, isSessionUnlocked, markSessionUnlocked, clearSessionUnlocked, appVersion, installNativeUpdate, copyText } from './identity.js';
import { terminalThemes, recommendedFont, applyTheme, measureTerminal, preserveTerminalExtent, terminalText, enableTerminalPanning, trackViewport } from './display.js';
import { FolderPicker } from './folders.js';
import { validTerminalInput, sanitizeTerminalData, composerSubmitParts, slashSyncDiff, terminalKeyInput, InputRecovery } from './input.js';
import { TerminalGroups } from './terminals.js';
import { Workbench } from './workbench.js';

const $ = id => document.getElementById(id);
let device = savedDevice();
let socket;
let connected = false;
let connecting = false;
let wanted = false;
let retryTimer;
let pingTimer;
let networkTimer;
let retries = 0;
let generation = 0;
let term;
let session;
let sessions = [];
let writable = false;
const inputRecovery = new InputRecovery();
let lastSeq = 0;
let restoreId = localStorage.getItem(`connection-session:${baseUrl()}`);
const terminalGroups = new TerminalGroups(localStorage, `connection-terminal-groups:${baseUrl()}`);
let activeRole = 'standalone';
let createTarget = 'standalone';
let pendingAttachId = null;
let inputPending = new Map();
let fontSize = Math.max(10, Math.min(22, Number(localStorage.getItem('connection-font')) || recommendedFont()));
let theme = applyTheme(localStorage.getItem('connection-theme'));
let widthMode = localStorage.getItem('connection-width') || 'auto';
if (!['auto', '80', '120'].includes(widthMode)) widthMode = 'auto';
let resizeRequested;
const requests = new Map();
let toastTimer;
let resizeTimer;
let confirmResolve;
let deferredInstall;
let createPending = false;
const mobileInput = isNative || /Android|iPhone|iPad/.test(navigator.userAgent) || matchMedia('(pointer: coarse)').matches;
let directMobileInput = localStorage.getItem('connection-direct-mobile-input') === 'true';
let editorComposing = false;
let syncedSlash = '';
let tuiMode = false;
let previousTuiSettings = null;
let latestUpdate = null;
let updateNotified = false;
const localAppVersion = appVersion();
const needsLaunchLogin = () => !device || (launchLoginRequired() && !isSessionUnlocked());

function toast(text, duration = 6000) { $('toast').textContent = text; $('toast').hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('toast').hidden = true; }, duration); }
function status(text, kind = '') { $('status').textContent = text; $('status').className = `status ${kind}`; }
function confirmAction(title, description) {
  if (confirmResolve) confirmResolve(false);
  $('confirm-title').textContent = title; $('confirm-description').textContent = description;
  if (!$('confirm-dialog').open) $('confirm-dialog').showModal();
  return new Promise(resolve => { confirmResolve = resolve; });
}
function finishConfirm(value) { $('confirm-dialog').close(); confirmResolve?.(value); confirmResolve = null; }
$('confirm-no').onclick = () => finishConfirm(false);
$('confirm-yes').onclick = () => finishConfirm(true);
$('confirm-dialog').addEventListener('cancel', event => { event.preventDefault(); finishConfirm(false); });
for (const button of document.querySelectorAll('[data-close]')) button.onclick = () => $(button.dataset.close).close();

function refreshUi() {
  const showLogin = needsLaunchLogin();
  document.body.classList.toggle('has-session', !!session);
  $('pair-form').hidden = !showLogin;
  $('paired-welcome').hidden = showLogin;
  $('welcome').hidden = connected || !!session;
  $('terminal-panel').hidden = !session;
  $('empty-state').hidden = !connected || !!session;
  $('connect-button').hidden = showLogin || connected || connecting;
  $('disconnect-button').hidden = !connected && !connecting && !wanted;
  $('new-session').disabled = !connected || createPending;
  $('open-project').disabled = !connected || createPending;
  $('browse-cwd').disabled = !connected;
  $('devices-button').disabled = !connected;
  $('device-label').textContent = device ? `当前设备：${device.name}` : '尚未登录';
  $('send-command').disabled = !connected || !writable;
  $('type-command').disabled = !connected || !writable;
  $('command-input').readOnly = !connected || !writable;
  $('stop-session').disabled = !connected || !writable;
  $('claim-button').hidden = !connected || writable || !session || session.status !== 'running';
  $('terminal-tui-toggle').disabled = !session || (!tuiMode && (!connected || !writable));
  $('copy-button').disabled = !session;
  for (const button of $('keybar').querySelectorAll('button')) button.disabled = !connected || !writable;
  updateTerminalInput();
  workbench.connection(connected);
}
function updateTerminalInput() {
  if (!term?.textarea) return;
  const buffered = mobileInput && !directMobileInput;
  term.textarea.readOnly = !writable || buffered;
  term.textarea.inputMode = buffered ? 'none' : 'text';
}
function closeSidebar() { $('sidebar').classList.remove('open'); $('sidebar-backdrop').hidden = true; $('sidebar-toggle').setAttribute('aria-expanded', 'false'); }
function cancelRequests() {
  for (const request of requests.values()) { clearTimeout(request.timer); request.reject(new Error('连接已断开，重连后请重新打开文件夹。')); }
  requests.clear();
}
function requestFolders(payload) {
  return new Promise((resolve, reject) => {
    const requestId = crypto.randomUUID();
    const timer = setTimeout(() => { requests.delete(requestId); reject(new Error('读取文件夹超时，请重试或选择其他位置。')); }, 15000);
    requests.set(requestId, { resolve, reject, timer });
    if (!send({ type: 'browse', requestId, ...payload })) { clearTimeout(timer); requests.delete(requestId); reject(new Error('请先连接电脑。')); }
  });
}
const folderPicker = new FolderPicker({ request: requestFolders, storageKey: () => `connection-folders:${baseUrl()}` });
const workbench = new Workbench({ send, toast, confirm: confirmAction, baseUrl, copyText,
  onLayoutChange: () => fitTerminal(),
  hasTerminalFor: role => !!terminalGroups.activeFor(role, sessions),
  onTerminalRoleChange: role => syncTerminalRole(role),
  chooseFolder: () => {
    if (!connected) return toast('请先连接电脑。');
    closeSidebar();
    folderPicker.open(workbench.project?.root || localStorage.getItem(`connection-project:${baseUrl()}`) || null, path => workbench.safe(() => workbench.openProject(path)));
  },
  showTerminal: (cwd, role = 'standalone') => {
    if (cwd) openCreateDialog(role, cwd);
    refreshUi(); fitTerminal();
  }
});
function send(message) {
  if (!connected || socket?.readyState !== WebSocket.OPEN) { toast('当前未连接，输入未发送。'); return false; }
  socket.send(JSON.stringify({ requestId: crypto.randomUUID(), ...message })); return true;
}
function input(data) {
  if (!connected || !writable || !session) return false;
  if (!validTerminalInput(data)) { toast('检测到异常终端输入，本次未发送。请使用底部编辑框。'); return false; }
  if (new TextEncoder().encode(data).length > 32768) { toast('单次输入不能超过 32 KB，请分段发送。'); return; }
  if (inputPending.size > 100) { toast('电脑暂未确认输入，请等待连接恢复。'); return; }
  const id = crypto.randomUUID();
  if (send({ type: 'input', sessionId: session.id, inputId: id, data })) { inputPending.set(id, Date.now()); return true; }
  return false;
}
function disconnect() {
  inputRecovery.reset();
  syncedSlash = ''; pendingAttachId = null;
  cancelRequests();
  wanted = false; generation++; connecting = false; connected = false; writable = false; createPending = false;
  clearTimeout(retryTimer); clearTimeout(pingTimer); pingTimer = null; socket?.close(1000, 'User disconnected'); socket = null;
  if (inputPending.size) toast('部分输入未收到确认。重连后请检查终端；程序不会自动重发。');
  inputPending.clear(); status('已断开'); $('control-status').textContent = '连接已断开。电脑上的会话继续运行。'; refreshUi();
}
async function connect() {
  if (!device || connected || connecting || !baseUrl()) return;
  wanted = true; connecting = true; const attempt = ++generation;
  clearTimeout(retryTimer); status('正在连接', 'busy'); refreshUi();
  try {
    const challenge = await api('/api/challenge', { deviceId: device.deviceId });
    if (challenge.serverId !== device.serverId) throw Object.assign(new Error('电脑身份发生变化，请核实地址后重新登录。'), { code: 'IDENTITY_CHANGED' });
    const expected = `connection-v1\n${device.serverId}\n${device.deviceId}\n${challenge.challengeId}\n${challenge.nonce}`;
    if (challenge.message !== expected) throw new Error('身份验证挑战格式不正确。');
    const auth = await api('/api/auth', { deviceId: device.deviceId, challengeId: challenge.challengeId, ...await sign(expected) });
    if (attempt !== generation || !wanted) return;
    const ws = new WebSocket(baseUrl().replace(/^http/, 'ws') + '/ws'); socket = ws;
    const openTimeout = setTimeout(() => { if (!connected && socket === ws) ws.close(); }, 15_000);
    ws.onopen = () => { if (attempt !== generation) return ws.close(); ws.send(JSON.stringify({ type: 'auth', ticket: auth.ticket })); };
    ws.onmessage = event => {
      if (attempt !== generation) return;
      let m;
      try { m = JSON.parse(event.data); } catch { return ws.close(1008, 'Invalid server message'); }
      if (m.type === 'ready') clearTimeout(openTimeout);
      handle(m);
    };
    ws.onerror = () => {};
    ws.onclose = event => {
      clearTimeout(openTimeout);
      if (attempt !== generation) return;
      cancelRequests();
      syncedSlash = ''; pendingAttachId = null;
      inputRecovery.disconnected(session, writable);
      connected = false; connecting = false; writable = false; createPending = false; clearTimeout(pingTimer); pingTimer = null;
      if (inputPending.size) toast('部分输入未收到确认，请检查命令是否已执行；不会自动重发。', 10000);
      inputPending.clear();
      if (event.code === 4003) { wanted = false; workbench.reset(); forgetDevice(); device = null; session = null; term?.dispose(); term = null; toast('此设备授权已被撤销。'); }
      $('control-status').textContent = '连接中断。会话保留在电脑上，正在等待重连。';
      refreshUi(); scheduleReconnect();
    };
  } catch (e) {
    if (attempt !== generation) return;
    connecting = false;
    if (['DEVICE_UNKNOWN', 'IDENTITY_CHANGED', 'AUTH_FAILED'].includes(e.code)) {
      wanted = false; toast(e.message, 10000);
      if (['DEVICE_UNKNOWN', 'IDENTITY_CHANGED'].includes(e.code)) { workbench.reset(); forgetDevice(); device = null; session = null; term?.dispose(); term = null; }
    } else if (retries === 0) toast(e.message);
    refreshUi(); scheduleReconnect();
  }
}
function scheduleReconnect() {
  if (!wanted || !device) { status('未连接'); return; }
  const delay = Math.min(15000, 1000 * 2 ** Math.min(retries++, 4)) + Math.floor(Math.random() * 300);
  status('等待重连', 'busy'); clearTimeout(retryTimer); retryTimer = setTimeout(connect, delay);
}
function openCreateDialog(role = 'standalone', cwd = '') {
  if (!connected) return;
  createTarget = role === 'dock' ? 'dock' : 'standalone';
  $('cwd').value = cwd || (createTarget === 'dock' ? workbench.project?.root || '' : '');
  const existing = terminalGroups.listFor(createTarget, sessions).length;
  const defaultTitle = createTarget === 'dock'
    ? `${workbench.project?.name || '项目终端'}${existing ? ` ${existing + 1}` : ''}`
    : '';
  $('session-name').value = defaultTitle;
  $('session-name').placeholder = createTarget === 'dock' ? '例如：项目内置终端' : '例如：Codex / 独立终端';
  $('create-dialog').showModal();
}
function attachSession(id) {
  if (!connected || !id) return;
  if (session?.id === id || pendingAttachId === id) return;
  inputRecovery.reset();
  pendingAttachId = id;
  writable = false;
  send({ type: 'attach', sessionId: id });
}
function syncTerminalRole(role) {
  activeRole = role === 'dock' ? 'dock' : 'standalone';
  const targetId = terminalGroups.activeFor(activeRole, sessions);
  renderTerminalTabs(activeRole);
  if (targetId && connected && !createPending) attachSession(targetId);
}
function renderTerminalTabs(role = activeRole) {
  const host = $('terminal-tabs');
  if (!host) return;
  host.replaceChildren();
  const list = terminalGroups.listFor(role, sessions);
  const currentId = terminalGroups.activeFor(role, sessions);
  for (const item of list) {
    const isCurrent = item.id === currentId || item.id === session?.id;
    const tab = document.createElement('div');
    tab.className = `terminal-tab${isCurrent ? ' active' : ''}`;
    const select = document.createElement('button');
    select.className = 'terminal-tab-select';
    select.setAttribute('role', 'tab');
    select.setAttribute('aria-selected', String(isCurrent));
    select.title = `${item.title} (${item.shell})`;
    const dot = document.createElement('span'); dot.className = `dot ${item.status === 'exited' ? 'exited' : ''}`;
    const label = document.createElement('span'); label.textContent = item.title;
    select.append(dot, label);
    select.disabled = !connected;
    select.onclick = () => {
      terminalGroups.select(role, item.id);
      renderTerminalTabs(role);
      attachSession(item.id);
    };
    tab.append(select);
    if (item.status === 'exited' || (item.id === session?.id && writable)) {
      const close = document.createElement('button');
      close.className = 'terminal-tab-close';
      close.textContent = '×';
      close.setAttribute('aria-label', item.status === 'exited' ? `删除 ${item.title}` : `结束 ${item.title}`);
      close.onclick = async () => {
        if (item.status === 'exited') {
          if (await confirmAction('删除会话记录？', `“${item.title}”已结束，删除后无法再查看其终端内容。`)) send({ type: 'remove', sessionId: item.id });
        } else if (await confirmAction('结束这个终端？', `将关闭“${item.title}”的 Shell，并终止其中正在运行的任务。`)) {
          send({ type: 'stop', sessionId: item.id });
        }
      };
      tab.append(close);
    }
    host.append(tab);
  }
  const add = document.createElement('button');
  add.id = 'terminal-tab-add';
  add.className = 'terminal-tab-add';
  add.textContent = '＋';
  add.title = role === 'dock' ? '新建内置终端' : '新建独立终端';
  add.setAttribute('aria-label', add.title);
  add.disabled = !connected || createPending || sessions.length >= 8;
  add.onclick = () => openCreateDialog(role, role === 'dock' ? workbench.project?.root || '' : '');
  host.append(add);
}
function renderSessions() {
  $('session-count').textContent = `${sessions.length} / 8`;
  $('session-list').replaceChildren();
  if (!sessions.length) { const p = document.createElement('p'); p.className = 'subtle'; p.textContent = connected ? '还没有会话，点击上方按钮开始。' : '连接后查看电脑上的会话。'; $('session-list').append(p); }
  for (const item of sessions) {
    const role = terminalGroups.roleOf(item.id);
    const button = document.createElement('button'); button.className = `session-item ${session?.id === item.id ? 'active' : ''}`;
    const dot = document.createElement('span'); dot.className = `dot ${item.status === 'exited' ? 'exited' : ''}`;
    const labels = document.createElement('span'); const title = document.createElement('strong'); title.textContent = item.title;
    const roleLabel = role === 'dock' ? '内置' : '独立';
    const meta = document.createElement('small'); meta.textContent = item.status === 'running' ? `${roleLabel} · ${item.shell} · ${item.controller ? item.controller + ' 正在输入' : '运行中'}` : `${roleLabel} · 已结束 · 退出码 ${item.exitCode ?? '—'}`;
    labels.append(title, meta); button.append(dot, labels); button.disabled = !connected;
    button.onclick = () => {
      inputRecovery.reset();
      terminalGroups.select(role, item.id);
      if (role === 'dock' && workbench.project) workbench.openDock('terminal');
      else workbench.switchView('terminal');
      attachSession(item.id);
      closeSidebar();
    };
    $('session-list').append(button);
    if (item.status === 'exited') { const remove = document.createElement('button'); remove.className = 'text-button'; remove.textContent = '删除此已结束会话'; remove.onclick = async () => { if (await confirmAction('删除会话记录？', '此会话已结束，删除后无法再查看其终端内容。')) send({ type: 'remove', sessionId: item.id }); }; $('session-list').append(remove); }
  }
}
function setupTerminal(m) {
  term?.dispose(); $('terminal').replaceChildren();
  $('terminal').style.width = ''; $('terminal').style.height = '';
  resizeRequested = null;
  pendingAttachId = null;
  term = new window.Terminal({ cols: m.session.cols, rows: m.session.rows, fontSize, fontFamily: mobileInput ? 'monospace' : '"Cascadia Mono", Consolas, monospace', lineHeight: 1.2, minimumContrastRatio:1, drawBoldTextInBrightColors:true, cursorBlink: true, scrollback: 3000, convertEol: false, theme: terminalThemes[theme] });
  session = m.session; writable = false; lastSeq = m.seq; syncedSlash = '';
  if (createPending) terminalGroups.assign(session.id, createTarget);
  else terminalGroups.select(terminalGroups.roleOf(session.id), session.id);
  if (terminalGroups.roleOf(session.id) === 'standalone') {
    restoreId = session.id; localStorage.setItem(`connection-session:${baseUrl()}`, restoreId);
  }
  $('terminal-title').textContent = session.title;
  $('terminal-meta').textContent = `${session.shell} · ${session.cwd}`;
  $('session-details').textContent = `${session.title}\n${session.shell}\n初始工作目录：${session.cwd}`;
  refreshUi(); term.open($('terminal')); term.onData(data => {
    const outgoing = sanitizeTerminalData(data);
    if (outgoing) input(outgoing);
  });
  updateTerminalInput();
  term.write(m.data, () => { fitTerminal(); });
  $('control-status').textContent = session.status === 'running' ? '会话已恢复 · 最多保留最近 3000 行终端缓冲' : `会话已结束，退出码 ${session.exitCode ?? '—'}`;
  createPending = false; renderSessions(); renderTerminalTabs(activeRole); refreshUi();
}
function handle(m) {
  if (workbench.handle(m)) return;
  if (m.requestId && requests.has(m.requestId) && ['folders', 'error'].includes(m.type)) {
    const request = requests.get(m.requestId); clearTimeout(request.timer); requests.delete(m.requestId);
    if (m.type === 'error') request.reject(new Error(m.code === 'PROTOCOL' ? '电脑端仍是旧版，请先重启 Windows Agent 再使用文件夹浏览。' : m.message));
    else request.resolve(m);
    return;
  }
  switch (m.type) {
    case 'ready':
      connected = true; connecting = false; createPending = false; pendingAttachId = null; retries = 0; status('已连接', 'online');
      terminalGroups.setStorageKey(`connection-terminal-groups:${baseUrl()}`);
      sessions = m.sessions; session = null; terminalGroups.prune(sessions); refreshUi(); renderSessions(); renderTerminalTabs(activeRole);
      if (restoreId && sessions.some(s => s.id === restoreId)) {
        terminalGroups.select(terminalGroups.roleOf(restoreId), restoreId);
        attachSession(restoreId);
      } else {
        if (restoreId) { restoreId = null; toast('原会话已经结束或 Agent 已重启，请选择其他会话。'); }
        const fallback = terminalGroups.activeFor(activeRole, sessions);
        if (fallback) attachSession(fallback);
      }
      checkForUpdate(true);
      break;
    case 'updateInfo': applyUpdateInfo(m, false); break;
    case 'sessions':
      sessions = m.sessions; terminalGroups.prune(sessions); renderSessions(); renderTerminalTabs(activeRole); workbench.applyView(); break;
    case 'snapshot': setupTerminal(m); break;
    case 'output':
      if (session?.id !== m.sessionId) break;
      if (m.seq <= lastSeq) break;
      if (m.seq !== lastSeq + 1) { writable = false; send({ type: 'attach', sessionId: session.id }); break; }
      lastSeq = m.seq; term.write(m.data); break;
    case 'resized': if (session?.id === m.sessionId) { resizeRequested = null; session.cols = m.cols; session.rows = m.rows; term?.resize(m.cols, m.rows); fitTerminal(); } break;
    case 'control':
      if (session?.id !== m.sessionId) break;
      resizeRequested = null;
      writable = m.writable;
      if (inputRecovery.shouldAttach(m, session)) send({ type: 'attach', sessionId: session.id });
      $('control-status').textContent = writable ? '你拥有输入权 · 宽屏内容可左右滑动' : session.status === 'exited' ? '会话已结束 · 可滚动查看输出' : `只读 · ${m.controller || '暂无设备'} 拥有输入权 · 左右滑动查看完整行`;
      renderTerminalTabs(activeRole); refreshUi(); fitTerminal(); break;
    case 'inputAck': inputPending.delete(m.inputId); break;
    case 'pong': clearTimeout(pingTimer); pingTimer = null; break;
    case 'exit': if (session?.id === m.sessionId) { session.status = 'exited'; session.exitCode = m.exitCode; writable = false; $('control-status').textContent = `会话已结束 · 退出码 ${m.exitCode}`; renderTerminalTabs(activeRole); refreshUi(); } break;
    case 'removed':
      sessions = sessions.filter(item => item.id !== m.sessionId);
      terminalGroups.prune(sessions);
      if (session?.id === m.sessionId) { session = null; pendingAttachId = null; if (restoreId === m.sessionId) restoreId = null; term?.dispose(); term = null; }
      renderSessions(); renderTerminalTabs(activeRole); refreshUi();
      syncTerminalRole(activeRole);
      break;
    case 'devices': renderDevices(m.devices); break;
    case 'revoked': wanted = false; toast('当前设备的授权已被撤销。'); break;
    case 'shutdown': toast('Windows Agent 已停止，运行中的终端会话将结束。'); break;
    case 'error': createPending = false; toast(m.message); if (m.code === 'READ_ONLY') writable = false; refreshUi(); break;
  }
}
function fitTerminal() {
  if (!term || !session) return;
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (!term || !session) return;
    const metrics = measureTerminal(term, $('terminal-viewport'), widthMode);
    if (!metrics) return;
    preserveTerminalExtent(term, $('terminal'), metrics);
    const { cols, rows } = metrics;
    const key = `${session.id}:${cols}:${rows}`;
    if (writable && connected && key !== resizeRequested && (cols !== session.cols || rows !== session.rows)) {
      if (send({ type: 'resize', sessionId: session.id, cols, rows })) resizeRequested = key;
    }
  }, 90);
}
new ResizeObserver(fitTerminal).observe($('terminal-viewport'));
enableTerminalPanning($('terminal-viewport'));
const updateViewport = trackViewport(() => { resizeComposer(); fitTerminal(); });
document.fonts?.ready.then(fitTerminal);

$('pair-form').onsubmit = async event => {
  event.preventDefault(); $('pair-submit').disabled = true;
  try {
    if (isNative) setBaseUrl($('server-url').value.trim());
    const username = $('login-username').value.trim();
    const result = await api('/api/login', { username, password: $('login-password').value, name: $('device-name').value.trim(), publicKey: await publicKey() });
    saveDevice(result); saveUsername(username); markSessionUnlocked();
    device = result; $('toast').hidden = true; refreshUi(); await connect();
  } catch (e) { toast(e.code === 'NOT_FOUND' ? '电脑端仍是旧版，请先重启更新后的 Windows Agent，再使用账号密码登录。' : e.message); }
  finally { $('login-password').value = ''; $('pair-submit').disabled = false; }
};
$('connect-button').onclick = connect; $('welcome-connect').onclick = connect; $('disconnect-button').onclick = disconnect;
$('new-session').onclick = () => openCreateDialog('standalone');
$('empty-create').onclick = () => openCreateDialog('standalone');
function browseProject() {
  if (!connected) return;
  folderPicker.open($('cwd').value.trim() || null, path => { $('cwd').value = path; if (!$('session-name').value.trim()) $('session-name').value = (path.split(/[\\/]/).filter(Boolean).pop() || '项目终端').slice(0, 60); });
}
$('browse-cwd').onclick = browseProject;
$('open-project').onclick = () => workbench.chooseFolder();
$('create-form').onsubmit = event => {
  event.preventDefault();
  if (createPending) return;
  if (createTarget === 'dock' && workbench.project) workbench.openDock('terminal');
  else workbench.switchView('terminal');
  createPending = true;
  if (!send({ type: 'create', title: $('session-name').value.trim(), shell: $('shell').value, cwd: $('cwd').value.trim() || undefined, cols: 80, rows: 24 })) createPending = false;
  $('create-dialog').close(); closeSidebar(); refreshUi();
};
$('claim-button').onclick = async () => { if (await confirmAction('取得输入权？', '其他客户端将切换为只读，你可以继续操作此会话。')) send({ type: 'claim', sessionId: session.id }); };
$('stop-session').onclick = async () => { $('terminal-menu').close(); if (session && await confirmAction('结束这个终端？', '这会关闭 Shell，并可能终止其中正在运行的任务。如果只是暂时离开，请使用顶部“断开”。')) send({ type: 'stop', sessionId: session.id }); };
$('sidebar-toggle').onclick = () => { const open = $('sidebar').classList.toggle('open'); $('sidebar-backdrop').hidden = !open; $('sidebar-toggle').setAttribute('aria-expanded', String(open)); };
$('sidebar-backdrop').onclick = closeSidebar;
window.addEventListener('resize', () => { if (innerWidth > 700) closeSidebar(); });
function changeFont(delta) { fontSize = Math.min(22, Math.max(10, fontSize + delta)); localStorage.setItem('connection-font', String(fontSize)); $('font-value').textContent = `${fontSize}px`; if (term) { term.options.fontSize = fontSize; requestAnimationFrame(fitTerminal); } }
function setTuiMode(enabled=!tuiMode) {
  enabled=!!enabled;if(enabled===tuiMode)return;
  if(enabled){previousTuiSettings={widthMode,directMobileInput,composerHidden:$('composer').hidden,dockExpanded:workbench.dockExpanded};tuiMode=true;widthMode='80';directMobileInput=true;$('composer').hidden=true;$('composer-toggle').setAttribute('aria-pressed','false');$('terminal-tui-toggle').setAttribute('aria-pressed','true');document.body.classList.add('tui-mode');if(workbench.project&&workbench.view==='edit'&&workbench.dockOpen)workbench.dockExpanded=true;toast('TUI 输入已开启：全屏工作区、80 列、键盘直输、保留程序 ANSI 颜色。');}
  else {const old=previousTuiSettings||{widthMode,directMobileInput,composerHidden:false,dockExpanded:workbench.dockExpanded};tuiMode=false;widthMode=old.widthMode;directMobileInput=old.directMobileInput;workbench.dockExpanded=old.dockExpanded;$('composer').hidden=old.composerHidden;$('composer-toggle').setAttribute('aria-pressed',String(!old.composerHidden));$('terminal-tui-toggle').setAttribute('aria-pressed','false');document.body.classList.remove('tui-mode');previousTuiSettings=null;toast('已退出 TUI 输入模式。');}
  $('terminal-width').value=widthMode;$('mobile-input-mode').value=directMobileInput?'direct':'editor';updateTerminalInput();workbench.applyView();requestAnimationFrame(()=>{fitTerminal();if(tuiMode&&writable)term?.focus();});
}
$('terminal-tui-toggle').onclick=()=>setTuiMode();
$('return-workbench').onclick=()=>workbench.returnToWorkbench();
$('font-smaller').onclick = () => changeFont(-1); $('font-larger').onclick = () => changeFont(1);
$('font-reset').onclick = () => changeFont(recommendedFont() - fontSize);
$('font-value').textContent = `${fontSize}px`;
$('terminal-width').value = widthMode;
$('terminal-width').onchange = () => { widthMode = $('terminal-width').value; localStorage.setItem('connection-width', widthMode); resizeRequested = null; fitTerminal(); };
$('terminal-menu-button').onclick = () => { $('terminal-width').disabled = !writable; $('terminal-menu').showModal(); };
function setTheme(value) { theme = applyTheme(value); $('theme-toggle').textContent = theme === 'dark' ? '浅色' : '深色'; $('theme-select').value = theme; if (term) term.options.theme = terminalThemes[theme]; workbench.reconfigure(); }
setTheme(theme);
$('mobile-input-field').hidden = !mobileInput;
$('mobile-input-mode').value = directMobileInput ? 'direct' : 'editor';
$('mobile-input-mode').onchange = () => {
  directMobileInput = $('mobile-input-mode').value === 'direct';
  localStorage.setItem('connection-direct-mobile-input', String(directMobileInput));
  updateTerminalInput();
};
$('theme-toggle').onclick = () => setTheme(theme === 'dark' ? 'light' : 'dark');
$('theme-select').onchange = () => setTheme($('theme-select').value);
$('focus-toggle').onclick = () => { const active = document.body.classList.toggle('focus-mode'); $('focus-toggle').textContent = active ? '退出专注' : '专注'; $('focus-toggle').setAttribute('aria-pressed', String(active)); closeSidebar(); fitTerminal(); };
function resizeComposer() { const editor = $('command-input'); editor.style.height = '38px'; editor.style.height = `${Math.max(38, Math.min(document.body.classList.contains('keyboard-open') ? 64 : 88, editor.scrollHeight + 2))}px`; }
function syncSlashInput() {
  if (editorComposing || !connected || !writable || !session || !term?.modes?.bracketedPasteMode) return;
  const val = $('command-input').value;
  if (!syncedSlash && !val.startsWith('/')) return;
  const { seq, nextSynced } = slashSyncDiff(syncedSlash, val);
  if (!seq) { syncedSlash = nextSynced; return; }
  if (input(seq)) syncedSlash = nextSynced;
}
$('command-input').addEventListener('input', () => { resizeComposer(); syncSlashInput(); });
$('command-input').addEventListener('compositionstart', () => { editorComposing = true; });
$('command-input').addEventListener('compositionend', () => { editorComposing = false; resizeComposer(); syncSlashInput(); });
$('terminal').addEventListener('click', event => {
  if (!mobileInput || directMobileInput || !connected || !writable || term?.getSelection()) return;
  event.preventDefault(); event.stopPropagation();
  $('composer').hidden = false; $('composer-toggle').setAttribute('aria-pressed', 'true');
  $('command-input').focus({ preventScroll: true }); updateViewport(); fitTerminal();
}, true);
$('composer-toggle').onclick = () => { const hidden = !$('composer').hidden; $('composer').hidden = hidden; $('composer-toggle').setAttribute('aria-pressed', String(!hidden)); if (hidden) $('command-input').blur(); else $('command-input').focus({ preventScroll: true }); updateViewport(); fitTerminal(); };
$('hide-keyboard').onclick = () => { document.activeElement?.blur(); term?.blur(); $('terminal-viewport').focus({ preventScroll: true }); updateViewport(); };
function updateOutput() { $('output-text').textContent = terminalText(term) || '终端暂时没有文字输出。'; }
$('read-output').onclick = () => { updateOutput(); $('terminal-menu').close(); $('output-dialog').showModal(); };
$('refresh-output').onclick = updateOutput;
$('copy-output').onclick = async () => { try { await copyText($('output-text').textContent); $('copy-output').textContent = '已复制'; setTimeout(() => { $('copy-output').textContent = '复制全部'; }, 2000); } catch { $('copy-output').textContent = '请长按文字复制'; } };
$('copy-button').onclick = async () => { const text = term?.getSelection(); if (!text) return toast('请先在终端中选择需要复制的文字。'); try { await copyText(text); toast('已复制。'); } catch { toast('无法访问剪贴板，请使用系统复制菜单。'); } };
for (const button of $('keybar').querySelectorAll('button')) {
  button.onpointerdown = e => e.preventDefault();
  button.onclick = () => {
    const key = button.dataset.key;
    if (key === 'slash' && !tuiMode && term?.modes?.bracketedPasteMode && !$('command-input').value && !syncedSlash) {
      $('composer').hidden = false; $('composer-toggle').setAttribute('aria-pressed', 'true');
      $('command-input').value = '/'; resizeComposer(); syncSlashInput();
      $('command-input').focus({ preventScroll: true }); updateViewport(); fitTerminal();
      return;
    }
    const seq = terminalKeyInput(key, !!term?.modes?.applicationCursorKeysMode);
    if (!seq || !input(seq)) return;
    if (key === 'backspace' && syncedSlash) {
      if ($('command-input').value === syncedSlash) {
        $('command-input').value = syncedSlash.slice(0, -1); resizeComposer();
      }
      syncedSlash = syncedSlash.slice(0, -1);
    } else if (syncedSlash && ['enter', 'esc', 'tab', 'ctrlc', 'ctrld', 'ctrlz'].includes(key)) {
      if ($('command-input').value.startsWith('/')) { $('command-input').value = ''; resizeComposer(); }
      syncedSlash = '';
    }
  };
}
async function submitComposer(pressEnter) {
  if (editorComposing) return toast('请先确认输入法候选词，再发送命令。');
  const text = $('command-input').value;
  if (!text || !writable || !connected) return;
  if (new TextEncoder().encode(text).length > 30000) return toast('命令过长，请分段发送。');
  if (pressEnter && /[\r\n]/.test(text) && !await confirmAction('发送多行命令？', text)) return;
  if (!writable || !connected) return toast('连接或输入权已变化，请重新确认。');
  const parts = composerSubmitParts(text, { bracketedPaste: !!term.modes.bracketedPasteMode, synced: syncedSlash, pressEnter });
  if (!parts.length) { $('command-input').value = ''; syncedSlash = ''; resizeComposer(); return; }
  const targetSessionId = session?.id;
  if (input(parts[0])) {
    $('command-input').value = ''; syncedSlash = ''; resizeComposer();
    if (parts.length > 1) {
      setTimeout(() => {
        if (connected && writable && session?.id === targetSessionId) input(parts[1]);
      }, 150);
    }
  }
}
$('type-command').onpointerdown = event => event.preventDefault();
$('type-command').onclick = () => submitComposer(false);
$('send-command').onpointerdown = event => event.preventDefault();
$('send-command').onclick = () => submitComposer(true);
$('terminal').addEventListener('paste', async event => {
  const text = event.clipboardData?.getData('text/plain');
  event.preventDefault(); event.stopImmediatePropagation();
  if (!text || !writable || !connected) return;
  if (new TextEncoder().encode(text).length > 30000) return toast('粘贴内容过长，请分段发送。');
  if (/[\r\n\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text) && !await confirmAction('粘贴包含换行或控制字符', text)) return;
  if (writable && connected) term.paste(text);
}, true);
function renderDevices(list) {
  $('device-list').replaceChildren();
  for (const d of list) {
    const row = document.createElement('div'); row.className = 'device-row';
    const text = document.createElement('span'); text.textContent = `${d.name}${d.id === device?.deviceId ? '（本机）' : ''}`;
    const small = document.createElement('small'); small.textContent = `${d.revokedAt ? '已撤销' : '已授权'} · ${new Date(d.createdAt).toLocaleDateString()}`; text.append(small); row.append(text);
    if (!d.revokedAt) { const button = document.createElement('button'); button.className = 'small-button danger'; button.textContent = '撤销'; button.onclick = async () => { if (await confirmAction('撤销设备授权？', `“${d.name}”将立即断开，之后需要重新输入密码登录。`)) send({ type: 'revoke', deviceId: d.id }); }; row.append(button); }
    $('device-list').append(row);
  }
}
function formatVersionText() {
  const phone = isNative ? `v${localAppVersion.versionName} (build ${localAppVersion.versionCode})` : '浏览器网页版';
  const agent = latestUpdate?.agentVersion ? `v${latestUpdate.agentVersion}` : (connected ? '已连接' : '未连接');
  return `手机端：${phone}\n电脑端：${agent}`;
}
function hasNewerApk(info) {
  if (!isNative || !info?.apk?.available) return false;
  if (Number(info.apk.versionCode) > Number(localAppVersion.versionCode)) return true;
  return false;
}
function applyUpdateInfo(info, silent) {
  latestUpdate = info;
  const newer = hasNewerApk(info);
  $('update-button').hidden = !newer;
  if (newer) $('update-button').textContent = `新版 v${info.apk.versionName}`;
  $('install-update-button').hidden = !newer;
  if (newer) {
    const mb = (info.apk.bytes / (1024 * 1024)).toFixed(2);
    $('update-status').textContent = `${formatVersionText()}\n发现新版 APK：v${info.apk.versionName} (build ${info.apk.versionCode} · ${mb} MB)`;
    if (!silent || !updateNotified) {
      updateNotified = true;
      toast(`发现新版客户端 v${info.apk.versionName}，可点击顶部“新版”直接应用内更新。`, 8000);
    }
  } else if (info?.apk?.available) {
    $('update-status').textContent = `${formatVersionText()}\n当前已是最新版本（电脑端安装包 v${info.apk.versionName}）。`;
    if (!silent) toast('当前已是最新版本。');
  } else {
    $('update-status').textContent = `${formatVersionText()}\n电脑端暂未发现可推送的 APK（运行 Build-Release.cmd 后即可应用内更新）。`;
    if (!silent) toast('电脑端暂无新 APK 安装包。');
  }
}
async function checkForUpdate(silent = false) {
  if (!baseUrl()) {
    $('update-status').textContent = `${formatVersionText()}\n请先填写电脑地址再检查更新。`;
    return;
  }
  if (!silent) $('update-status').textContent = `${formatVersionText()}\n正在检查更新…`;
  try {
    const info = await api('/api/update');
    applyUpdateInfo(info, silent);
  } catch (e) {
    if (!silent) {
      $('update-status').textContent = `${formatVersionText()}\n检查更新失败：${e.code === 'NOT_FOUND' ? '电脑端仍是旧版，请重启最新 Windows Agent。' : e.message}`;
    }
  }
}
window.connectionUpdateProgress = (state, percent, message) => {
  $('update-status').textContent = `${formatVersionText()}\n${message}`;
  $('install-update-button').disabled = state === 'downloading';
  if (state === 'error' || state === 'permission' || state === 'installing') toast(message, 8000);
};
$('update-button').onclick = () => { $('settings-button').click(); };
$('check-update-button').onclick = () => checkForUpdate(false);
$('install-update-button').onclick = () => {
  if (!latestUpdate?.apk?.available) return toast('暂无可安装的新版本。');
  try {
    $('install-update-button').disabled = true;
    installNativeUpdate(latestUpdate.apk.downloadPath, latestUpdate.apk.sha256);
  } catch (e) {
    $('install-update-button').disabled = false;
    toast(e.message);
  }
};
$('launch-login-mode').value = launchLoginRequired() ? 'launch' : 'remember';
$('launch-login-mode').onchange = () => {
  const req = $('launch-login-mode').value === 'launch';
  setLaunchLoginRequired(req);
  toast(req ? '已开启：每次启动应用输入账号密码，连接后断线静默重连。' : '已开启：记住本机设备，启动应用自动连接。');
};
$('devices-button').onclick = () => { send({ type: 'devices' }); $('devices-dialog').showModal(); };
$('settings-button').onclick = () => {
  $('server-description').textContent = `电脑地址：${baseUrl() || '未设置'}\n设备：${device?.name || '未登录'}`;
  $('launch-login-mode').value = launchLoginRequired() ? 'launch' : 'remember';
  if (!latestUpdate) $('update-status').textContent = `${formatVersionText()}\n点击下方按钮检查更新。`;
  $('settings-dialog').showModal();
};
$('forget-button').onclick = async () => {
  $('settings-dialog').close();
  if (!await confirmAction('退出登录？', '清除本机记住的登录身份，下次需要重新输入账号密码。电脑上的旧授权可在设备管理中撤销。')) return;
  workbench.reset(); disconnect(); forgetDevice(); clearSessionUnlocked(); device = null; session = null; restoreId = null; term?.dispose(); term = null; sessions = []; renderSessions(); refreshUi();
};
function networkChanged() {
  if(!wanted||!device)return;
  clearTimeout(networkTimer);networkTimer=setTimeout(()=>{
    if(!wanted||!device)return;
    if(connected)checkConnection(true);
    else {clearTimeout(retryTimer);if(connecting){generation++;connecting=false;socket?.close();socket=null;}connect();}
  },500);
}
window.addEventListener('online',networkChanged);
window.addEventListener('connection-network-change',networkChanged);
navigator.connection?.addEventListener('change',networkChanged);
function checkConnection(networkChange=false) {
  if (!connected || !wanted || (pingTimer&&!networkChange)) return;
  if(networkChange){clearTimeout(pingTimer);pingTimer=null;}
  send({ type: 'ping' });
  const current = socket;
  pingTimer = setTimeout(() => {
    pingTimer = null;
    if (socket !== current || !wanted) return;
    inputRecovery.disconnected(session, writable);
    generation++; current.close(); connected = false; connecting = false; writable = false;
    cancelRequests();
    if (inputPending.size) toast('连接响应超时，未确认的输入不会自动重发。');
    inputPending.clear(); refreshUi();if(networkChange){status('网络已变化，正在重连','busy');connect();}else scheduleReconnect();
  }, networkChange?3000:8000);
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !wanted) return;
  if (!connected && !connecting) connect();
  else if (connected) checkConnection();
});
setInterval(() => { if (document.visibilityState === 'visible') checkConnection(); }, 15000);
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredInstall = e; $('install-button').hidden = false; });
$('install-button').onclick = async () => { if (deferredInstall) { await deferredInstall.prompt(); deferredInstall = null; $('install-button').hidden = true; } };
if (isNative) { $('server-field').hidden = false; $('server-url').value = baseUrl(); $('server-url').required = true; }
else if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('./sw.js').catch(() => {});
if (device?.name) $('device-name').value = device.name;
if (savedUsername()) $('login-username').value = savedUsername();
if (location.hash.includes('pair=')) { history.replaceState(null, '', location.pathname); toast('新版使用账号密码登录，无需一次性配对码。'); }
setInterval(() => { if (inputPending.size && [...inputPending.values()].some(t => Date.now() - t > 15000)) { toast('有输入超过 15 秒未确认。请查看终端状态；不会自动重发。', 8000); inputPending.clear(); } }, 10000);
refreshUi(); if (device && !needsLaunchLogin()) connect();
