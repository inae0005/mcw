import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { AppError } from './auth.mjs';
import { localFolderPath } from './folders.mjs';

export const TEXT_LIMIT = 512 * 1024;
export const ASSET_LIMIT = 20 * 1024 * 1024;
const ignored = new Set(['.git', 'node_modules', '.venv', 'venv', '__pycache__', '.connection-trash', '.connection-build']);
const hash = data => createHash('sha256').update(data).digest('hex');
const fail = (code, message) => { throw new AppError(code, message); };
export function relativePath(value = '') {
  if (typeof value !== 'string' || value.length > 2048 || /[\x00-\x1f:*?"<>|]/.test(value) || /^[\\/]/.test(value)) fail('FILE_PATH', '请使用项目内的相对路径。');
  const parts = value.replaceAll('\\', '/').split('/');
  if (parts.some(p => p === '..' || /[. ]$/.test(p) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p))) fail('FILE_PATH', '路径包含不支持的名称。');
  return parts.filter(p => p && p !== '.').join('/');
}
function inside(root, target) { const rel = path.relative(root, target); return !rel || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel)); }
export function decodeText(data) {
  let encoding = 'UTF-8', bom = false, text;
  if (data[0] === 0xff && data[1] === 0xfe) { encoding = 'UTF-16LE'; bom = true; text = new TextDecoder('utf-16le', { fatal: true }).decode(data.subarray(2)); }
  else if (data[0] === 0xfe && data[1] === 0xff) { encoding = 'UTF-16BE'; bom = true; text = new TextDecoder('utf-16be', { fatal: true }).decode(data.subarray(2)); }
  else { bom = data.subarray(0, 3).equals(Buffer.from([239,187,191])); text = new TextDecoder('utf-8', { fatal: true }).decode(data); }
  if (text.includes('\0')) fail('BINARY_FILE', '这是二进制文件，不能作为文本编辑。');
  const crlf = (text.match(/\r\n/g) || []).length, lf = (text.match(/(?<!\r)\n/g) || []).length;
  return { text: text.replace(/\r\n?/g, '\n'), encoding, bom, eol: crlf && !lf ? 'CRLF' : 'LF', mixedEol: !!(crlf && lf) || /\r(?!\n)/.test(text) };
}
function encodeText(text, original) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > TEXT_LIMIT || text.includes('\0')) fail('FILE_TOO_LARGE', '文本必须小于 512 KB，且不能包含 NUL 字符。');
  text = text.replace(/\r\n?/g, '\n');
  if (original.eol === 'CRLF') text = text.replaceAll('\n', '\r\n');
  if (original.encoding === 'UTF-8') return Buffer.concat([original.bom ? Buffer.from([239,187,191]) : Buffer.alloc(0), Buffer.from(text)]);
  const data = Buffer.from(text, 'utf16le');
  if (original.encoding === 'UTF-16BE') data.swap16();
  return Buffer.concat([original.encoding === 'UTF-16BE' ? Buffer.from([254,255]) : Buffer.from([255,254]), data]);
}

