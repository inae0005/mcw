import { icon } from './icons.js';
const $ = id => document.getElementById(id);

export class FolderPicker {
  constructor({ request, storageKey }) {
    this.request = request;
    this.storageKey = storageKey;
    this.generation = 0;
    this.data = null;
    this.loading = false;
    $('folder-dialog').addEventListener('close', () => { this.generation++; this.loading = false; });
    $('folder-roots').onclick = () => this.load(null);
    $('folder-up').onclick = () => this.load(this.data?.parent || null);
    $('folder-refresh').onclick = () => this.load(this.data?.path || null);
    $('folder-path-form').onsubmit = event => { event.preventDefault(); $('folder-path').blur(); this.load($('folder-path').value.trim() || null); };
    $('folder-filter-form').onsubmit = event => { event.preventDefault(); $('folder-filter').blur(); this.load(this.data?.path || null, { query: $('folder-filter').value }); };
    $('folder-more').onclick = () => this.load(this.data.path, { query: this.query, offset: this.data.nextOffset, append: true });
    $('folder-select').onclick = () => {
      if (!this.data?.path || this.loading || this.failed) return;
      const path = this.data.path;
      const recent = [path, ...this.recents().filter(p => p !== path)].slice(0, 8);
      localStorage.setItem(this.storageKey(), JSON.stringify(recent));
      $('folder-dialog').close(); this.onSelect?.(path);
    };
  }
  recents() {
    try { const list = JSON.parse(localStorage.getItem(this.storageKey()) || '[]'); return Array.isArray(list) ? list.filter(p => typeof p === 'string').slice(0, 8) : []; } catch { return []; }
  }
  open(path, onSelect) {
    this.onSelect = onSelect; this.loading = false; this.data = null;
    $('folder-dialog').showModal();
    this.load(path || null);
  }
  setBusy(value) {
    this.loading = value;
    $('folder-list').setAttribute('aria-busy', String(value));
    for (const element of $('folder-dialog').querySelectorAll('button:not([data-close]), input')) element.disabled = value;
    $('folder-select').disabled = value || !this.data?.path || this.failed;
    $('folder-up').disabled = value || !this.data?.path;
    $('folder-filter').disabled = value || !this.data?.path;
    $('folder-filter-form').querySelector('button').disabled = value || !this.data?.path;
  }
  async load(path, { query = '', offset = 0, append = false } = {}) {
    if (this.loading) return;
    const generation = ++this.generation;
    this.failed = false; this.query = query; this.setBusy(true);
    $('folder-status').className = 'folder-status'; $('folder-status').textContent = '正在读取电脑上的文件夹…';
    try {
      const data = await this.request({ path, query, offset });
      if (generation !== this.generation || !$('folder-dialog').open) return;
      if (append && this.data?.path === data.path) data.entries = [...this.data.entries, ...data.entries];
      this.data = data; this.render();
      if (!append) $('folder-scroll').scrollTop = 0;
    } catch (error) {
      if (generation !== this.generation) return;
      this.failed = true;
      $('folder-status').className = 'folder-status error'; $('folder-status').textContent = error.message;
      $('folder-path').value = path || '';
      $('folder-selection').textContent = '读取失败，可重试、返回上一级或选择“此电脑”。';
    } finally { if (generation === this.generation) this.setBusy(false); }
  }
  row(entry, recent = false) {
    const button = document.createElement('button'); button.className = 'folder-row'; button.dataset.path = entry.path;
    const glyph = icon(entry.kind === 'drive' ? 'computer' : 'folder','folder-icon');
    const name = document.createElement('span'); name.className = 'folder-name'; name.textContent = entry.name;
    if (recent || entry.kind === 'home' || entry.kind === 'link') {
      const detail = document.createElement('small'); detail.textContent = entry.kind === 'link' ? '链接 · 点按进入' : entry.path; name.append(detail);
    }
    const arrow = document.createElement('span'); arrow.className = 'folder-chevron'; arrow.textContent = '›';
    button.append(glyph, name, arrow); button.onclick = () => this.load(entry.path);
    return button;
  }
  render() {
    const data = this.data;
    $('folder-path').value = data.path || ''; $('folder-filter').value = this.query;
    $('folder-breadcrumbs').replaceChildren();
    const computer = document.createElement('button'); computer.textContent = '此电脑'; computer.onclick = () => this.load(null); $('folder-breadcrumbs').append(computer);
    for (const crumb of data.breadcrumbs) {
      const separator = document.createElement('span'); separator.textContent = '›';
      const button = document.createElement('button'); button.textContent = crumb.name; button.onclick = () => this.load(crumb.path);
      $('folder-breadcrumbs').append(separator, button);
    }
    $('folder-breadcrumbs').scrollLeft = $('folder-breadcrumbs').scrollWidth;
    $('folder-list').replaceChildren(...data.entries.map(entry => this.row(entry)));
    if (!data.entries.length) { const empty = document.createElement('p'); empty.className = 'subtle folder-group-label'; empty.textContent = this.query ? '没有匹配的子文件夹。清空筛选后重试。' : '没有子文件夹，可以直接使用当前目录。'; $('folder-list').append(empty); }
    $('folder-recents').replaceChildren();
    if (!data.path && this.recents().length) {
      const label = document.createElement('p'); label.className = 'folder-group-label'; label.textContent = '最近使用'; $('folder-recents').append(label);
      for (const path of this.recents()) $('folder-recents').append(this.row({ name: path.split(/[\\/]/).filter(Boolean).pop() || path, path, kind: 'folder' }, true));
      const drives = document.createElement('p'); drives.className = 'folder-group-label'; drives.textContent = '位置与磁盘'; $('folder-recents').append(drives);
    }
    $('folder-more').hidden = data.nextOffset === null;
    $('folder-status').textContent = data.truncated ? '目录很大，仅扫描前 10000 项；可直接输入目标完整路径。' : data.path ? `${data.total} 个匹配文件夹 / 链接 · 已显示 ${data.entries.length} 个` : '选择位置，然后逐层进入项目目录。';
    $('folder-selection').textContent = data.path ? `当前选择的文件夹：\n${data.path}` : '从盘符、用户主目录或最近使用的位置开始。';
  }
}
