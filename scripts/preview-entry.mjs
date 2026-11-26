import { Marked } from 'marked';
import DOMPurify from 'dompurify';
import renderMathInElement from 'katex/contrib/auto-render';
const escape = value => String(value || '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const markdown = new Marked({gfm:true,breaks:false,renderer:{
  // Raw HTML is intentionally disabled. Even parsing an untrusted onerror
  // attribute can trigger handler compilation while a sanitizer inspects it.
  html() { return ''; },
  image({href,title,text}) { return `<img data-local-src="${escape(href)}" alt="${escape(text)}" title="${escape(title)}">`; },
  link({href,title,tokens}) { return `<a data-local-href="${escape(href)}" title="${escape(title)}">${this.parser.parseInline(tokens)}</a>`; }
}});
export function renderMarkdown(target, text) {
  // Untrusted Markdown never creates controls, scripts, frames or external loads.
  const fragment = DOMPurify.sanitize(markdown.parse(text), {
    RETURN_DOM_FRAGMENT:true, ALLOWED_TAGS:['p','br','hr','h1','h2','h3','h4','h5','h6','blockquote','pre','code','ul','ol','li','strong','em','del','s','table','thead','tbody','tr','th','td','a','img','details','summary','sup','sub','kbd'],
    ALLOWED_ATTR:['data-local-href','data-local-src','alt','title','start','colspan','rowspan'], ALLOW_DATA_ATTR:false
  });
  for (const img of fragment.querySelectorAll('img')) { img.dataset.file = img.getAttribute('data-local-src') || ''; img.removeAttribute('data-local-src'); }
  for (const a of fragment.querySelectorAll('a')) { a.dataset.file = a.getAttribute('data-local-href') || ''; a.removeAttribute('data-local-href'); a.setAttribute('role','link'); a.tabIndex=0; }
  target.replaceChildren(fragment);
  renderMathInElement(target, { delimiters:[{left:'$$',right:'$$',display:true},{left:'\\[',right:'\\]',display:true},{left:'$',right:'$',display:false},{left:'\\(',right:'\\)',display:false}], throwOnError:false, strict:'ignore', trust:false, maxExpand:1000, maxSize:20 });
}
