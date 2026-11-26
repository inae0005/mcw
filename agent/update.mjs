import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

export function compareVersions(a, b) {
  const parse = v => String(v || '0').replace(/^v/i, '').split(/[-+]/)[0].split('.').map(n => Number(n) || 0);
  const pa = parse(a), pb = parse(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

export function resolveLocalApk(root) {
  // 1. Prefer versioned release/LATEST.txt -> release/<tag>/release-manifest.json
  try {
    const latestFile = join(root, 'release', 'LATEST.txt');
    if (existsSync(latestFile)) {
      const tag = readFileSync(latestFile, 'utf8').trim();
      if (/^v\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(tag)) {
        const dir = join(root, 'release', tag);
        const manifestFile = join(dir, 'release-manifest.json');
        if (existsSync(manifestFile)) {
          const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
          const apkAsset = (manifest.assets || []).find(a => a.platform === 'android-apk' && typeof a.file === 'string');
          if (apkAsset) {
            const apkPath = join(dir, apkAsset.file);
            if (existsSync(apkPath) && statSync(apkPath).isFile() && /^[0-9a-f]{64}$/i.test(apkAsset.sha256 || '')) {
              const notesPath = join(dir, 'RELEASE-NOTES.md');
              const releaseNotes = existsSync(notesPath) ? readFileSync(notesPath, 'utf8').slice(0, 4000) : '';
              return {
                available: true,
                source: 'release',
                versionName: String(manifest.version),
                versionCode: Number(manifest.androidVersionCode) || 0,
                sha256: apkAsset.sha256.toLowerCase(),
                bytes: statSync(apkPath).size,
                fileName: apkAsset.file,
                releaseNotes,
                downloadPath: '/api/update/apk',
                filePath: apkPath
              };
            }
          }
        }
      }
    }
  } catch {}

  // 2. Fallback to artifacts/android-build.json + artifacts/Connection-debug.apk
  try {
    const metaFile = join(root, 'artifacts', 'android-build.json');
    const apkPath = join(root, 'artifacts', 'Connection-debug.apk');
    if (existsSync(metaFile) && existsSync(apkPath) && statSync(apkPath).isFile()) {
      const meta = JSON.parse(readFileSync(metaFile, 'utf8'));
      if (typeof meta.versionName === 'string' && Number.isInteger(meta.versionCode) && /^[0-9a-f]{64}$/i.test(meta.sha256 || '')) {
        return {
          available: true,
          source: 'artifacts',
          versionName: meta.versionName,
          versionCode: meta.versionCode,
          sha256: meta.sha256.toLowerCase(),
          bytes: statSync(apkPath).size,
          fileName: `Connection-${meta.versionName}.apk`,
          releaseNotes: '',
          downloadPath: '/api/update/apk',
          filePath: apkPath
        };
      }
    }
  } catch {}

  return { available: false };
}

export function publicUpdateInfo(root, agentVersion) {
  const apk = resolveLocalApk(root);
  const { filePath, ...safeApk } = apk;
  return { agentVersion, apk: safeApk };
}
