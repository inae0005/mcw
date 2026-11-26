import { randomBytes, randomUUID, createHash, createPublicKey, timingSafeEqual, verify } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import { join } from 'node:path';

export class AppError extends Error {
  constructor(code, message, status = 400) { super(message); this.code = code; this.status = status; }
}
export const token = () => randomBytes(32).toString('base64url');
const digest = value => createHash('sha256').update(value).digest();
export function equalSecret(a, b) {
  return typeof a === 'string' && typeof b === 'string' && timingSafeEqual(digest(a), digest(b));
}
export function atomicJson(path, value) {
  const tmp = `${path}.${randomUUID()}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  renameSync(tmp, path);
}
export function signedMessage(serverId, deviceId, challengeId, nonce) {
  return `connection-v1\n${serverId}\n${deviceId}\n${challengeId}\n${nonce}`;
}

export class AuthStore {
  constructor(directory, { now = Date.now, password } = {}) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    this.path = join(directory, 'devices.json');
    this.now = now;
    this.password = password;
    this.state = existsSync(this.path) ? JSON.parse(readFileSync(this.path, 'utf8')) : { serverId: randomUUID(), devices: [] };
    if (!Array.isArray(this.state.devices) || typeof this.state.serverId !== 'string') throw new Error('Invalid devices.json; restore a backup instead of resetting identities.');
    // A new password invalidates remembered logins on the next Agent start.
    if (password?.configured) for (const d of this.state.devices) {
      if (!d.revokedAt && d.passwordId !== password.id) { d.revokedAt = this.now(); d.revocationReason = 'password-changed'; }
    }
    this.save();
    this.challenges = new Map();
    this.tickets = new Map();
    this.pairing = null;
  }
  save() { atomicJson(this.path, this.state); }
  get serverId() { return this.state.serverId; }
  device(id) { return this.state.devices.find(d => d.id === id && !d.revokedAt); }
  list() { return this.state.devices.map(({ publicKey, ...d }) => d); }
  newPairing() {
    if (this.password?.configured) throw new AppError('PASSWORD_MODE', '已启用固定密码登录，无需一次性配对码。');
    const code = randomBytes(18).toString('base64url');
    this.pairing = { hash: digest(code), expiresAt: this.now() + 5 * 60_000 };
    return { code, expiresAt: this.pairing.expiresAt, serverId: this.serverId };
  }
  pair({ code, name, publicKey } = {}) {
    if (this.password?.configured) throw new AppError('PASSWORD_MODE', '请使用固定密码登录。', 401);
    if (!this.pairing || this.now() >= this.pairing.expiresAt || typeof code !== 'string' || !timingSafeEqual(digest(code), this.pairing.hash)) {
      throw new AppError('PAIR_INVALID', '配对码无效或已过期，请在电脑上重新生成。', 401);
    }
    const result = this.registerDevice({ name, publicKey });
    this.pairing = null;
    return result;
  }
  async login({ username, password, name, publicKey } = {}) {
    if (!this.password) throw new AppError('PASSWORD_NOT_SET', '电脑还没有设置登录密码。', 503);
    await this.password.verify(password, username);
    return this.registerDevice({ name, publicKey, passwordId: this.password.id });
  }
  registerDevice({ name, publicKey, passwordId }) {
    if (typeof name !== 'string' || !name.trim() || name.length > 60 || /[\x00-\x1f]/.test(name)) throw new AppError('INVALID_NAME', '设备名称需要 1–60 个字符。');
    if (typeof publicKey !== 'string' || publicKey.length > 512) throw new AppError('INVALID_KEY', '无效的设备公钥。');
    try {
      const key = createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' });
      if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') throw new Error();
    } catch { throw new AppError('INVALID_KEY', '只接受 P-256 设备公钥。'); }
    const existing = this.state.devices.find(d => !d.revokedAt && d.publicKey === publicKey && d.passwordId === passwordId);
    if (existing) return { deviceId: existing.id, serverId: this.serverId, name: existing.name };
    if (this.state.devices.filter(d => !d.revokedAt).length >= 32) throw new AppError('DEVICE_LIMIT', '已达到 32 台设备上限，请先撤销旧设备。');
    const device = { id: randomUUID(), name: name.trim(), publicKey, createdAt: this.now(), ...(passwordId ? { passwordId } : {}) };
    this.state.devices.push(device);
    try { this.save(); } catch (e) { this.state.devices.pop(); throw e; }
    return { deviceId: device.id, serverId: this.serverId, name: device.name };
  }
  prune() {
    for (const map of [this.challenges, this.tickets]) for (const [k, v] of map) if (v.expiresAt <= this.now()) map.delete(k);
  }
  challenge(deviceId) {
    this.prune();
    if (!this.device(deviceId)) throw new AppError('DEVICE_UNKNOWN', '设备登录已失效或授权已撤销，请重新输入密码登录。', 401);
    if (this.challenges.size >= 256) throw new AppError('BUSY', '认证请求过多，请稍后重试。', 429);
    const id = randomUUID();
    const value = { deviceId, nonce: token(), expiresAt: this.now() + 30_000 };
    this.challenges.set(id, value);
    return { challengeId: id, serverId: this.serverId, nonce: value.nonce, expiresAt: value.expiresAt, message: signedMessage(this.serverId, deviceId, id, value.nonce) };
  }
  authenticate({ deviceId, challengeId, signature, encoding } = {}) {
    this.prune();
    const device = this.device(deviceId);
    const c = this.challenges.get(challengeId);
    this.challenges.delete(challengeId);
    if (!device || !c || c.deviceId !== deviceId || typeof signature !== 'string' || signature.length > 256 || !['der', 'ieee-p1363'].includes(encoding)) {
      throw new AppError('AUTH_FAILED', '身份验证失败，请重新连接。', 401);
    }
    const key = createPublicKey({ key: Buffer.from(device.publicKey, 'base64'), format: 'der', type: 'spki' });
    let valid = false;
    try { valid = verify('sha256', Buffer.from(signedMessage(this.serverId, deviceId, challengeId, c.nonce)), { key, dsaEncoding: encoding }, Buffer.from(signature, 'base64')); } catch {}
    if (!valid) throw new AppError('AUTH_FAILED', '设备签名不正确。', 401);
    if (this.tickets.size >= 256) throw new AppError('BUSY', '连接请求过多，请稍后重试。', 429);
    const ticket = token();
    this.tickets.set(ticket, { deviceId, expiresAt: this.now() + 30_000 });
    return { ticket, expiresIn: 30, serverId: this.serverId };
  }
  consumeTicket(ticket) {
    this.prune();
    const entry = this.tickets.get(ticket);
    this.tickets.delete(ticket);
    if (!entry || !this.device(entry.deviceId)) throw new AppError('AUTH_FAILED', '连接凭证无效或已过期。', 401);
    return this.device(entry.deviceId);
  }
  revoke(id) {
    const d = this.device(id);
    if (!d) throw new AppError('NOT_FOUND', '设备不存在或已经撤销。', 404);
    d.revokedAt = this.now();
    try { this.save(); } catch (e) { delete d.revokedAt; throw e; }
    for (const [key, value] of this.challenges) if (value.deviceId === id) this.challenges.delete(key);
    for (const [key, value] of this.tickets) if (value.deviceId === id) this.tickets.delete(key);
  }
}
