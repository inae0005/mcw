// Manage independent multi-terminal session groups for the editor's built-in
// dock ("dock") and the standalone terminal tab ("standalone").
export class TerminalGroups {
  constructor(storage = null, storageKey = '') {
    this.storage = storage;
    this.storageKey = storageKey;
    this.roles = new Map();
    this.active = { dock: null, standalone: null };
    this.load();
  }
  setStorageKey(key) {
    if (this.storageKey === key) return;
    this.storageKey = key;
    this.roles.clear();
    this.active = { dock: null, standalone: null };
    this.load();
  }
  load() {
    if (!this.storage || !this.storageKey) return;
    try {
      const raw = JSON.parse(this.storage.getItem(this.storageKey) || 'null');
      if (!raw || typeof raw !== 'object') return;
      if (raw.roles && typeof raw.roles === 'object') {
        for (const [id, role] of Object.entries(raw.roles)) {
          if (role === 'dock' || role === 'standalone') this.roles.set(id, role);
        }
      }
      if (typeof raw.active?.dock === 'string') this.active.dock = raw.active.dock;
      if (typeof raw.active?.standalone === 'string') this.active.standalone = raw.active.standalone;
    } catch {}
  }
  save() {
    if (!this.storage || !this.storageKey) return;
    try {
      const roles = Object.fromEntries(this.roles.entries());
      this.storage.setItem(this.storageKey, JSON.stringify({ roles, active: this.active }));
    } catch {}
  }
  roleOf(id) {
    return this.roles.get(id) === 'dock' ? 'dock' : 'standalone';
  }
  assign(id, role) {
    if (!id) return;
    const normalized = role === 'dock' ? 'dock' : 'standalone';
    this.roles.set(id, normalized);
    this.active[normalized] = id;
    const other = normalized === 'dock' ? 'standalone' : 'dock';
    if (this.active[other] === id) this.active[other] = null;
    this.save();
  }
  select(role, id) {
    const normalized = role === 'dock' ? 'dock' : 'standalone';
    this.active[normalized] = id || null;
    if (id && !this.roles.has(id)) this.roles.set(id, normalized);
    this.save();
  }
  listFor(role, sessions) {
    const normalized = role === 'dock' ? 'dock' : 'standalone';
    return (sessions || []).filter(item => this.roleOf(item.id) === normalized);
  }
  activeFor(role, sessions) {
    const normalized = role === 'dock' ? 'dock' : 'standalone';
    const items = this.listFor(normalized, sessions);
    if (!items.length) return null;
    const current = this.active[normalized];
    if (current && items.some(item => item.id === current)) return current;
    const fallback = (items.find(item => item.status === 'running') || items[0]).id;
    this.active[normalized] = fallback;
    this.save();
    return fallback;
  }
  prune(sessions) {
    const valid = new Set((sessions || []).map(item => item.id));
    let changed = false;
    for (const id of [...this.roles.keys()]) {
      if (!valid.has(id)) { this.roles.delete(id); changed = true; }
    }
    for (const role of ['dock', 'standalone']) {
      if (this.active[role] && !valid.has(this.active[role])) {
        this.active[role] = null;
        changed = true;
      }
    }
    if (changed) this.save();
  }
}
