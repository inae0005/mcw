import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { AppError } from './auth.mjs';

const missing = message => { throw new AppError('TOOL_MISSING', message); };
export async function executable(name) {
  const dirs = (process.env.PATH || process.env.Path || '').split(path.delimiter);
  for (const dir of dirs) for (const suffix of process.platform === 'win32' ? ['.exe', '.com', ''] : ['']) {
    const file = path.join(dir.replace(/^"|"$/g,''), name + suffix);
    try { if ((await fs.stat(file)).isFile()) return file; } catch {}
  }
  return null;
}
async function present(file) { try { return (await fs.stat(file)).isFile(); } catch { return false; } }

export class Tasks {
  constructor(workspace) { this.workspace = workspace; this.jobs = new Map(); }
  async capabilities(p) {
    const names = ['python','py','latexmk','xelatex','pdflatex','lualatex','git'];
    const found = Object.fromEntries(await Promise.all(names.map(async n => [n, await executable(n)])));
    const venv = path.join(p.root, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
    return { ...found, venv: await present(venv) ? venv : null };
  }
  async start(owner, p, m) {
    if ([...this.jobs.values()].filter(j => j.status === 'running').length >= 4 || [...this.jobs.values()].filter(j => j.owner === owner && j.status === 'running').length >= 2) throw new AppError('TASK_LIMIT', '本机最多同时运行 4 个任务，每台设备最多 2 个；请先停止旧任务。');
    const kind = m.kind;
    if (!['python','python-check','latex','git-status','git-diff'].includes(kind)) throw new AppError('TASK_KIND', '不支持此任务类型。');
    let file, command, args, cwd = p.root, pdfPath;
    const tools = await this.capabilities(p);
    if (kind.startsWith('git-')) {
      command = tools.git || missing('电脑上没有找到 Git。安装后重新启动 Agent。');
      args = ['--no-pager', '-c', 'core.quotepath=false', kind === 'git-status' ? 'status' : 'diff', ...(kind === 'git-status' ? ['--short','--branch'] : ['--no-ext-diff','--no-textconv','--stat','--patch'])];
    } else {
      file = await this.workspace.resolve(p,m.path);
      if (!(await fs.stat(file)).isFile()) throw new AppError('NOT_FILE','请选择一个文件。');
      if (kind.startsWith('python')) {
        if (!/\.py$/i.test(file)) throw new AppError('FILE_TYPE','请选择 .py 文件。');
        if (m.python) { if (typeof m.python !== 'string' || !path.isAbsolute(m.python) || !await present(m.python) || (process.platform === 'win32' && !/\.exe$/i.test(m.python))) throw new AppError('PYTHON_PATH','Python 解释器必须是电脑上已有的可执行文件完整路径。'); command = m.python; }
        else command = tools.venv || tools.python || tools.py || missing('找不到 Python。安装 Python 或在任务设置中指定解释器完整路径，然后重启 Agent。');
        const extra = m.args || [];
        if (!Array.isArray(extra) || extra.length > 40 || extra.some(x => typeof x !== 'string' || x.length > 2048 || x.includes('\0'))) throw new AppError('TASK_ARGS','参数无效；每行填写一个参数，最多 40 个。');
        args = kind === 'python' ? ['-u', file, ...extra] : ['-c', 'import ast,sys,tokenize; p=sys.argv[1]; f=tokenize.open(p); s=f.read(); f.close(); ast.parse(s,filename=p); print("Syntax OK: "+p)', file];
        if (m.cwd) cwd = await this.workspace.resolve(p,m.cwd);
      } else {
        if (!/\.tex$/i.test(file)) throw new AppError('FILE_TYPE','请选择 LaTeX 主文件（.tex）。');
        const engine = m.engine || 'xelatex';
        if (!['xelatex','pdflatex','lualatex'].includes(engine)) throw new AppError('TEX_ENGINE','不支持此 TeX 引擎。');
        if (!tools[engine]) missing(`找不到 ${engine}，请在电脑安装 TeX Live 或 MiKTeX，再重启 Agent。`);
        if (!tools.latexmk) missing('找不到 latexmk。请安装完整 TeX Live（含 latexmk 和 Perl）；它会自动处理交叉引用和参考文献。');
        const id = createHash('sha256').update(file).digest('hex').slice(0,16);
        await fs.mkdir(path.join(p.root,'.connection-build'), { recursive: true });
        const buildRoot = await this.workspace.resolve(p,'.connection-build');
        await fs.mkdir(path.join(buildRoot,id), { recursive: true });
        const output = await this.workspace.resolve(p,`.connection-build/${id}`);
        cwd = path.dirname(file); command = tools.latexmk;
        // -norc prevents hidden user/project recipes from enabling shell escape.
        args = ['-norc', engine === 'xelatex' ? '-xelatex' : engine === 'lualatex' ? '-lualatex' : '-pdf', '-interaction=nonstopmode', '-file-line-error', '-halt-on-error', '-no-shell-escape', `-outdir=${output}`, file];
        pdfPath = `.connection-build/${id}/${path.basename(file,path.extname(file))}.pdf`;
      }
    }
    for (const [id,j] of this.jobs) if (j.status !== 'running' && Date.now() - j.ended > 3600_000) this.jobs.delete(id);
    const done = [...this.jobs.values()].filter(j => j.status !== 'running').sort((a,b) => a.ended-b.ended);
    while (this.jobs.size >= 40 && done.length) this.jobs.delete(done.shift().id);
    const j = { id: randomUUID(), owner, projectId: p.id, kind, path: m.path || '', command, args, cwd, pdfPath, status: 'running', started: Date.now(), output: '', truncated: false, exitCode: null, stopped: false };
    this.jobs.set(j.id,j);
    const append = text => { j.output += text; if (j.output.length > 128*1024) { j.output = j.output.slice(-128*1024); j.truncated = true; } };
    append(`> ${path.basename(command)} ${args.map(x => /\s/.test(x) ? JSON.stringify(x) : x).join(' ')}\n工作目录：${cwd}\n\n`);
    const child = spawn(command, args, { cwd, windowsHide: true, shell: false, stdio: ['pipe','pipe','pipe'], env: { ...process.env, PYTHONIOENCODING:'utf-8', PYTHONUTF8:'1', GIT_OPTIONAL_LOCKS:'0', max_print_line:'200', shell_escape:'f' } });
    j.child = child;
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    child.stdout.on('data',append); child.stderr.on('data',append);
    child.stdin.on('error', () => {});
    child.on('error', e => { append(`\n无法启动任务：${e.message}\n`); });
    j.finished = new Promise(resolve => child.on('close', async code => {
      clearTimeout(j.timer); j.ended = Date.now(); j.exitCode = code; j.status = j.stopped ? 'stopped' : code === 0 ? 'success' : 'failed';
      if (j.pdfPath && j.status === 'success' && !await present(path.join(p.root,j.pdfPath))) { j.status = 'failed'; append('\n编译退出码为 0，但没有生成 PDF，请检查主文件名。\n'); }
      append(`\n[${j.status === 'success' ? '完成' : j.stopped ? '已停止' : '失败'} · 退出码 ${code ?? '—'}]\n`);
      resolve();
    }));
    j.timer = setTimeout(() => { append('\n任务已达到 10 分钟上限，正在停止。长期运行请使用终端。\n'); this.stop(owner,j.id).catch(() => {}); }, 10*60_000); j.timer.unref();
    return this.public(j);
  }
  public(j) { return { id:j.id, projectId:j.projectId, kind:j.kind, path:j.path, status:j.status, started:j.started, ended:j.ended, output:j.output, truncated:j.truncated, exitCode:j.exitCode, pdfPath:j.status === 'success' ? j.pdfPath : undefined }; }
  get(owner,id) { const j = this.jobs.get(id); if (!j || j.owner !== owner) throw new AppError('TASK_UNKNOWN','任务不存在或不属于当前设备。'); return j; }
  list(owner,p) { return [...this.jobs.values()].filter(j => j.owner === owner && j.projectId === p.id).sort((a,b) => b.started-a.started).map(j => ({...this.public(j),output:undefined})); }
  input(owner,id,text) { const j = this.get(owner,id); if (j.status !== 'running' || j.kind !== 'python') throw new AppError('TASK_INPUT','此任务不能接受输入。'); if (typeof text !== 'string' || text.length > 8192 || text.includes('\0')) throw new AppError('TASK_INPUT','输入过长或无效。'); j.child.stdin.write(text + '\n'); return { ok:true }; }
  async stop(owner,id) {
    const j = this.get(owner,id); if (j.status !== 'running') return this.public(j); j.stopped = true;
    if (process.platform === 'win32' && j.child.pid) {
      const killed = await new Promise(resolve => {
        const killer = spawn(path.join(process.env.SystemRoot || 'C:\\Windows','System32','taskkill.exe'), ['/PID',String(j.child.pid),'/T','/F'], { windowsHide:true, stdio:'ignore' });
        const timer = setTimeout(() => { killer.kill(); resolve(false); }, 4000);
        killer.once('error', () => { clearTimeout(timer); resolve(false); }); killer.once('close', code => { clearTimeout(timer); resolve(code === 0); });
      });
      if (!killed && j.status === 'running') { j.output += '\nWindows 无法终止完整进程树，正在直接停止任务主进程；若脚本自行启动了后台子进程，请在电脑上检查。\n'; j.child.kill(); }
    } else j.child.kill('SIGTERM');
    return this.public(j);
  }
  async close(owner) { const jobs = [...this.jobs.values()].filter(j => j.status === 'running' && (!owner || j.owner === owner)); await Promise.all(jobs.map(async j => { await this.stop(j.owner,j.id); await j.finished; })); }
}
