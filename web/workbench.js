import { draftStore } from './drafts.js';
import { Preview } from './preview.js';
import { icon, buttonIcon, fileIcon } from './icons.js';
import { renderAnsi, plainOutput } from './ansi.js';
const $=id=>document.getElementById(id);
const make=(tag,text,className)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(className)n.className=className;return n;};
const dirname=p=>p.split('/').slice(0,-1).join('/');
const basename=p=>p.split('/').pop();
const binary=p=>/\.(pdf|png|jpe?g|webp|gif)$/i.test(p);

export class Workbench {
  constructor({send,toast,confirm,chooseFolder,showTerminal,baseUrl,copyText,onLayoutChange,hasTerminalFor,onTerminalRoleChange}) {
    Object.assign(this,{send,toast,confirm,chooseFolder,showTerminal,baseUrl,copyText,onLayoutChange,hasTerminalFor,onTerminalRoleChange});
    this.pending=new Map();this.tabs=[];this.view='terminal';this.online=false;this.project=null;this.directory='';this.listGeneration=0;this.jobs=[];this.saving=false;this.draftWarned=false;this.dockOpen=false;this.dockTab='terminal';this.dockExpanded=false;
    this.mount();
    this.preview=new Preview({request:(op,data)=>this.request(op,data),openFile:p=>this.safe(()=>this.openFile(p)),toast,copyText});
    window.addEventListener('beforeunload',event=>{if(this.tabs.some(t=>this.dirty(t))){event.preventDefault();event.returnValue='';}});
    document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')for(const t of this.tabs)this.persist(t);});
    this.pollTimer=setInterval(()=>{if(this.online&&this.project&&document.visibilityState==='visible'&&!this.polling)this.poll();},1200);
  }
  mount() {
    const panel=make('section',undefined,'wb-panel');panel.id='wb-panel';panel.hidden=true;
    panel.innerHTML=`<section id="wb-files" class="wb-pane">
      <div class="wb-heading"><div class="wb-project-heading"><span class="wb-eyebrow">资源管理器</span><strong id="wb-project-name">项目文件</strong></div><button id="wb-change-project" class="small-button">打开文件夹</button></div>
      <nav id="wb-breadcrumbs" class="breadcrumbs" aria-label="项目内路径"></nav>
      <div class="wb-create-tools"><button id="wb-new-file">新建文件</button><button id="wb-new-folder">新建文件夹</button><button id="wb-search-project" title="项目全文搜索">搜索</button></div>
      <div class="wb-file-toolbar"><button id="wb-up" title="返回上一级">上一级</button><button id="wb-refresh" title="刷新当前目录">刷新</button><span id="wb-current-folder"></span><button id="wb-files-more" title="项目操作">更多</button></div>
      <form id="wb-filter" class="input-row wb-filter"><input id="wb-filter-text" placeholder="筛选当前目录" aria-label="筛选项目文件" autocapitalize="none"><button class="small-button">筛选</button></form>
      <p id="wb-directory-status" class="wb-path"></p><div id="wb-file-list" class="wb-list"></div></section>
    <section id="wb-edit" class="wb-pane" hidden>
      <div id="wb-tabs" class="wb-tabs" role="tablist" aria-label="已打开的文件"></div>
      <div class="wb-tools wb-editor-actions"><button id="wb-save" class="primary">保存</button><button id="wb-run">运行</button><button id="wb-preview-file">预览</button><button id="wb-edit-terminal" aria-pressed="false" title="在编辑界面呼出或收起内置终端">终端</button><button id="wb-find" title="查找与替换">查找</button><button id="wb-editor-more">更多</button></div>
      <div id="wb-editor-host" class="wb-editor-host"><p class="wb-message">从“文件”中打开 Python、LaTeX、Markdown 或其他文本文件。</p></div>
      <div id="wb-shortcuts" class="wb-tools wb-editor-shortcuts"><button data-command="indentMore">缩进</button><button data-command="indentLess">退格缩进</button><button data-command="undo">撤销</button><button data-command="redo">重做</button><button data-insert="()">( )</button><button data-insert="[]">[ ]</button><button data-insert="{}">{ }</button><button data-insert="&#92;">&#92;</button><button data-insert="$">$</button><button id="wb-hide-keyboard">收起键盘</button></div>
      <div id="wb-editor-status" class="wb-editor-status">尚未打开文件</div></section>
    <section id="wb-preview" class="wb-pane" hidden><div class="wb-heading"><strong id="wb-preview-title">预览</strong><button id="wb-preview-refresh" class="small-button">刷新</button></div><div id="wb-preview-controls" class="wb-tools" hidden></div><div id="wb-preview-body" class="wb-preview wb-scroll">打开 Markdown、PDF 或图片，或编译 LaTeX 后在这里查看。</div></section>
    <section id="wb-output" class="wb-pane" hidden><div class="wb-heading"><strong id="wb-task-status">运行与编译输出</strong><button id="wb-task-stop" class="small-button danger" disabled>停止</button></div><div class="wb-tools"><select id="wb-task-select" aria-label="选择任务"></select><button id="wb-task-pdf" hidden>打开 PDF</button><button id="wb-task-copy">复制日志</button><button id="wb-task-settings">任务设置</button></div><div id="wb-problems" class="wb-problems" hidden></div><pre id="wb-task-log" class="wb-task-log wb-scroll">运行 Python、语法检查或编译 LaTeX 后，输出会显示在这里。</pre><form id="wb-task-input-form" class="input-row wb-task-input" hidden><input id="wb-task-input" aria-label="Python 标准输入" placeholder="输入内容，发送给 Python input()" autocomplete="off"><button class="small-button">发送</button></form></section>`;
    const nav=make('nav',undefined,'workbench-nav');nav.id='wb-nav';nav.hidden=true;nav.setAttribute('aria-label','工作台视图');
    this.landscapeQuery=matchMedia('(orientation: landscape) and (min-width: 700px)');this.explorerOpen=true;this.externalTerminal=false;
    this.landscapeQuery.addEventListener?.('change',()=>{this.applyView();this.editor?.requestMeasure();});
    for(const [id,label,glyph] of [['files','文件','folder'],['edit','编辑','code'],['preview','预览','eye'],['terminal','终端','terminal']]) {const b=make('button');buttonIcon(b,glyph,label);b.dataset.view=id;b.onclick=()=>{if(id==='files'&&this.project&&this.landscapeQuery.matches&&this.view!=='terminal'){this.explorerOpen=!this.explorerOpen;this.applyView();return;}this.switchView(id);};nav.append(b);}
    document.querySelector('.workspace').append(panel,nav);
    const dock=make('section',undefined,'wb-dock');dock.id='wb-dock';dock.hidden=true;dock.innerHTML=`<div class="wb-dock-bar"><div class="wb-dock-tabs" role="tablist" aria-label="底部面板"><button id="wb-dock-terminal" role="tab">终端</button><button id="wb-dock-output" role="tab">输出</button></div><span id="wb-dock-caption"></span><button id="wb-dock-external" class="wb-dock-action" title="切换到独立终端">独立终端</button><button id="wb-dock-expand" title="全屏内置终端" aria-label="全屏内置终端"></button><button id="wb-dock-close" title="收起面板" aria-label="收起面板"></button></div><div id="wb-dock-body" class="wb-dock-body"><div id="wb-terminal-empty" class="wb-terminal-empty"><p>内置终端独立于外部终端，在当前项目目录运行</p><button id="wb-open-shell" class="primary">＋ 新建内置终端</button></div></div>`;
    panel.append(dock);$('wb-dock-body').append($('wb-output'));
    const dialogs=make('div');dialogs.innerHTML=`<dialog id="wb-project-menu" class="wb-dialog"><h2>项目操作</h2><div class="wb-menu"><button id="wb-project-terminal">新建项目终端</button><button id="wb-git">Git 状态</button><button id="wb-git-diff">Git 差异</button><button id="wb-project-menu-close">关闭</button></div></dialog><dialog id="wb-name-dialog" class="wb-dialog"><form id="wb-name-form"><h2 id="wb-name-title"></h2><p id="wb-name-location" class="wb-location"></p><label for="wb-name">名称</label><input id="wb-name" aria-label="名称" required autocapitalize="none" autocomplete="off" spellcheck="false"><p id="wb-name-hint" class="footnote"></p><div class="dialog-actions"><button type="button" id="wb-name-cancel">取消</button><button class="primary">确定</button></div></form></dialog>
      <dialog id="wb-file-menu" class="wb-dialog"><h2 id="wb-file-menu-title"></h2><div class="wb-menu"><button id="wb-rename">重命名 / 移动</button><button id="wb-copy-path">复制电脑完整路径</button><button id="wb-trash" class="danger">移至项目回收目录</button><button id="wb-file-menu-close">关闭</button></div></dialog>
      <dialog id="wb-editor-menu" class="wb-dialog"><h2>编辑器</h2><div class="wb-menu"><button id="wb-wrap">切换自动换行</button><button id="wb-goto">跳转到行</button><button id="wb-comment">注释 / 取消注释</button><button id="wb-fold">折叠代码</button><button id="wb-unfold">展开代码</button><button id="wb-check-python">Python 语法检查</button><button id="wb-save-all">保存全部</button><button id="wb-reload">重新读取磁盘文件</button><button id="wb-settings-open">解释器与编译设置</button><button id="wb-editor-menu-close">关闭</button></div><label>编辑字号<select id="wb-font"><option>11</option><option selected>12</option><option>13</option><option>14</option><option>16</option></select></label></dialog>
      <dialog id="wb-settings" class="wb-dialog"><h2>运行与编译设置</h2><p class="footnote">仅对当前项目生效，保存在这台手机。运行前会保存本项目所有已修改的标签页。</p><label>Python 解释器完整路径（可选）<input id="wb-python" placeholder="留空：项目 .venv → PATH 中的 Python" spellcheck="false"></label><label>Python 参数（每行一个，不需要加引号）<textarea id="wb-args" rows="3"></textarea></label><label>Python 工作目录（相对项目根目录，可留空）<input id="wb-run-cwd" placeholder="留空：项目根目录"></label><label>LaTeX 主文件（相对项目路径，可留空）<input id="wb-tex-main" placeholder="例如论文/main.tex；留空编译当前 .tex"></label><label>LaTeX 引擎<select id="wb-tex-engine"><option value="xelatex">XeLaTeX（默认，适合中文）</option><option value="pdflatex">pdfLaTeX</option><option value="lualatex">LuaLaTeX</option></select></label><p id="wb-tools-found" class="path-details">正在检查电脑工具链…</p><div class="dialog-actions"><button id="wb-settings-close">取消</button><button id="wb-settings-save" class="primary">保存设置</button></div></dialog>
      <dialog id="wb-conflict" class="wb-dialog"><h2>文件已在电脑上改变</h2><p class="footnote">下面显示最新磁盘内容和手机草稿。检查并手动合并后点击“采用合并内容”，再按保存；保存时仍会再次检测冲突。</p><details open><summary>电脑磁盘上的最新内容</summary><pre id="wb-conflict-disk" class="wb-disk"></pre></details><label>合并后的内容（初始为手机草稿）<textarea id="wb-conflict-text" spellcheck="false"></textarea></label><div class="dialog-actions"><button id="wb-conflict-close">保留草稿，稍后处理</button><button id="wb-conflict-use" class="primary">采用合并内容</button></div></dialog>
      <dialog id="wb-search-dialog" class="wb-dialog"><h2>项目全文搜索</h2><form id="wb-search-form" class="input-row"><input id="wb-query" placeholder="按字面内容搜索，忽略大小写" maxlength="200" required><button class="primary">搜索</button></form><p id="wb-search-status" class="footnote"></p><div id="wb-search-results"></div><div class="dialog-actions"><button id="wb-search-close">关闭</button></div></dialog>`;
    document.body.append(dialogs);
    const bind=(id,fn)=>$(id).onclick=()=>this.safe(fn);
    for(const [id,glyph,label] of [['wb-new-file','newFile','新建文件'],['wb-new-folder','newFolder','文件夹'],['wb-search-project','search','搜索'],['wb-up','up',''],['wb-refresh','refresh',''],['wb-files-more','more',''],['wb-save','save','保存'],['wb-run','play','运行'],['wb-preview-file','eye','预览'],['wb-edit-terminal','terminal','终端'],['wb-find','search',''],['wb-editor-more','more',''],['wb-dock-terminal','terminal','终端'],['wb-dock-output','output','输出'],['wb-dock-expand','expand','全屏'],['wb-dock-close','collapse','']]){buttonIcon($(id),glyph,label);if(!label)$(id).setAttribute('aria-label',$(id).title||({'wb-editor-more':'更多编辑操作'})[id]||id);}
    bind('wb-files-more',()=>$('wb-project-menu').showModal());bind('wb-project-menu-close',()=>$('wb-project-menu').close());
    bind('wb-edit-terminal',()=>{if(this.dockOpen&&this.dockTab==='terminal')this.toggleDock(false);else this.openDock('terminal');});
    bind('wb-dock-terminal',()=>this.openDock('terminal'));bind('wb-dock-output',()=>this.openDock('output'));bind('wb-dock-close',()=>this.toggleDock(false));bind('wb-dock-expand',()=>{this.dockExpanded=!this.dockExpanded;this.applyView();});bind('wb-open-shell',()=>this.showTerminal(this.project?.root,'dock'));
    bind('wb-dock-external',()=>this.openExternalTerminal(false));
    bind('wb-change-project',()=>this.chooseFolder());bind('wb-up',()=>this.list(dirname(this.directory)));bind('wb-refresh',()=>this.list(this.directory));
    bind('wb-new-file',()=>this.newEntry(false));bind('wb-new-folder',()=>this.newEntry(true));bind('wb-search-project',()=>{$('wb-search-dialog').showModal();});
    bind('wb-project-terminal',()=>{$('wb-project-menu').close();this.openDock('terminal');this.showTerminal(this.project?.root,'dock');});bind('wb-git',()=>{$('wb-project-menu').close();return this.run('git-status');});bind('wb-git-diff',()=>{$('wb-project-menu').close();return this.run('git-diff');});
    $('wb-filter').onsubmit=e=>{e.preventDefault();this.safe(()=>this.list(this.directory));};
    bind('wb-save',()=>this.save());bind('wb-run',()=>this.run());bind('wb-preview-file',()=>this.showPreview());bind('wb-find',()=>this.editor&&this.cm.openSearchPanel(this.editor));
    bind('wb-editor-more',()=>{$('wb-editor-menu').showModal();});bind('wb-hide-keyboard',()=>{document.activeElement?.blur();});
    for(const b of $('wb-shortcuts').querySelectorAll('[data-command],[data-insert]')) {b.onpointerdown=e=>e.preventDefault();b.onclick=()=>{if(!this.editor||!this.current)return;this.editor.focus();if(b.dataset.command)this.cm[b.dataset.command](this.editor);else this.editor.dispatch(this.editor.state.replaceSelection(b.dataset.insert));};}
    bind('wb-preview-refresh',()=>this.showPreview(this.previewItem?.path, true));
    $('wb-name-cancel').onclick=()=>{$('wb-name-dialog').close();this.nameResolve?.(null);this.nameResolve=null;};
    $('wb-name-dialog').oncancel=()=>{this.nameResolve?.(null);this.nameResolve=null;};
    $('wb-name-form').onsubmit=e=>{e.preventDefault();const value=$('wb-name').value.trim();if(!value)return;$('wb-name-dialog').close();this.nameResolve?.(value);this.nameResolve=null;};
    for(const [button,dialog] of [['wb-file-menu-close','wb-file-menu'],['wb-editor-menu-close','wb-editor-menu'],['wb-settings-close','wb-settings'],['wb-conflict-close','wb-conflict'],['wb-search-close','wb-search-dialog']])$(button).onclick=()=>$(dialog).close();
    bind('wb-rename',()=>this.rename());bind('wb-trash',()=>this.trash());bind('wb-copy-path',async()=>{await this.copyText(this.project.root.replace(/[\\/]$/,'')+'/'+this.menuEntry.path);$('wb-file-menu').close();this.toast('已复制路径。');});
    bind('wb-wrap',()=>{this.wrap=!this.wrap;localStorage.setItem('connection-editor-wrap',String(this.wrap));this.reconfigure();$('wb-editor-menu').close();});
    for(const [id,command]of[['wb-goto','gotoLine'],['wb-comment','toggleComment'],['wb-fold','foldAll'],['wb-unfold','unfoldAll']])bind(id,()=>{$('wb-editor-menu').close();if(this.editor){this.editor.focus();this.cm[command](this.editor);}});
    bind('wb-check-python',()=>{$('wb-editor-menu').close();return this.run('python-check');});bind('wb-save-all',()=>{$('wb-editor-menu').close();return this.saveAll();});bind('wb-reload',()=>this.reload());
    for(const id of ['wb-settings-open','wb-task-settings'])bind(id,()=>this.settingsDialog());
    $('wb-font').value=localStorage.getItem('connection-editor-font')||'12';$('wb-font').onchange=()=>{localStorage.setItem('connection-editor-font',$('wb-font').value);this.font();};
    $('wb-settings-save').onclick=()=>{this.settings={python:$('wb-python').value.trim(),args:$('wb-args').value.split(/\r?\n/).filter(Boolean),cwd:$('wb-run-cwd').value.trim(),main:$('wb-tex-main').value.trim(),engine:$('wb-tex-engine').value};localStorage.setItem(this.settingsKey,JSON.stringify(this.settings));$('wb-settings').close();};
    bind('wb-task-stop',async()=>{if(this.job)await this.request('stopJob',{jobId:this.job.id});await this.poll();});
    bind('wb-task-pdf',()=>this.showPreview(this.job.pdfPath));bind('wb-task-copy',async()=>{await this.copyText(plainOutput(this.job?.output||''));this.toast('已复制日志。');});
    $('wb-task-select').onchange=()=>this.safe(async()=>{this.job=await this.request('job',{jobId:$('wb-task-select').value});this.renderJob();});
    $('wb-task-input-form').onsubmit=e=>{e.preventDefault();const text=$('wb-task-input').value;this.safe(async()=>{await this.request('jobInput',{jobId:this.job.id,text});$('wb-task-input').value='';});};
    $('wb-search-form').onsubmit=e=>{e.preventDefault();this.safe(()=>this.search());};
    this.wrap=localStorage.getItem('connection-editor-wrap')!=='false';
  }
  async safe(fn) {try{return await fn();}catch(e){this.toast(e.message||String(e));}}
  request(op,data={}) {
    if(!this.online)return Promise.reject(new Error('电脑尚未连接。手机草稿仍然保留，重连后再保存。'));
    return new Promise((resolve,reject)=>{const requestId=crypto.randomUUID();const timer=setTimeout(()=>{this.pending.delete(requestId);reject(new Error('操作超时。保存或创建可能已完成，请刷新检查；不会自动重发。'));},30000);this.pending.set(requestId,{resolve,reject,timer});if(!this.send({type:'workbench',requestId,op,projectId:this.project?.id,...data})){clearTimeout(timer);this.pending.delete(requestId);reject(new Error('当前未连接电脑。'));}});
  }
  handle(m) {
    if(!m.requestId||!this.pending.has(m.requestId))return false;
    const p=this.pending.get(m.requestId);clearTimeout(p.timer);this.pending.delete(m.requestId);
    if(m.type==='error')p.reject(Object.assign(new Error(m.code==='PROTOCOL'?'电脑端需要更新到 0.4.0 并重启后才能使用工作台。':m.message),{code:m.code}));else p.resolve(m.result);return true;
  }
  connection(online) {
    const was=this.online;this.online=online;
    if(!online&&was){for(const p of this.pending.values()){clearTimeout(p.timer);p.reject(new Error('连接中断，草稿已保留。重连后检查磁盘内容再保存；不会自动重发写入。'));}this.pending.clear();}
    this.applyView();
    this.editorStatus();
    if(online&&!was&&this.project)this.safe(async()=>{const p=await this.request('open',{root:this.project.root});this.project=p;await this.poll();});
  }
  reset() {
    for(const t of this.tabs)this.persist(t);
    this.preview.clear();this.editor?.destroy();this.editor=null;this.current=null;this.project=null;this.tabs=[];this.jobs=[];this.job=null;this.view='terminal';this.externalTerminal=false;this.explorerOpen=true;
    $('wb-editor-host').replaceChildren(make('p','从“文件”打开代码。','wb-message'));this.renderTabs();this.renderJob();this.applyView();
  }
  applyView() {
    const workspace=document.querySelector('.workspace');
    const standalone=!this.project||this.externalTerminal||this.view==='terminal';
    const showing=!!this.project&&!standalone;
    const landscape=showing&&this.landscapeQuery.matches;
    const inEditor=showing&&this.view==='edit';
    const dockVisible=inEditor&&this.dockOpen;
    const dockFullscreen=dockVisible&&this.dockExpanded;
    const available=(this.online||!!this.project)&&!this.externalTerminal;
    workspace.classList.toggle('with-workbench',available&&!dockFullscreen);
    workspace.classList.toggle('landscape-workbench',landscape);
    workspace.classList.toggle('has-dock',dockVisible);
    workspace.classList.toggle('explorer-collapsed',landscape&&!this.explorerOpen);
    workspace.classList.toggle('tui-expanded',landscape&&dockFullscreen);
    $('wb-nav').hidden=!available||dockFullscreen;
    $('wb-panel').hidden=!showing;
    document.body.classList.toggle('has-workbench',showing);
    document.body.classList.toggle('dock-fullscreen',dockFullscreen);
    document.body.classList.toggle('external-terminal-mode',!!this.project&&this.externalTerminal);
    $('return-workbench').hidden=!this.project||!this.externalTerminal;
    const role=dockVisible&&this.dockTab==='terminal'?'dock':(standalone?'standalone':null);
    const hasRoleSession=role?(this.hasTerminalFor?this.hasTerminalFor(role):document.body.classList.contains('has-session')):false;
    const terminal=$('terminal-panel'),destination=showing?$('wb-dock-body'):workspace;
    if(terminal.parentElement!==destination)destination.insertBefore(terminal,showing?null:$('wb-panel'));
    if(showing){$('welcome').hidden=true;$('empty-state').hidden=true;terminal.hidden=!dockVisible||this.dockTab!=='terminal'||!hasRoleSession;}
    else {$('welcome').hidden=this.online||hasRoleSession;$('empty-state').hidden=!this.online||hasRoleSession;terminal.hidden=!hasRoleSession;}
    $('wb-files').hidden=!showing||dockFullscreen||(landscape?!this.explorerOpen:this.view!=='files');
    $('wb-edit').hidden=!showing||dockFullscreen||(landscape?!['edit','files'].includes(this.view):this.view!=='edit');
    $('wb-preview').hidden=!showing||dockFullscreen||this.view!=='preview';
    $('wb-dock').hidden=!dockVisible;$('wb-dock').classList.toggle('expanded',dockFullscreen);$('wb-output').hidden=!dockVisible||this.dockTab!=='output';$('wb-terminal-empty').hidden=!dockVisible||this.dockTab!=='terminal'||hasRoleSession;
    for(const tab of ['terminal','output']){$('wb-dock-'+tab).setAttribute('aria-selected',String(this.dockTab===tab));}
    $('wb-edit-terminal').setAttribute('aria-pressed',String(dockVisible&&this.dockTab==='terminal'));
    $('wb-dock-expand').setAttribute('aria-label',dockFullscreen?'退出全屏':'全屏内置终端');$('wb-dock-expand').title=dockFullscreen?'退出全屏':'全屏内置终端';$('wb-dock-expand').setAttribute('aria-pressed',String(dockFullscreen));
    if(this.lastDockFullscreen!==dockFullscreen){this.lastDockFullscreen=dockFullscreen;buttonIcon($('wb-dock-expand'),dockFullscreen?'collapse':'expand',dockFullscreen?'还原':'全屏');}
    for(const b of $('wb-nav').querySelectorAll('button')){const active=b.dataset.view==='terminal'?standalone&&this.view==='terminal':b.dataset.view==='files'&&landscape?this.explorerOpen&&this.view!=='terminal':b.dataset.view===this.view;b.classList.toggle('active',active);b.setAttribute('aria-current',active?'page':'false');}
    $('wb-save').disabled=!this.current||!this.online||this.saving;
    if(role)this.onTerminalRoleChange?.(role);
    requestAnimationFrame(()=>this.onLayoutChange?.());
  }
  openDock(tab='terminal') {this.externalTerminal=false;this.view='edit';this.dockOpen=true;this.dockTab=tab;this.applyView();this.editor?.requestMeasure();}
  toggleDock(open=!this.dockOpen) {this.dockOpen=open;if(!open)this.dockExpanded=false;this.applyView();this.editor?.requestMeasure();}
  openExternalTerminal(create=false) {this.dockExpanded=false;this.externalTerminal=false;this.view='terminal';this.applyView();if(create)this.showTerminal(this.project?.root);}
  returnToWorkbench() {this.externalTerminal=false;if(this.view==='terminal')this.view=this.current?'edit':'files';this.applyView();this.editor?.requestMeasure();}
  switchView(view) {
    if(view==='output'&&this.project){this.openDock('output');return;}
    if(view!=='terminal'&&!this.project){this.chooseFolder();return;}
    if(this.view!==view)$('toast').hidden=true;
    this.externalTerminal=false;this.view=view;if(view!=='edit')this.dockExpanded=false;if(view==='terminal')this.showTerminal();this.applyView();this.editor?.requestMeasure();
  }
  async openProject(root) {
    if(this.project?.root!==root&&this.tabs.some(t=>this.dirty(t))&&!await this.confirm('切换项目？','未保存的内容会保留为本机草稿，重新打开对应文件时恢复。'))return;
    for(const t of this.tabs)await this.persist(t);
    if(this.project?.root===root){this.switchView('files');await this.list(this.directory);return;}
    const p=await this.request('open',{root});this.preview.clear();this.project=p;this.externalTerminal=false;this.explorerOpen=true;this.directory='';$('wb-filter-text').value='';this.dockOpen=false;this.dockExpanded=false;this.tabs=[];this.current=null;this.editor?.destroy();this.editor=null;$('wb-editor-host').replaceChildren(make('p','从“文件”中打开要编辑的文件。','wb-message'));this.renderTabs();
    this.settingsKey=`connection-project-settings:${this.baseUrl()}:${p.root}`;try{this.settings=JSON.parse(localStorage.getItem(this.settingsKey)||'{}');}catch{this.settings={};}
    localStorage.setItem(`connection-project:${this.baseUrl()}`,p.root);$('wb-project-name').textContent=p.name;$('wb-project-name').title=p.root;this.jobs=[];this.job=null;this.renderJob();this.switchView('files');await this.list('');await this.poll();
  }
  async list(dir=this.directory,offset=0) {
    if(dir!==this.directory)$('wb-filter-text').value='';
    const gen=++this.listGeneration;const result=await this.request('list',{path:dir,query:$('wb-filter-text').value,offset});if(gen!==this.listGeneration)return;
    this.directory=result.path;const host=$('wb-file-list');if(!offset)host.replaceChildren();host.querySelector('.wb-more')?.remove();
    $('wb-breadcrumbs').replaceChildren();let current='';const root=make('button',this.project.name);root.onclick=()=>this.safe(()=>this.list(''));$('wb-breadcrumbs').append(root);
    for(const part of dir.split('/').filter(Boolean)){current=[current,part].filter(Boolean).join('/');const dest=current,b=make('button',part);b.onclick=()=>this.safe(()=>this.list(dest));$('wb-breadcrumbs').append(make('span','/'),b);}
    $('wb-up').disabled=!dir;$('wb-current-folder').textContent=dir?basename(dir):'项目根目录';$('wb-current-folder').title=dir||this.project.root;$('wb-directory-status').textContent=`${result.total} 项${result.truncated?' · 此目录只扫描前 10000 项':''}`;
    for(const entry of result.entries){const row=make('div',undefined,'wb-row'),b=make('button');b.append(fileIcon(entry),make('span',entry.name,'wb-name'));b.title=entry.name;b.dataset.path=entry.path;b.onclick=()=>this.safe(()=>entry.kind==='folder'?this.list(entry.path):this.openFile(entry.path));const more=make('button',undefined,'wb-row-more');more.append(icon('more'));more.setAttribute('aria-label','操作 '+entry.name);more.onclick=()=>{this.menuEntry=entry;$('wb-file-menu-title').textContent=entry.name;$('wb-file-menu').showModal();};row.append(b,more);host.append(row);}
    if(!result.total)host.append(make('p','没有匹配的文件或文件夹。','wb-message'));
    if(result.nextOffset!==null){const more=make('button','加载更多','wb-more full');more.onclick=()=>this.safe(()=>this.list(dir,result.nextOffset));host.append(more);}
  }
  askName(title,value='',base=this.directory,hint='输入名称，将创建在上方文件夹内。') {$('wb-name-title').textContent=title;$('wb-name').value=value;$('wb-name-location').textContent=this.project.root.replace(/[\\/]$/,'')+(base?'/'+base:'');$('wb-name-hint').textContent=hint;$('wb-name-dialog').showModal();$('wb-name').focus();$('wb-name').select();return new Promise(resolve=>{this.nameResolve=resolve;});}
  async newEntry(directory) {const folder=this.directory;const name=await this.askName(directory?'新建文件夹':'新建文件','',folder);if(!name)return;if(/[\\/]/.test(name)||name==='.'||name==='..')throw new Error('请只输入名称，先进入目标文件夹再创建。');const relative=[folder,name].filter(Boolean).join('/');await this.request('create',{path:relative,directory});$('wb-filter-text').value='';await this.list(folder);if(!directory)await this.openFile(relative);else this.toast('文件夹已创建。');}
  async rename() {const e=this.menuEntry;$('wb-file-menu').close();if(this.tabs.some(t=>t.path===e.path||t.path.startsWith(e.path+'/')))throw new Error('请先保存并关闭该文件或目录下的标签页，再重命名。');const name=await this.askName('重命名 / 移动',e.path,'','路径相对于上方项目根目录；修改末尾名称可重命名，目标父目录须已存在。');if(!name||name===e.path)return;await this.request('rename',{path:e.path,nextPath:name});await this.list(this.directory);}
  async trash() {const e=this.menuEntry;$('wb-file-menu').close();if(this.tabs.some(t=>t.path===e.path||t.path.startsWith(e.path+'/')))throw new Error('请先保存并关闭相关标签页，再移入回收目录。');if(!await this.confirm('移至项目回收目录？',e.path+'\n文件会移动到项目根目录的 .connection-trash，可在电脑上恢复。'))return;const r=await this.request('trash',{path:e.path});this.toast('已移动到 '+r.backup);await this.list(this.directory);}
  draftKey(t) {return `${this.baseUrl()}\n${this.project.root}\n${t.path}`;}
  text(t=this.current) {return t?.state?.doc.toString()??t?.text??'';}
  dirty(t=this.current) {return !!t&&this.text(t)!==t.baseText;}
  async persist(t) {
    if(!t||!this.project)return;clearTimeout(t.draftTimer);
    try {await draftStore(this.dirty(t)?'put':'delete',this.draftKey(t),{text:this.text(t),baseText:t.baseText,revision:t.revision,at:Date.now()});}
    catch {if(!this.draftWarned){this.draftWarned=true;this.toast('本机草稿存储不可用，请及时保存到电脑，勿关闭应用。',10000);}}
  }
  async openFile(path,line) {
    if(binary(path)){await this.showPreview(path);return;}
    let t=this.tabs.find(t=>t.path===path);
    if(!t){
      if(this.tabs.length>=12)throw new Error('最多同时打开 12 个文件，请先关闭部分标签页。');
      const [data,cm]=await Promise.all([this.request('read',{path}),this.cm?Promise.resolve(this.cm):import('./vendor/editor.js').catch(()=>{throw new Error('编辑器资源尚未构建。请在电脑运行 Install-Workbench.cmd，再刷新网页或安装重新打包的 APK。');})]);this.cm=cm;
      // Another tap may have completed while the file was loading.
      t=this.tabs.find(t=>t.path===path);
      if(!t){t={...data,baseText:data.text};let draft;try{draft=await draftStore('get',this.draftKey(t));}catch{}
        if(draft&&draft.text!==data.text){t.text=draft.text;t.baseText=draft.baseText;t.revision=draft.revision;this.toast(draft.revision===data.revision?'已恢复本机未保存的草稿。':'已恢复手机草稿；电脑文件也已改变，保存时需要合并。',9000);}
        if(data.mixedEol)this.toast('此文件混用了换行格式，可查看但暂不保存，请先在电脑上统一换行。',9000);
        t.theme=new cm.Compartment();t.wrapping=new cm.Compartment();
        t.state=cm.EditorState.create({doc:t.text,extensions:cm.extensions({name:path,dark:document.documentElement.dataset.theme==='dark',wrap:this.wrap,theme:t.theme,wrapping:t.wrapping,onSave:()=>this.safe(()=>this.save()),onChange:update=>{t.state=update.state;if(update.docChanged){clearTimeout(t.draftTimer);t.draftTimer=setTimeout(()=>this.persist(t),350);this.renderTabs();}this.editorStatus();}})});
        this.tabs.push(t);
      }
    }
    this.current=t;
    if(!this.editor){$('wb-editor-host').replaceChildren();this.editor=new this.cm.EditorView({state:t.state,parent:$('wb-editor-host')});}else this.editor.setState(t.state);
    this.switchView('edit');this.renderTabs();this.font();this.editorStatus();
    if(line){const l=t.state.doc.line(Math.max(1,Math.min(line,t.state.doc.lines)));this.editor.dispatch({selection:{anchor:l.from},effects:this.cm.EditorView.scrollIntoView(l.from,{y:'center'})});}
  }
  renderTabs() {
    $('wb-tabs').replaceChildren();for(const t of this.tabs){const row=make('div',undefined,'wb-tab'+(this.current===t?' active':'')),b=make('button',`${this.dirty(t)?'● ':''}${basename(t.path)}`);b.title=t.path;b.setAttribute('role','tab');b.setAttribute('aria-selected',String(t===this.current));b.onclick=()=>this.safe(()=>this.openFile(t.path));const close=make('button','×');close.setAttribute('aria-label','关闭 '+t.path);close.onclick=()=>this.safe(()=>this.closeTab(t));row.append(b,close);$('wb-tabs').append(row);}this.applyView();
  }
  async closeTab(t) {
    if(this.dirty(t)&&!await this.confirm('舍弃未保存的修改并关闭？',t.path+'\n如果要保留，请取消并先保存。'))return;
    clearTimeout(t.draftTimer);await draftStore('delete',this.draftKey(t));this.tabs=this.tabs.filter(x=>x!==t);
    if(this.current===t){this.current=null;if(this.tabs.length)await this.openFile(this.tabs.at(-1).path);else{this.editor?.destroy();this.editor=null;$('wb-editor-host').replaceChildren(make('p','从“文件”打开代码。','wb-message'));}}
    this.renderTabs();this.editorStatus();
  }
  editorStatus() {const t=this.current;if(!t)return;$('wb-editor-status').textContent=`${this.online?'':'离线草稿 · '}${this.dirty(t)?'未保存 · ':''}${t.encoding} · ${t.eol} · 行 ${t.state.doc.lineAt(t.state.selection.main.head).number} / ${t.state.doc.lines} · ${t.path}`;}
  font() {if(this.editor)this.editor.dom.style.fontSize=($('wb-font').value||12)+'px';}
  reconfigure() {if(!this.cm)return;for(const t of this.tabs){const effects=[t.theme.reconfigure(this.cm.themeExtension(document.documentElement.dataset.theme==='dark')),t.wrapping.reconfigure(this.wrap?this.cm.EditorView.lineWrapping:[])];if(t===this.current&&this.editor)this.editor.dispatch({effects});else t.state=t.state.update({effects}).state;}}
  async save(t=this.current) {
    if(!t||!this.dirty(t))return true;if(this.saving)throw new Error('正在保存，请稍候。');this.saving=true;this.applyView();
    const text=this.text(t);
    try {const r=await this.request('save',{path:t.path,text,revision:t.revision});t.baseText=text;t.revision=r.revision;t.size=r.size;await this.persist(t);this.renderTabs();this.editorStatus();return true;}
    catch(e){if(e.code==='FILE_CONFLICT'){await this.conflict(t);return false;}throw e;}
    finally{this.saving=false;this.applyView();}
  }
  async saveAll() {for(const t of this.tabs)if(!await this.save(t))return false;return true;}
  async conflict(t) {
    const disk=await this.request('read',{path:t.path});$('wb-conflict-disk').textContent=disk.text;$('wb-conflict-text').value=this.text(t);$('wb-conflict').showModal();
    $('wb-conflict-use').onclick=()=>{if(!this.tabs.includes(t))return;$('wb-conflict').close();const value=$('wb-conflict-text').value;t.baseText=disk.text;t.revision=disk.revision;t.encoding=disk.encoding;t.eol=disk.eol;
      if(t===this.current)this.editor.dispatch({changes:{from:0,to:t.state.doc.length,insert:value}});else t.state=t.state.update({changes:{from:0,to:t.state.doc.length,insert:value}}).state;
      this.persist(t);this.renderTabs();this.toast('已采用合并内容，请检查后点击保存。');};
  }
  async reload() {$('wb-editor-menu').close();const t=this.current;if(!t)return;if(this.dirty(t)&&!await this.confirm('丢弃手机修改并重新读取？',t.path))return;const disk=await this.request('read',{path:t.path});t.baseText=disk.text;t.revision=disk.revision;t.encoding=disk.encoding;t.eol=disk.eol;this.editor.dispatch({changes:{from:0,to:t.state.doc.length,insert:disk.text}});await this.persist(t);this.renderTabs();}
  async showPreview(path=this.current?.path, refresh=false) {
    if(!path)throw new Error('请先打开 Markdown、PDF 或图片文件。');
    let text;const t=this.tabs.find(t=>t.path===path);
    if(!binary(path))text=t?this.text(t):(await this.request('read',{path})).text;
    this.previewItem={path,text};$('wb-preview-title').textContent=basename(path)+(t&&this.dirty(t)?' · 未保存草稿':'');$('wb-preview-title').title=path;this.switchView('preview');$('wb-preview-controls').hidden=!/\.pdf$/i.test(path);
    await this.preview.show({path,text},$('wb-preview-body'),$('wb-preview-controls'));
  }
  async settingsDialog() {
    if(!this.project)throw new Error('请先打开项目。');$('wb-editor-menu').close();const s=this.settings||{};$('wb-python').value=s.python||'';$('wb-args').value=(s.args||[]).join('\n');$('wb-run-cwd').value=s.cwd||'';$('wb-tex-main').value=s.main||'';$('wb-tex-engine').value=s.engine||'xelatex';$('wb-settings').showModal();
    const found=await this.request('capabilities');$('wb-tools-found').textContent=Object.entries(found).map(([name,file])=>`${name}: ${file||'未找到'}`).join('\n');
  }
  async run(kind) {
    if(!this.project)throw new Error('请先打开项目。');let path=this.current?.path;
    if(!kind)kind=/\.py$/i.test(path||'')?'python':/\.tex$/i.test(path||'')?'latex':/\.(md|markdown)$/i.test(path||'')?'markdown':null;
    if(!kind)throw new Error('当前文件没有运行配方。Python 可运行，LaTeX 可编译；其他命令请使用项目终端。');
    if(kind==='markdown')return this.showPreview();
    if(this.tabs.some(t=>this.dirty(t))){if(!await this.confirm('保存修改并执行？','将保存本项目所有已打开且修改过的文件，再启动任务。'))return;if(!await this.saveAll())return;}
    const s=this.settings||{};if(kind==='latex')path=s.main||path;
    const job=await this.request('run',{kind,path,python:s.python,args:s.args||[],cwd:s.cwd||'',engine:s.engine||'xelatex'});this.job=job;this.jobs.unshift(job);this.renderJob();this.switchView('output');
  }
  async poll() {
    if(!this.project||!this.online)return;this.polling=true;
    try{const r=await this.request('jobs');const old=this.job;this.jobs=r.jobs;const selected=this.jobs.find(j=>j.id===old?.id)||this.jobs[0];this.job=selected?await this.request('job',{jobId:selected.id}):null;this.renderJob();
      if(old?.status==='running'&&this.job?.id===old.id&&this.job.status!=='running'&&this.job.pdfPath){this.toast('LaTeX 编译完成，点击“打开 PDF”查看。');}
    }catch{}finally{this.polling=false;}
  }
  renderJob() {
    const j=this.job,select=$('wb-task-select'),signature=JSON.stringify(this.jobs.map(job=>[job.id,job.kind,job.path,job.status]));if(signature!==this.renderedJobs){select.replaceChildren();for(const job of this.jobs)select.add(new Option(`${job.kind} · ${basename(job.path)||'项目'} · ${job.status}`,job.id));this.renderedJobs=signature;}if(j)select.value=j.id;
    const pre=$('wb-task-log'),atBottom=pre.scrollTop+pre.clientHeight>=pre.scrollHeight-50,output=j?`${j.truncated?'[输出超过限制，仅显示末尾 128K 字符]\n':''}${j.output}`:'运行、语法检查和编译的输出会显示在这里。';if(output!==this.renderedOutput){renderAnsi(pre,output);this.renderedOutput=output;if(atBottom)pre.scrollTop=pre.scrollHeight;}
    $('wb-task-status').textContent=j?`${({running:'正在执行',success:'已完成',failed:'执行失败',stopped:'已停止'})[j.status]} · ${j.kind}${j.exitCode!==null?' · '+j.exitCode:''}`:'运行与编译输出';$('wb-task-stop').disabled=!j||j.status!=='running'||!this.online;$('wb-task-pdf').hidden=!j?.pdfPath;$('wb-task-input-form').hidden=!(j?.kind==='python'&&j.status==='running');
    const problems=$('wb-problems');problems.replaceChildren();if(j){const found=[];for(const line of j.output.split('\n')){const py=line.match(/File "([^"]+)", line (\d+)/);const tex=line.match(/^(.+?\.tex):(\d+):\s*(.+)/i);const m=py||tex;if(!m)continue;let file=m[1].replaceAll('\\','/'),root=this.project.root.replaceAll('\\','/').replace(/\/$/,'')+'/';if(file.toLowerCase().startsWith(root.toLowerCase()))file=file.slice(root.length);else if(/^[a-z]:|^\//i.test(file))continue;else file=[dirname(j.path),file.replace(/^\.\//,'')].filter(Boolean).join('/');const key=file+':'+m[2];if(found.includes(key))continue;found.push(key);const b=make('button',key+' '+(m[3]||'打开源文件'));b.onclick=()=>this.safe(()=>this.openFile(file,Number(m[2])));problems.append(b);if(found.length>=12)break;}}problems.hidden=!problems.childElementCount;
  }
  async search() {$('wb-search-status').textContent='正在搜索…';const r=await this.request('search',{query:$('wb-query').value});$('wb-search-results').replaceChildren();$('wb-search-status').textContent=`${r.results.length} 条匹配${r.truncated?' · 已达到扫描上限，请缩小项目范围':''}（跳过依赖、版本库、构建目录）`;for(const hit of r.results){const b=make('button',`${hit.path}:${hit.line}\n${hit.text}`,'full');b.style.cssText='text-align:left;white-space:pre-wrap;margin-top:5px;font-size:12px;overflow-wrap:anywhere';b.onclick=()=>{$('wb-search-dialog').close();this.safe(()=>this.openFile(hit.path,hit.line));};$('wb-search-results').append(b);}}
}
