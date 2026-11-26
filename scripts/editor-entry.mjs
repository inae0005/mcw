import { basicSetup } from 'codemirror';
import { EditorState, Compartment } from '@codemirror/state';
import { EditorView, keymap, highlightSpecialChars } from '@codemirror/view';
import { undo, redo, indentMore, indentLess, indentWithTab, toggleComment } from '@codemirror/commands';
import { openSearchPanel, gotoLine } from '@codemirror/search';
import { StreamLanguage, foldAll, unfoldAll, indentUnit, syntaxHighlighting, HighlightStyle } from '@codemirror/language';
import { tags } from '@lezer/highlight';
import { autocompletion, snippetCompletion } from '@codemirror/autocomplete';
import { oneDark } from '@codemirror/theme-one-dark';
import { python } from '@codemirror/lang-python';
import { markdown } from '@codemirror/lang-markdown';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { html } from '@codemirror/lang-html';
import { css } from '@codemirror/lang-css';
import { stex } from '@codemirror/legacy-modes/mode/stex';
import { yaml } from '@codemirror/legacy-modes/mode/yaml';
export { EditorState, EditorView, Compartment, undo, redo, indentMore, indentLess, openSearchPanel, gotoLine, toggleComment, foldAll, unfoldAll };
export function language(name) {
  const ext = name.split('.').pop().toLowerCase();
  return ({ py:python, md:markdown, markdown, js:javascript, jsx:() => javascript({jsx:true}), ts:() => javascript({typescript:true}), tsx:() => javascript({typescript:true,jsx:true}), json, html, htm:html, css, tex:() => StreamLanguage.define(stex), bib:() => StreamLanguage.define(stex), yaml:() => StreamLanguage.define(yaml), yml:() => StreamLanguage.define(yaml) }[ext] || (() => []))();
}
export function extensions({ name, onChange, onSave, dark, wrap, theme, wrapping }) {
  const texCompletion = context => {
    const word=context.matchBefore(/\\[a-zA-Z]*/);if(!word)return null;
    return {from:word.from,options:[
      snippetCompletion('\\begin{${environment}}\n  ${}\n\\end{${environment}}',{label:'\\begin',type:'keyword'}),
      snippetCompletion('\\frac{${numerator}}{${denominator}}',{label:'\\frac',type:'keyword'}),
      snippetCompletion('\\section{${title}}',{label:'\\section',type:'keyword'}),
      snippetCompletion('\\input{${file}}',{label:'\\input',type:'keyword'}),
      snippetCompletion('\\cite{${key}}',{label:'\\cite',type:'keyword'}),
      snippetCompletion('\\label{${key}}',{label:'\\label',type:'keyword'}),
      snippetCompletion('\\ref{${key}}',{label:'\\ref',type:'keyword'})]};
  };
  return [basicSetup, highlightSpecialChars({render(code,description){const span=document.createElement('span');span.className='cm-specialChar';span.textContent=code===27?'ESC':'U+'+code.toString(16).toUpperCase().padStart(4,'0');span.title='原文件中的控制字符：'+(description||span.textContent);span.setAttribute('aria-label',span.title);return span;}}), language(name), EditorState.tabSize.of(4), indentUnit.of(/\.py$/i.test(name)?'    ':'  '), /\.tex$/i.test(name)?autocompletion({override:[texCompletion]}):[], keymap.of([{key:'Mod-s',run:() => { onSave(); return true; }}, indentWithTab]),
    theme.of(themeExtension(dark)), wrapping.of(wrap ? EditorView.lineWrapping : []),
    EditorView.contentAttributes.of({spellcheck:'false',autocapitalize:'off',autocorrect:'off','aria-label':'源代码编辑器'}),
    EditorView.updateListener.of(update => onChange(update))];
}
const lightHighlight=HighlightStyle.define([
  {tag:tags.keyword,color:'#7b3fb0'},{tag:[tags.name,tags.variableName],color:'#26374a'},
  {tag:[tags.function(tags.variableName),tags.function(tags.propertyName)],color:'#225fa5'},
  {tag:[tags.string,tags.special(tags.string)],color:'#276b3c'},{tag:[tags.number,tags.bool,tags.null],color:'#9b5018'},
  {tag:tags.comment,color:'#677383',fontStyle:'italic'},{tag:[tags.typeName,tags.className],color:'#8a6013'},
  {tag:[tags.heading,tags.link],color:'#245ea8'},{tag:tags.invalid,color:'#bd2540'}
]);
export function themeExtension(dark) {return [dark?oneDark:syntaxHighlighting(lightHighlight),EditorView.theme({
  '&':{color:dark?'#c7cdd7':'#26374a',backgroundColor:dark?'#282c34':'#ffffff'},
  '.cm-selectionMatch':{backgroundColor:dark?'#41543d':'#dcebd8'},
  '.cm-specialChar':{color:dark?'#f08a91':'#b52b46',fontSize:'9px',border:'1px solid currentColor',borderRadius:'2px',padding:'0 2px'},
  '.cm-tooltip-autocomplete ul':{fontFamily:'monospace',fontSize:'12px'},
},{dark})];}
