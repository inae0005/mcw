export class Preview {
  constructor({ request, openFile, toast, copyText }) { Object.assign(this,{request,openFile,toast,copyText}); this.generation=0; this.urls=[]; this.page=1; this.zoom=1; }
  async bytes(path) {
    const chunks=[]; let offset=0, revision;
    do {
      const result=await this.request('asset',{path,offset,revision}); revision=result.revision;
      const raw=atob(result.data); const chunk=new Uint8Array(raw.length); for(let i=0;i<raw.length;i++) chunk[i]=raw.charCodeAt(i);
      chunks.push(chunk); offset=result.next;
    } while(offset !== null);
    const data=new Uint8Array(chunks.reduce((n,c)=>n+c.length,0)); let pos=0; for(const c of chunks) { data.set(c,pos); pos+=c.length; } return data;
  }
  clear() {
    this.generation++;for(const url of this.urls)URL.revokeObjectURL(url);this.urls=[];
    const renderTask=this.renderTask;this.renderTask=null;if(typeof renderTask?.cancel==='function'){try{renderTask.cancel();}catch{}}
    const pdf=this.pdf,loading=this.loading;this.pdf=null;this.loading=null;
    const resource=typeof pdf?.destroy==='function'?pdf:loading;
    if(typeof resource?.destroy==='function'){try{const result=resource.destroy();result?.catch?.(()=>{});}catch{}}
  }
  resolveLink(base,link) {
    if (!link || /^(?:[a-z][a-z\d+.-]*:|\/\/|[\\/])/i.test(link)) return null;
    let decoded; try { decoded=decodeURIComponent(link.split('#')[0].split('?')[0]); } catch { return null; }
    if (!decoded) return null;
    const parts=base.split('/').slice(0,-1); for(const p of decoded.replaceAll('\\','/').split('/')) { if(p==='..') { if(!parts.length)return null; parts.pop(); } else if(p && p!=='.')parts.push(p); } return parts.join('/');
  }
  async show({path,text}, target, controls) {
    this.clear(); const gen=this.generation; this.target=target; this.controls=controls; this.path=path;
    target.className='wb-preview wb-scroll'; target.textContent='正在加载预览…'; controls.replaceChildren();
    try {
      if (/\.pdf$/i.test(path)) {
        const [pdfjs,data]=await Promise.all([import('./vendor/pdf.mjs'),this.bytes(path)]);
        if(gen!==this.generation)return;
        pdfjs.GlobalWorkerOptions.workerSrc=new URL('./vendor/pdf.worker.mjs',import.meta.url).href;
        const base=new URL('./vendor/pdf/',import.meta.url).href;
        const loading=pdfjs.getDocument({data,isEvalSupported:false,useWasm:false,cMapUrl:base+'cmaps/',cMapPacked:true,standardFontDataUrl:base+'standard_fonts/'});
        this.loading=loading; const pdf=await loading.promise; if(gen!==this.generation) { await pdf.destroy();return; }
        this.pdf=pdf; this.page=1; this.zoom=1; target.className='wb-pdf wb-scroll';
        const prev=this.button('上一页',()=>this.turn(-1)), next=this.button('下一页',()=>this.turn(1));
        this.pageInput=document.createElement('input'); this.pageInput.type='number'; this.pageInput.min='1';this.pageInput.max=String(pdf.numPages);this.pageInput.value='1';this.pageInput.style.cssText='width:55px;padding:5px;font-size:12px';this.pageInput.setAttribute('aria-label','PDF 页码');
        this.pageInput.onchange=()=>{this.page=Math.max(1,Math.min(pdf.numPages,Number(this.pageInput.value)||1));this.render().catch(e=>this.toast(e.message));};
        const total=document.createElement('span');total.textContent='/ '+pdf.numPages;total.style.cssText='font-size:12px;white-space:nowrap;flex:none';
        const zoom=document.createElement('select');zoom.setAttribute('aria-label','PDF 缩放');for(const [v,t] of [[1,'适合宽度'],[1.25,'125%'],[1.5,'150%'],[2,'200%']]) {const o=new Option(t,v);zoom.add(o);}zoom.onchange=()=>{this.zoom=Number(zoom.value);this.render().catch(e=>this.toast(e.message));};
        controls.append(prev,this.pageInput,total,next,zoom,this.button('复制本页文字',async()=>{try{const page=await this.pdf.getPage(this.page);const content=await page.getTextContent();await this.copyText(content.items.map(x=>x.str+(x.hasEOL?'\n':' ')).join(''));this.toast('已复制本页文字。');}catch(e){this.toast(e.message);}}));
        await this.render();
      } else if (/\.(png|jpe?g|gif|webp)$/i.test(path)) {
        const data=await this.bytes(path);if(gen!==this.generation)return;
        const img=document.createElement('img');img.alt=path;img.src=this.url(data,path);target.replaceChildren(img);
      } else if (/\.(md|markdown)$/i.test(path)) {
        const {renderMarkdown}=await import('./vendor/preview.js');if(gen!==this.generation)return;
        renderMarkdown(target,text||'');
        target.onclick=async event=>{const a=event.target.closest('a');if(!a)return;event.preventDefault();const link=a.dataset.file;
          if(link?.startsWith('#')) {const label=decodeURIComponent(link.slice(1)).replaceAll('-',' ').toLowerCase();const h=[...target.querySelectorAll('h1,h2,h3,h4,h5,h6')].find(n=>n.textContent.toLowerCase()===label);h?.scrollIntoView();return;}
          const local=this.resolveLink(path,link);if(local) this.openFile(local);else if(/^https?:\/\//i.test(link||'')) {await this.copyText(link);this.toast('外部链接已复制，请粘贴到浏览器打开。');}else this.toast('此链接不能在预览中打开。');};
        for(const img of target.querySelectorAll('img')) {
          const local=this.resolveLink(path,img.dataset.file);
          if(!local || !/\.(png|jpe?g|gif|webp)$/i.test(local)) {img.replaceWith(document.createTextNode(`[图片：${img.alt || img.dataset.file}，仅加载项目内图片]`));continue;}
          try {const data=await this.bytes(local);if(gen!==this.generation)return;img.src=this.url(data,local);}catch{img.replaceWith(document.createTextNode(`[图片不可用：${local}]`));}
        }
      } else {const pre=document.createElement('pre');pre.textContent=text || '此文件没有文本预览。';target.replaceChildren(pre);}
    } catch(e) {if(gen!==this.generation)return;target.textContent='无法预览：'+e.message;}
  }
  button(label, action) {const b=document.createElement('button');b.textContent=label;b.onclick=action;return b;}
  url(data,name) {const ext=name.split('.').pop().toLowerCase();const url=URL.createObjectURL(new Blob([data],{type:({png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',webp:'image/webp'})[ext]}));this.urls.push(url);return url;}
  turn(delta) {if(!this.pdf)return;this.page=Math.max(1,Math.min(this.pdf.numPages,this.page+delta));this.render().catch(e=>this.toast(e.message));}
  async render() {
    const pdf=this.pdf,gen=this.generation,pageNumber=this.page;
    if(!pdf)return;this.renderTask?.cancel();this.renderTask=null;
    const page=await pdf.getPage(pageNumber);if(gen!==this.generation||pageNumber!==this.page)return;
    this.pageInput.value=String(pageNumber);
    const normal=page.getViewport({scale:1});const width=Math.max(200,this.target.clientWidth-20);const scale=width/normal.width*this.zoom;
    const viewport=page.getViewport({scale});const ratio=Math.min(2,window.devicePixelRatio||1);const canvas=document.createElement('canvas');canvas.width=Math.ceil(viewport.width*ratio);canvas.height=Math.ceil(viewport.height*ratio);canvas.style.width=viewport.width+'px';canvas.style.height=viewport.height+'px';
    this.target.replaceChildren(canvas);this.target.scrollTop=0;
    const task=page.render({canvasContext:canvas.getContext('2d'),viewport,transform:ratio===1?null:[ratio,0,0,ratio,0,0]});this.renderTask=task;
    try{await task.promise;}catch(e){if(e.name!=='RenderingCancelledException')throw e;}
  }
}
