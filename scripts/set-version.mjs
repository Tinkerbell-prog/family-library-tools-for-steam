// Set the same version in package.json and extension/manifest.json.
//   npm run version:set -- 1.2.0
import { ROOT, readJson, writeFile, path } from './lib.mjs';

const v = process.argv[2];
if (!/^\d+\.\d+\.\d+$/.test(v || '')) {
  console.error('Usage: npm run version:set -- X.Y.Z');
  process.exit(1);
}
for (const file of ['package.json', 'extension/manifest.json']) {
  const p = path.join(ROOT, file);
  const json = await readJson(p);
  json.version = v;
  await writeFile(p, JSON.stringify(json, null, 2) + '\n');
}
console.log(`Version set to ${v}. Add a CHANGELOG entry, commit, then tag v${v}.`);
