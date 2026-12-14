// Assemble the loadable extension in dist/extension (extension/ + core/), then zip it
// along with a standalone core bundle for the Millennium plugin.
//
//   npm run build            build + zips
//   npm run build -- --no-zip  build only (for loading unpacked while developing)
import { ROOT, CORE_DIR, readJson, copyCore, gitCommit, zipDir, cp, mkdir, rm, writeFile, path } from './lib.mjs';

const noZip = process.argv.includes('--no-zip');
const pkg = await readJson(path.join(ROOT, 'package.json'));
const manifest = await readJson(path.join(ROOT, 'extension', 'manifest.json'));

if (manifest.version !== pkg.version) {
  console.error(`Version mismatch: package.json is ${pkg.version}, extension/manifest.json is ${manifest.version}.`);
  console.error('Update both (npm run version:set -- X.Y.Z) and build again.');
  process.exit(1);
}

const dist = path.join(ROOT, 'dist');
const extOut = path.join(dist, 'extension');
const coreOut = path.join(dist, 'core');

await rm(dist, { recursive: true, force: true });
await mkdir(extOut, { recursive: true });
await cp(path.join(ROOT, 'extension'), extOut, { recursive: true });
await copyCore(path.join(extOut, 'core'));

await copyCore(coreOut);
await writeFile(path.join(coreOut, 'CORE_SOURCE.json'), JSON.stringify({
  repo: 'family-library-tools-for-steam',
  version: pkg.version,
  commit: gitCommit(),
}, null, 2) + '\n');

console.log(`Built dist/extension (v${pkg.version}).`);
if (!noZip) {
  const extZip = path.join(dist, `family-library-tools-for-steam-v${pkg.version}.zip`);
  const coreZip = path.join(dist, `family-library-tools-core-v${pkg.version}.zip`);
  await zipDir(extOut, extZip);
  await zipDir(coreOut, coreZip);
  console.log(`Zipped ${path.relative(ROOT, extZip)} (upload this to the stores)`);
  console.log(`Zipped ${path.relative(ROOT, coreZip)} (shared core for the Millennium plugin)`);
}
void CORE_DIR;
