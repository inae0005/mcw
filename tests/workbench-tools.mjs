import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Workspace } from '../agent/workspace.mjs';
import { Tasks } from '../agent/tasks.mjs';
const root=await fs.mkdtemp(path.resolve('artifacts/workbench-tools-'));
const workspace=new Workspace(),project=await workspace.open('test',root),p=workspace.project('test',project.id),tasks=new Tasks(workspace);
async function run(m){const job=await tasks.start('test',p,m);await tasks.get('test',job.id).finished;return tasks.public(tasks.get('test',job.id));}
try {
  await fs.writeFile(path.join(root,'hello.py'),'import sys\nprint("中文运行成功")\nprint(repr(sys.argv[1:]))\n');
  const py=await run({kind:'python',path:'hello.py',args:['with space','& echo NOT_A_SHELL','中文']});assert.equal(py.status,'success',py.output);assert.match(py.output,/中文运行成功/);assert.match(py.output,/& echo NOT_A_SHELL/);
  const syntax=await run({kind:'python-check',path:'hello.py'});assert.equal(syntax.status,'success',syntax.output);
  await fs.writeFile(path.join(root,'error.py'),'def invalid(:\n  pass\n');const bad=await run({kind:'python-check',path:'error.py'});assert.equal(bad.status,'failed');assert.match(bad.output,/SyntaxError/);
  await fs.writeFile(path.join(root,'stdin.py'),'print("READY", flush=True)\nx=input()\nprint("ECHO:"+x, flush=True)\n');const input=await tasks.start('test',p,{kind:'python',path:'stdin.py'});tasks.input('test',input.id,'手机中文');await tasks.get('test',input.id).finished;assert.match(tasks.public(tasks.get('test',input.id)).output,/ECHO:手机中文/);
  await fs.writeFile(path.join(root,'long.py'),'import time\nprint("START",flush=True)\ntime.sleep(60)\n');const long=await tasks.start('test',p,{kind:'python',path:'long.py'});await tasks.stop('test',long.id);await tasks.get('test',long.id).finished;assert.equal(tasks.get('test',long.id).status,'stopped');
  await fs.writeFile(path.join(root,'paper.tex'),'\\documentclass{article}\n\\usepackage{amsmath}\n\\begin{document}\nConnection mobile workbench: $E=mc^2$.\\label{sec:test}\n\\newpage\nReference: \\ref{sec:test}.\n\\end{document}\n');
  const tex=await run({kind:'latex',path:'paper.tex',engine:'xelatex'});assert.equal(tex.status,'success',tex.output);const pdf=await fs.readFile(path.join(root,tex.pdfPath));assert.equal(pdf.subarray(0,4).toString(),'%PDF');await fs.copyFile(path.join(root,tex.pdfPath),'artifacts/workbench-test.pdf');
  await fs.writeFile(path.join(root,'broken.tex'),'\\documentclass{article}\n\\begin{document}\n\\undefinedCommand\n\\end{document}');const broken=await run({kind:'latex',path:'broken.tex',engine:'xelatex'});assert.equal(broken.status,'failed');assert.equal(broken.pdfPath,undefined);
  await fs.writeFile('artifacts/workbench-tools-results.json',JSON.stringify({python:py.status,syntax:syntax.status,syntaxError:bad.status,stdin:'passed',stop:'passed',xelatex:tex.status,pdfBytes:pdf.length,latexError:broken.status,checkedAt:new Date().toISOString()},null,2));
  console.log('Real Python, syntax errors, stdin, task cancellation, XeLaTeX multipass PDF and LaTeX error tests passed.');
} finally {await tasks.close();await fs.rm(root,{recursive:true,force:true});}