export class Workspace {
  constructor({ protectedPaths = [] } = {}) { this.projects = new Map(); this.locks = new Map(); this.protectedPaths = protectedPaths.map(p => path.resolve(p)); }
  async open(owner, root) {
    root = await fs.realpath(localFolderPath(root));
    if (!(await fs.stat(root)).isDirectory()) fail('FILE_PATH', '请选择项目文件夹。');
    this.checkProtected(root);
    let p = [...this.projects.values()].find(p => p.owner === owner && p.root === root);
    if (!p) { if ([...this.projects.values()].filter(p => p.owner === owner).length >= 16) fail('PROJECT_LIMIT', '最多保留 16 个项目，请重启 Agent 后再打开更多项目。'); p = { id: randomUUID(), root, name: path.basename(root) || root, owner }; this.projects.set(p.id, p); }
    return { id: p.id, root: p.root, name: p.name };
  }
  project(owner, id) { const p = this.projects.get(id); if (!p || p.owner !== owner) fail('PROJECT_UNKNOWN', '项目已失效，请重新打开项目文件夹。'); return p; }
  checkProtected(file) { if (this.protectedPaths.some(p => inside(p, file))) fail('FILE_DENIED', 'Agent 的登录凭据目录不能通过文件工作台访问。'); }
  async resolve(p, name, create = false) {
    name = relativePath(name);
    const target = path.resolve(p.root, name);
    if (!inside(p.root, target)) fail('FILE_PATH', '路径超出项目范围。');
    let canonical;
    if (create) {
      canonical = path.join(await fs.realpath(path.dirname(target)), path.basename(target));
      try { await fs.lstat(target); fail('FILE_EXISTS', '同名文件或文件夹已经存在。'); } catch(e) { if (e.code !== 'ENOENT') throw e; }
    } else canonical = await fs.realpath(target);
    if (!inside(p.root, canonical)) fail('FILE_PATH', '链接指向项目外部，请将目标作为独立项目打开。');
    this.checkProtected(canonical);
    return canonical;
  }
  async locked(key, action) {
    const previous = this.locks.get(key) || Promise.resolve();
    const next = previous.catch(() => {}).then(action); this.locks.set(key, next);
    try { return await next; } finally { if (this.locks.get(key) === next) this.locks.delete(key); }
  }
  async list(p, name = '', query = '', offset = 0) {
    if (typeof query !== 'string' || query.length > 200 || !Number.isInteger(offset) || offset < 0 || offset > 10000) fail('FILE_PATH', '筛选或分页参数无效。');
    const dir = await this.resolve(p, name); const rows = []; let scanned = 0;
    for await (const item of await fs.opendir(dir)) {
      if (++scanned > 10000) break;
      if (item.name === '.connection-trash' || item.name.startsWith('.connection-save-') || !item.name.toLowerCase().includes(query.toLowerCase())) continue;
      rows.push({ name: item.name, path: [relativePath(name), item.name].filter(Boolean).join('/'), kind: item.isSymbolicLink() ? 'link' : item.isDirectory() ? 'folder' : 'file' });
    }
    rows.sort((a,b) => Number(b.kind === 'folder') - Number(a.kind === 'folder') || a.name.localeCompare(b.name, 'zh-CN', { numeric: true }));
    return { path: relativePath(name), entries: rows.slice(offset, offset + 150), total: rows.length, nextOffset: offset + 150 < rows.length ? offset + 150 : null, truncated: scanned > 10000 };
  }
  async bytes(p, name) {
    const file = await this.resolve(p, name); const h = await fs.open(file, 'r');
    try { const s = await h.stat(); if (!s.isFile()) fail('NOT_FILE', '所选项目不是普通文件。'); if (s.size > TEXT_LIMIT) fail('FILE_TOO_LARGE', '编辑器支持最大 512 KB 的文本文件。'); const b = await h.readFile(); if (b.length > TEXT_LIMIT) fail('FILE_TOO_LARGE', '文件超过 512 KB。'); return b; }
    finally { await h.close(); }
  }
  async read(p, name) {
    const data = await this.bytes(p, name);
    try { return { path: relativePath(name), revision: hash(data), size: data.length, ...decodeText(data) }; }
    catch(e) { if (e instanceof AppError) throw e; fail('FILE_ENCODING', '文件不是有效的 UTF-8 或带 BOM 的 UTF-16。请在电脑上转换编码后打开，以免损坏内容。'); }
  }
  async save(p, name, text, revision) {
    const file = await this.resolve(p, name);
    return this.locked(file.toLowerCase(), async () => {
      const original = await this.bytes(p, name);
      if (typeof revision !== 'string' || revision !== hash(original)) fail('FILE_CONFLICT', '电脑上的文件已改变。草稿仍然保留，请先比较或重新读取，不能直接覆盖。');
      const format = decodeText(original);
      if (format.mixedEol) fail('MIXED_EOL', '该文件混用了换行格式。请先在电脑上统一为 LF 或 CRLF，避免保存时改变原格式。');
      const data = encodeText(text, format);
      if (data.length > TEXT_LIMIT) fail('FILE_TOO_LARGE', '保存后的文件不能超过 512 KB。');
      const s = await fs.stat(file);
      if (s.nlink > 1) fail('HARD_LINK', '为避免改变硬链接关系，此文件请在电脑上编辑。');
      const tmp = path.join(path.dirname(file), `.connection-save-${randomUUID()}`);
      try {
        const h = await fs.open(tmp, 'wx', s.mode);
        try { await h.writeFile(data); await h.sync(); } finally { await h.close(); }
        if (hash(await this.bytes(p, name)) !== revision) fail('FILE_CONFLICT', '保存期间电脑上的文件发生变化，草稿已保留。');
        await fs.rename(tmp, file);
      } finally { await fs.unlink(tmp).catch(() => {}); }
      return { path: relativePath(name), revision: hash(data), size: data.length, ...decodeText(data) };
    });
  }
  async create(p, name, directory = false) {
    if (!name) fail('FILE_PATH', '请输入名称。');
    const file = await this.resolve(p, name, true);
    if (directory) await fs.mkdir(file); else await fs.writeFile(file, '', { flag: 'wx' });
    return { path: relativePath(name) };
  }
  async rename(p, name, nextName) {
    if (!name || !nextName) fail('FILE_PATH', '不能移动项目根目录。');
    const file = await this.resolve(p, name); const next = await this.resolve(p, nextName, true);
    await fs.rename(file, next); return { path: relativePath(nextName) };
  }
  async trash(p, name) {
    if (!name || relativePath(name).split('/')[0] === '.connection-trash') fail('FILE_PATH', '不能删除项目根目录或回收目录。');
    const file = await this.resolve(p, name);
    const trash = path.join(p.root, '.connection-trash');
    await fs.mkdir(trash, { recursive: true });
    await this.resolve(p, '.connection-trash');
    const backup = `.connection-trash/${Date.now()}-${randomUUID().slice(0,8)}-${path.basename(file)}`;
    await fs.rename(file, path.join(p.root, backup)); return { backup };
  }
  async asset(p, name, offset = 0, revision) {
    if (!Number.isInteger(offset) || offset < 0) fail('FILE_PATH', '文件读取位置无效。');
    const file = await this.resolve(p, name);
    if (!/\.(pdf|png|jpe?g|gif|webp)$/i.test(file)) fail('FILE_TYPE', '预览支持 PDF、PNG、JPEG、GIF、WebP。');
    const h = await fs.open(file, 'r');
    try {
      const s = await h.stat(); if (!s.isFile() || s.size > ASSET_LIMIT) fail('FILE_TOO_LARGE', '预览文件最大 20 MB。');
      const rev = `${s.size}:${s.mtimeMs}`;
      if (revision && revision !== rev) fail('FILE_CONFLICT', '文件正在改变，请完成编译后重新预览。');
      if (offset > s.size) fail('FILE_PATH', '读取位置超过文件末尾。');
      const buffer = Buffer.alloc(Math.min(64 * 1024, s.size - offset));
      const { bytesRead } = await h.read(buffer, 0, buffer.length, offset);
      const after = await h.stat(); if (`${after.size}:${after.mtimeMs}` !== rev) fail('FILE_CONFLICT', '文件正在改变，请稍后预览。');
      return { data: buffer.subarray(0,bytesRead).toString('base64'), revision: rev, size: s.size, next: offset + bytesRead < s.size ? offset + bytesRead : null };
    } finally { await h.close(); }
  }
  async search(p, query) {
    if (typeof query !== 'string' || !query.trim() || query.length > 200) fail('SEARCH_QUERY', '搜索内容须为 1–200 个字符。');
    const results = [], queue = ['']; let scanned = 0, bytes = 0; const deadline = Date.now() + 4000; let truncated = false;
    outer: while (queue.length) {
      const rel = queue.shift();
      let entries; try { entries = await fs.readdir(await this.resolve(p,rel), { withFileTypes: true }); } catch { continue; }
      for (const e of entries) {
        if (++scanned > 2500 || Date.now() > deadline || bytes > 8 * 1024 * 1024) { truncated = true; break outer; }
        if (e.isSymbolicLink() || ignored.has(e.name)) continue;
        const name = [rel,e.name].filter(Boolean).join('/');
        if (e.isDirectory()) { queue.push(name); continue; }
        if (!/\.(py|tex|bib|md|txt|json|ya?ml|toml|ini|cfg|js|ts|jsx|tsx|html|css|csv|r|c|cpp|h|sh|ps1)$/i.test(e.name)) continue;
        let text; try { const data = await this.bytes(p,name); bytes += data.length; text = decodeText(data).text; } catch { continue; }
        const lines = text.split('\n');
        for (let i=0; i<lines.length; i++) if (lines[i].toLowerCase().includes(query.toLowerCase())) {
          results.push({ path: name, line: i+1, text: lines[i].slice(0,300) });
          if (results.length >= 150) { truncated = true; break outer; }
        }
      }
    }
    return { results, truncated, scanned };
  }
}

export function fileError(e) {
  if (e instanceof AppError) return e;
  const text = { ENOENT: '文件或文件夹不存在，请刷新列表。', EACCES: 'Windows 拒绝访问此文件。', EPERM: '文件被占用或当前 Windows 用户没有写入权限。', EEXIST: '同名文件已经存在。', EISDIR: '所选项目是文件夹。', ENOTDIR: '路径中包含非文件夹项目。' }[e.code];
  return new AppError(e.code || 'FILE_ERROR', text || '文件操作失败，请检查路径、权限和磁盘空间。');
}
