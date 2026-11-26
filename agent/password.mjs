import { randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { AppError, atomicJson, equalSecret } from './auth.mjs';

const derive = promisify(scrypt);
const parameters = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
export const passwordPath = directory => join(directory, 'password.json');

export async function setLoginPassword(directory, password, username = '') {
  if (typeof password !== 'string' || password.length < 8 || password.length > 128 || /[\x00-\x1f]/.test(password)) {
    throw new AppError('INVALID_PASSWORD', '登录密码需要 8–128 个字符，不能包含换行或控制字符。');
  }
  let cleanUser = '';
  if (username !== undefined && username !== null && String(username).trim() !== '') {
    if (typeof username !== 'string' || username.trim().length > 60 || /[\x00-\x1f]/.test(username)) {
      throw new AppError('INVALID_USERNAME', '用户名需要 1–60 个字符，不能包含换行或控制字符。');
    }
    cleanUser = username.trim();
  }
  const salt = randomBytes(16);
  const key = await derive(password, salt, 32, parameters);
  const record = { version: 1, id: randomUUID(), ...(cleanUser ? { username: cleanUser } : {}), algorithm: 'scrypt', N: parameters.N, r: parameters.r, p: parameters.p, salt: salt.toString('hex'), key: key.toString('hex') };
  const file = passwordPath(directory);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  atomicJson(file, record);
  return record.id;
}

export class LoginPassword {
  constructor(directory, { now = Date.now } = {}) {
    const file = passwordPath(directory);
    this.record = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
    if (this.record) {
      const r = this.record;
      if (r.version !== 1 || r.algorithm !== 'scrypt' || r.N !== parameters.N || r.r !== parameters.r || r.p !== parameters.p
          || (r.username !== undefined && (typeof r.username !== 'string' || !r.username.trim() || r.username.length > 60 || /[\x00-\x1f]/.test(r.username)))
          || typeof r.id !== 'string' || !/^[0-9a-f-]{36}$/.test(r.id) || !/^[0-9a-f]{32}$/.test(r.salt) || !/^[0-9a-f]{64}$/.test(r.key)) {
        throw new Error('Invalid password.json; run Set-Password.cmd to set a new password.');
      }
    }
    this.now = now; this.windowStart = now(); this.attempts = 0; this.pending = 0;
  }
  get configured() { return !!this.record; }
  get requireUsername() { return typeof this.record?.username === 'string' && this.record.username.length > 0; }
  get id() { return this.record?.id; }
  async verify(password, username) {
    if (!this.record) throw new AppError('PASSWORD_NOT_SET', '电脑还没有设置固定密码，请先运行 Set-Password.cmd 并重启 Agent。', 503);
    if (this.now() - this.windowStart >= 60000) { this.attempts = 0; this.windowStart = this.now(); }
    if (this.attempts >= 10 || this.pending >= 2) throw new AppError('RATE_LIMIT', '密码尝试过于频繁，请稍后再试（最多等待一分钟）。', 429);
    this.attempts++;
    const userOk = !this.requireUsername || (typeof username === 'string' && equalSecret(username.trim(), this.record.username));
    if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
      throw new AppError('LOGIN_FAILED', this.requireUsername ? '用户名或密码不正确。' : '密码不正确。', 401);
    }
    this.pending++;
    try {
      const key = await derive(password, Buffer.from(this.record.salt, 'hex'), 32, parameters);
      const passOk = timingSafeEqual(key, Buffer.from(this.record.key, 'hex'));
      if (!userOk || !passOk) throw new AppError('LOGIN_FAILED', this.requireUsername ? '用户名或密码不正确。' : '密码不正确。', 401);
      this.attempts = 0;
    } finally { this.pending--; }
  }
}

// Import a user-prepared configuration only during a normal Agent start. This is
// never invoked by build/test commands and never changes a running Agent's state.
export function installPasswordSetup(setupDirectory, dataDirectory) {
  if (!existsSync(passwordPath(setupDirectory))) return false;
  const prepared = new LoginPassword(setupDirectory);
  mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });
  atomicJson(passwordPath(dataDirectory), prepared.record);
  unlinkSync(passwordPath(setupDirectory));
  return true;
}
