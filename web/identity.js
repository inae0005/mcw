const native = typeof window.NativeBridge !== 'undefined';
const callbacks = new Map();
let requestCounter = 0;
export const isNative = native;
export const baseUrl = () => native ? window.NativeBridge.getServer() : location.origin;
export function setBaseUrl(url) { if (native) window.NativeBridge.setServer(url); }
function b64(buffer) { return btoa(String.fromCharCode(...new Uint8Array(buffer))); }
window.connectionNativeResponse = (id, status, text) => {
  const job = callbacks.get(String(id));
  if (!job) return;
  callbacks.delete(String(id)); clearTimeout(job.timer);
  try { const result = JSON.parse(text); if (status < 200 || status >= 300) throw Object.assign(new Error(result.message || '网络请求失败'), { code: result.error }); job.resolve(result); }
  catch (e) { job.reject(e); }
};
export async function api(path, data) {
  if (native) return new Promise((resolve, reject) => {
    const id = String(++requestCounter);
    const timer = setTimeout(() => { callbacks.delete(id); reject(new Error('请求超时，请检查 Tailscale 和电脑状态。')); }, 16_000);
    callbacks.set(id, { resolve, reject, timer });
    try { window.NativeBridge.request(path, data === undefined ? '' : JSON.stringify(data), id); }
    catch (e) { callbacks.delete(id); clearTimeout(timer); reject(e); }
  });
  const response = await fetch(path, { method: data === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json' }, body: data === undefined ? undefined : JSON.stringify(data), cache: 'no-store', signal: AbortSignal.timeout(15_000) });
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.message || '请求失败'), { code: result.error });
  return result;
}
async function database() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('connection-identity', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('keys');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error('无法访问设备密钥存储，请关闭无痕模式。'));
  });
}
let cachedKey;
async function keypair() {
  if (cachedKey) return cachedKey;
  if (!crypto.subtle) throw new Error('请使用 HTTPS 或本机 localhost 访问，浏览器需要安全上下文保存设备密钥。');
  const db = await database();
  try {
    const existing = await new Promise((resolve, reject) => { const r = db.transaction('keys').objectStore('keys').get('p256'); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
    if (existing) return cachedKey = existing;
    const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
    await new Promise((resolve, reject) => { const t = db.transaction('keys', 'readwrite'); t.objectStore('keys').put(keys, 'p256'); t.oncomplete = resolve; t.onerror = () => reject(t.error); });
    return cachedKey = keys;
  } finally { db.close(); }
}
export async function publicKey() { return native ? window.NativeBridge.getPublicKey() : b64(await crypto.subtle.exportKey('spki', (await keypair()).publicKey)); }
export async function sign(message) {
  if (native) return { signature: window.NativeBridge.sign(message), encoding: 'der' };
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, (await keypair()).privateKey, new TextEncoder().encode(message));
  return { signature: b64(signature), encoding: 'ieee-p1363' };
}
const storageKey = () => `connection-device:${baseUrl()}`;
const usernameKey = () => `connection-username:${baseUrl()}`;
const launchModeKey = 'connection-launch-login';
const sessionUnlockKey = 'connection-session-unlocked';
export function savedDevice() { try { return JSON.parse(localStorage.getItem(storageKey()) || 'null'); } catch { return null; } }
export function saveDevice(device) { localStorage.setItem(storageKey(), JSON.stringify(device)); }
export function forgetDevice() { localStorage.removeItem(storageKey()); clearSessionUnlocked(); }
export function savedUsername() { return localStorage.getItem(usernameKey()) || ''; }
export function saveUsername(value) { if (value) localStorage.setItem(usernameKey(), value); else localStorage.removeItem(usernameKey()); }
export function launchLoginRequired() { return localStorage.getItem(launchModeKey) !== 'remember'; }
export function setLaunchLoginRequired(required) { localStorage.setItem(launchModeKey, required ? 'launch' : 'remember'); }
export function isSessionUnlocked() { try { return sessionStorage.getItem(sessionUnlockKey) === '1'; } catch { return false; } }
export function markSessionUnlocked() { try { sessionStorage.setItem(sessionUnlockKey, '1'); } catch {} }
export function clearSessionUnlocked() { try { sessionStorage.removeItem(sessionUnlockKey); } catch {} }
export function appVersion() {
  if (native && typeof window.NativeBridge.appVersion === 'function') {
    try { return JSON.parse(window.NativeBridge.appVersion()); } catch {}
  }
  return { versionName: 'web', versionCode: 0 };
}
export function installNativeUpdate(pathOrUrl, sha256) {
  if (!native || typeof window.NativeBridge.installUpdate !== 'function') {
    throw new Error('当前客户端不支持应用内安装 APK，请从浏览器下载更新。');
  }
  window.NativeBridge.installUpdate(pathOrUrl, sha256);
}
export async function copyText(text) {
  if (native) { if (text.length > 200000) throw new Error('文字过长，请分段选择复制。'); return window.NativeBridge.copyText(text); }
  await navigator.clipboard.writeText(text);
}
