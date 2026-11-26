import { build } from 'esbuild-wasm';
import { cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const vendor = path.resolve('web/vendor');
await mkdir(vendor,{recursive:true});
const previousNodeOptions = process.env.NODE_OPTIONS;
if (process.platform === 'win32') {
  const preload = fileURLToPath(new URL('./esbuild-crypto-init.cjs',import.meta.url)).replaceAll('\\','/');
  process.env.NODE_OPTIONS = `${previousNodeOptions || ''} --require "${preload}"`.trim();
}
try {
  await build({entryPoints:['scripts/editor-entry.mjs'],outfile:path.join(vendor,'editor.js'),bundle:true,minify:true,format:'esm',target:'es2022',legalComments:'eof'});
  await build({entryPoints:['scripts/preview-entry.mjs'],outfile:path.join(vendor,'preview.js'),bundle:true,minify:true,format:'esm',target:'es2022',legalComments:'eof'});
} finally {
  if (previousNodeOptions === undefined) delete process.env.NODE_OPTIONS;
  else process.env.NODE_OPTIONS = previousNodeOptions;
}
const pdf = path.resolve('node_modules/pdfjs-dist');
await cp(path.join(pdf,'legacy/build/pdf.mjs'),path.join(vendor,'pdf.mjs'));
await cp(path.join(pdf,'legacy/build/pdf.worker.mjs'),path.join(vendor,'pdf.worker.mjs'));
for (const dir of ['cmaps','standard_fonts','wasm']) await cp(path.join(pdf,dir),path.join(vendor,'pdf',dir),{recursive:true});
await cp('node_modules/katex/dist/katex.min.css',path.join(vendor,'katex.min.css'));
await cp('node_modules/katex/dist/fonts',path.join(vendor,'fonts'),{recursive:true});
const packages = ['codemirror','@codemirror/state','@codemirror/view','@codemirror/language','@codemirror/commands','@codemirror/search','@codemirror/autocomplete','@codemirror/lint','@codemirror/lang-python','@codemirror/lang-markdown','@codemirror/lang-javascript','@codemirror/lang-json','@codemirror/lang-html','@codemirror/lang-css','@codemirror/legacy-modes','@codemirror/theme-one-dark','@lezer/common','@lezer/highlight','@lezer/lr','@lezer/python','@lezer/markdown','@lezer/javascript','@lezer/json','@lezer/html','@lezer/css','marked','dompurify','katex','pdfjs-dist','crelt','style-mod','w3c-keyname'];
packages.push('@codemirror/streamparser','@marijn/find-cluster-break');
const appVersion = JSON.parse(await readFile('package.json','utf8')).version;
let licenses = `Connection ${appVersion} · bundled editor and preview dependencies\n\n`; const versions = {};
for (const name of packages) {
  const dir = path.resolve('node_modules',name); const pkg = JSON.parse(await readFile(path.join(dir,'package.json'),'utf8')); versions[name]=pkg.version;
  const files = await readdir(dir); const license = files.find(f => /^licen[cs]e(?:\.|$)/i.test(f));
  licenses += `\n===== ${name} ${pkg.version} (${pkg.license || 'see license'}) =====\n${license ? await readFile(path.join(dir,license),'utf8') : 'See package license metadata.'}\n`;
}
await writeFile(path.join(vendor,'IDE-LICENSES.txt'),licenses);
await writeFile(path.join(vendor,'versions.json'),JSON.stringify(versions,null,2)+'\n');
console.log('Built offline editor, Markdown/math renderer and PDF.js assets.');
