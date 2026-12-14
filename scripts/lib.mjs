// Small helpers shared by the build and sync scripts. No dependencies.
import { cp, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CORE_DIR = path.join(ROOT, 'core');

export async function readJson(p) { return JSON.parse(await readFile(p, 'utf8')); }

export async function exists(p) { try { await stat(p); return true; } catch { return false; } }

/** Copy the shared core (runtime files only, no tests) into dest. */
export async function copyCore(dest) {
  await mkdir(dest, { recursive: true });
  for (const name of await readdir(CORE_DIR)) {
    if (name === 'test') continue;
    await cp(path.join(CORE_DIR, name), path.join(dest, name), { recursive: true });
  }
}

/** Current git commit of this repo, or null outside a git checkout. */
export function gitCommit() {
  try { return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); }
  catch { return null; }
}

/** Zip the contents of dir (not the dir itself) into outFile. Uses zip, or PowerShell on Windows. */
export async function zipDir(dir, outFile) {
  await rm(outFile, { force: true });
  if (process.platform === 'win32') {
    execFileSync('powershell', ['-NoProfile', '-Command',
      `Compress-Archive -Path '${path.join(dir, '*')}' -DestinationPath '${outFile}' -Force`], { stdio: 'inherit' });
  } else {
    execFileSync('zip', ['-qr', outFile, '.', '-x', '.*'], { cwd: dir, stdio: 'inherit' });
  }
}

export { cp, mkdir, rm, writeFile, path };
