import { readdirSync, existsSync, readFileSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
let count = 0;
for (const dir of ['agent', 'web', 'scripts', 'tests']) {
  for (const name of readdirSync(join(root, dir))) {
    if (!/\.(mjs|cjs|js)$/.test(name)) continue;
    const result = spawnSync(process.execPath, ['--check', join(root, dir, name)], { encoding: 'utf8' });
    if (result.status !== 0) { console.error(result.stderr); process.exit(1); }
    count++;
  }
}
for (const asset of ['icon-192.png','icon-512.png','manifest.webmanifest']) if (!existsSync(join(root,'web',asset))) throw new Error(`Missing ${asset}`);
JSON.parse(readFileSync(join(root, 'web/manifest.webmanifest')));
console.log(`Syntax and asset checks passed (${count} JavaScript files).`);
