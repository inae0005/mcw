// Small, bundled vector icons: predictable on Android without symbol fonts or emoji.
const shapes = {
  folder:'<path fill="var(--folder-back,#b98318)" stroke="none" d="M2 6a2 2 0 0 1 2-2h5l2 2h9a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z"/><path fill="var(--folder,#ecc257)" stroke="none" d="M2 9a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z"/>',
  file:'<path d="M13 3H5v18h14V9z"/><path d="M13 3v6h6M8 13h8M8 17h5"/>',
  code:'<path d="m8 8-4 4 4 4m8-8 4 4-4 4m-3-11-2 14"/>',
  terminal:'<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m6 9 3 3-3 3m6 0h5"/>',
  newFile:'<path d="M12 3H5v18h14v-8M12 3v6h6M18 2v6m-3-3h6"/>',
  newFolder:'<path d="M10 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-7M2 8h10m6-6v6m-3-3h6"/>',
  search:'<circle cx="10" cy="10" r="6"/><path d="m15 15 6 6"/>',
  save:'<path d="M4 3h13l3 3v15H4zM8 3v6h8V3M8 21v-8h8v8"/>',
  play:'<path d="m7 4 13 8-13 8z"/>',
  eye:'<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  up:'<path d="m5 12 7-7 7 7M12 5v15"/>',
  refresh:'<path d="M20 7a9 9 0 1 0 1 9M20 2v6h-6"/>',
  more:'<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  close:'<path d="m6 6 12 12M18 6 6 18"/>',
  chevron:'<path d="m9 5 7 7-7 7"/>',
  expand:'<path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/>',
  collapse:'<path d="m6 9 6 6 6-6"/>',
  output:'<path d="M4 5h16M4 10h11M4 15h16M4 20h11"/>',
  computer:'<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8m-4-4v4"/>',
};
export function icon(name,className='') {
  const span=document.createElement('span');span.className=`ui-icon ${className}`;span.setAttribute('aria-hidden','true');
  span.innerHTML=`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">${shapes[name]||shapes.file}</svg>`;
  return span;
}
export function buttonIcon(button,name,label) {button.replaceChildren(icon(name),document.createTextNode(label||''));if(label)button.setAttribute('aria-label',label);}
export function fileIcon(entry) {const extension=entry.name.split('.').pop().toLowerCase();return icon(entry.kind==='folder'?'folder':/^(py|tex|bib|js|ts|json|css|html|yaml|yml)$/.test(extension)?'code':'file',entry.kind==='folder'?'folder-icon':`file-icon type-${extension.replace(/[^a-z0-9]/g,'').slice(0,12)}`);}
