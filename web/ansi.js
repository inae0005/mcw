// Decode task output without interpreting it as HTML. Terminal control sequences
// never become markup, links, or editable file contents.
const colors=['black','red','green','yellow','blue','magenta','cyan','white','brightBlack','brightRed','brightGreen','brightYellow','brightBlue','brightMagenta','brightCyan','brightWhite'];
export function ansiColor(n) {if(n<16)return `var(--ansi-${colors[n]})`;if(n<232){n-=16;const level=x=>x?55+x*40:0;return `rgb(${level(Math.floor(n/36))},${level(Math.floor(n/6)%6)},${level(n%6)})`;}const c=8+(n-232)*10;return `rgb(${c},${c},${c})`;}
export function parseAnsi(input) {
  let style={},line=[],column=0;const lines=[];
  const push=char=>{line[column++]={text:char,...style};};
  for(let i=0;i<input.length;){
    if(input[i]==='\x1b'||input[i]==='\x9b'){
      const start=i;const csi=input[i]==='\x9b'||input[i+1]==='[';i+=input[i]==='\x9b'?1:2;
      if(csi){const end=input.slice(i).search(/[\x40-\x7e]/);if(end<0)break;const cmd=input[i+end],params=input.slice(i,i+end).split(/[;:]/).map(x=>Number(x)||0);i+=end+1;
        if(cmd==='m'){for(let p=0;p<params.length;p++){const n=params[p];if(n===0)style={};else if(n===1)style.bold=true;else if(n===22)delete style.bold;else if(n===3)style.italic=true;else if(n===23)delete style.italic;else if(n===4)style.underline=true;else if(n===24)delete style.underline;else if(n===39)delete style.color;else if(n===49)delete style.background;else if(n>=30&&n<=37)style.color=ansiColor(n-30);else if(n>=90&&n<=97)style.color=ansiColor(n-90+8);else if(n>=40&&n<=47)style.background=ansiColor(n-40);else if(n>=100&&n<=107)style.background=ansiColor(n-100+8);else if(n===38||n===48){const key=n===38?'color':'background';if(params[p+1]===5&&params[p+2]<=255){style[key]=ansiColor(params[p+2]);p+=2;}else if(params[p+1]===2&&params.slice(p+2,p+5).length===3){style[key]=`rgb(${params.slice(p+2,p+5).map(x=>Math.max(0,Math.min(255,x))).join(',')})`;p+=4;}}}}
        else if(cmd==='K'){if(params[0]===2)line=[];else line.length=column;}
      }else if(input[start+1]===']'||input[start+1]==='P'){while(i<input.length&&input[i]!=='\x07'&&!(input[i]==='\x1b'&&input[i+1]==='\\'))i++;i+=input[i]==='\x07'?1:2;}
      continue;
    }
    const char=String.fromCodePoint(input.codePointAt(i));i+=char.length;
    if(char==='\n'){lines.push(line);line=[];column=0;}else if(char==='\r')column=0;else if(char==='\b')column=Math.max(0,column-1);else if(char==='\t'){do{push(' ');}while(column%4);}else if(char.charCodeAt(0)>=32&&char!=='\x7f')push(char);
  }
  lines.push(line);const runs=[];
  for(let n=0;n<lines.length;n++){for(const cell of lines[n]){if(!cell)continue;const key=JSON.stringify([cell.color,cell.background,cell.bold,cell.italic,cell.underline]);const previous=runs.at(-1);if(previous?.key===key)previous.text+=cell.text;else runs.push({...cell,key});}if(n<lines.length-1)runs.push({text:'\n',key:''});}
  return runs;
}
export function plainOutput(input){return parseAnsi(input).map(r=>r.text).join('');}
export function renderAnsi(host,text){const fragment=document.createDocumentFragment();for(const run of parseAnsi(text)){const span=document.createElement('span');span.textContent=run.text;if(run.color)span.style.color=run.color;if(run.background)span.style.backgroundColor=run.background;if(run.bold)span.style.fontWeight='600';if(run.italic)span.style.fontStyle='italic';if(run.underline)span.style.textDecoration='underline';fragment.append(span);}host.replaceChildren(fragment);}
