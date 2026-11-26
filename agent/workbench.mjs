import { Workspace, fileError } from './workspace.mjs';
import { Tasks } from './tasks.mjs';
import { AppError } from './auth.mjs';

export class Workbench {
  constructor(options) { this.files = new Workspace(options); this.tasks = new Tasks(this.files); }
  async dispatch(owner,m) {
    try {
      if (m.op === 'open') return await this.files.open(owner,m.root);
      const p = this.files.project(owner,m.projectId);
      switch(m.op) {
        case 'list': return await this.files.list(p,m.path,m.query,m.offset);
        case 'read': return await this.files.read(p,m.path);
        case 'save': return await this.files.save(p,m.path,m.text,m.revision);
        case 'create': return await this.files.create(p,m.path,m.directory === true);
        case 'rename': return await this.files.rename(p,m.path,m.nextPath);
        case 'trash': return await this.files.trash(p,m.path);
        case 'asset': return await this.files.asset(p,m.path,m.offset,m.revision);
        case 'search': return await this.files.search(p,m.query);
        case 'capabilities': return await this.tasks.capabilities(p);
        case 'run': return await this.files.locked('__task_start__', () => this.tasks.start(owner,p,m));
        case 'jobs': return { jobs: this.tasks.list(owner,p) };
        case 'job': return this.tasks.public(this.tasks.get(owner,m.jobId));
        case 'stopJob': return await this.tasks.stop(owner,m.jobId);
        case 'jobInput': return this.tasks.input(owner,m.jobId,m.text);
        default: throw new AppError('PROTOCOL','未知工作台操作，请更新电脑端和 APK。');
      }
    } catch(e) { throw fileError(e); }
  }
  close(owner) { return this.tasks.close(owner); }
}
