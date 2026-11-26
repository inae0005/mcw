import { opendir, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { AppError } from './auth.mjs';

const PAGE_SIZE = 80;
const SCAN_LIMIT = 10000;

export function localFolderPath(value, platform = process.platform) {
  if (typeof value !== 'string' || !value || value.length > 4096 || /[\x00-\x1f]/.test(value)) {
    throw new AppError('INVALID_PATH', '请输入有效的本地文件夹完整路径。');
  }
  if (platform === 'win32') {
    // Do not accept UNC shares, device paths, drive-relative paths or NTFS streams.
    if (!/^[a-z]:[\\/]/i.test(value) || /[:*?"<>|]/.test(value.slice(2))) {
      throw new AppError('INVALID_PATH', '请选择本地盘符路径，例如 D:\\Projects；暂不支持网络共享路径。');
    }
    return path.win32.normalize(value);
  }
  if (!path.posix.isAbsolute(value)) throw new AppError('INVALID_PATH', '需要文件夹的绝对路径。');
  return path.posix.normalize(value);
}

export class FolderBrowser {
  constructor({ home = homedir(), defaultPath = home } = {}) {
    this.home = home;
    this.defaultPath = defaultPath;
  }

  async roots() {
    const candidates = [
      { name: '用户主目录', path: this.home, kind: 'home' },
      ...(this.defaultPath !== this.home ? [{ name: '默认工作目录', path: this.defaultPath, kind: 'home' }] : []),
      ...(process.platform === 'win32'
        ? Array.from({ length: 26 }, (_, i) => ({ name: `${String.fromCharCode(65 + i)}:`, path: `${String.fromCharCode(65 + i)}:\\`, kind: 'drive' }))
        : [{ name: '/', path: '/', kind: 'drive' }])
    ];
    const entries = (await Promise.all(candidates.map(async entry => {
      try { return (await stat(entry.path)).isDirectory() ? entry : null; } catch { return null; }
    }))).filter(Boolean);
    return { path: null, parent: null, breadcrumbs: [], entries, nextOffset: null, total: entries.length, truncated: false };
  }

  async list({ path: requestedPath, query = '', offset = 0 } = {}) {
    if (typeof query !== 'string' || query.length > 200 || !Number.isInteger(offset) || offset < 0 || offset > SCAN_LIMIT) {
      throw new AppError('INVALID_BROWSE', '文件夹筛选或分页参数无效。');
    }
    if (requestedPath === undefined || requestedPath === null || requestedPath === '') return this.roots();
    const dir = localFolderPath(requestedPath);
    try {
      const canonical = await realpath(dir);
      localFolderPath(canonical);
      if (!(await stat(dir)).isDirectory()) throw new AppError('NOT_DIRECTORY', '所选路径不是文件夹。');
      const entries = [];
      let scanned = 0;
      let truncated = false;
      const needle = query.trim().toLocaleLowerCase();
      for await (const entry of await opendir(dir)) {
        if (++scanned > SCAN_LIMIT) { truncated = true; break; }
        if (!(entry.isDirectory() || entry.isSymbolicLink()) || !entry.name.toLocaleLowerCase().includes(needle)) continue;
        entries.push({ name: entry.name, path: path.join(dir, entry.name), kind: entry.isSymbolicLink() ? 'link' : 'folder' });
      }
      entries.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true, sensitivity: 'base' }));
      const root = path.parse(dir).root;
      const breadcrumbs = [{ name: root, path: root }];
      let current = root;
      for (const name of dir.slice(root.length).split(path.sep).filter(Boolean)) {
        current = path.join(current, name);
        breadcrumbs.push({ name, path: current });
      }
      return {
        path: dir, parent: dir === root ? null : path.dirname(dir), breadcrumbs,
        entries: entries.slice(offset, offset + PAGE_SIZE), total: entries.length,
        nextOffset: offset + PAGE_SIZE < entries.length ? offset + PAGE_SIZE : null, truncated
      };
    } catch (error) {
      if (error instanceof AppError) throw error;
      if (['EACCES', 'EPERM'].includes(error.code)) throw new AppError('FOLDER_DENIED', '当前 Windows 用户无权访问此文件夹，请返回上一级。', 403);
      if (['ENOENT', 'ENOTDIR'].includes(error.code)) throw new AppError('FOLDER_MISSING', '文件夹不存在、磁盘未连接，或路径不是文件夹。', 404);
      throw new AppError('FOLDER_UNAVAILABLE', '暂时无法读取此文件夹，请返回上一级或重试。');
    }
  }
}
