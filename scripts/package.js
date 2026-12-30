// Builds the zip to upload to the Chrome Web Store: npm run package
//
// - Copies only what the extension needs (manifest.json, app/, src/, icons/)
// - Removes the "key" line from the manifest: it keeps your local copy's ID
//   the same as the store's, but the store rejects uploads that contain it
// - Refuses to build if the client ID is still a placeholder
// - Writes dist/emaildump-<version>.zip
//
// Uses the zip command on Mac and Linux, and PowerShell on Windows.
// No npm packages needed.

import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const stage = join(dist, 'emaildump');

// Everything the extension loads. Tests, docs and scripts stay out.
const INCLUDE = ['app', 'src', 'icons'];

function fail(message) {
  console.error(`\n✗ ${message}\n`);
  process.exit(1);
}

const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));

const clientId = manifest.oauth2?.client_id ?? '';
if (!clientId || clientId.startsWith('YOUR_CLIENT_ID')) {
  fail('manifest.json still has a placeholder client ID. Add your real one first.');
}
// Easy mix-up: the extension ID (32 letters a-p) pasted where the OAuth
// client ID goes. A client ID always ends in .apps.googleusercontent.com.
if (!clientId.endsWith('.apps.googleusercontent.com')) {
  fail(
    /^[a-p]{32}$/.test(clientId)
      ? `"client_id" in manifest.json is an extension ID (${clientId}), not an OAuth client ID. ` +
          'Copy the client ID from Google Cloud → Credentials; it ends in .apps.googleusercontent.com.'
      : `"client_id" in manifest.json doesn't look like an OAuth client ID (it should end in .apps.googleusercontent.com).`
  );
}

// A "key" anywhere but the top level is ignored by Chrome (so the local ID
// won't match the store's) and would be uploaded to the store as-is.
for (const [section, value] of Object.entries(manifest)) {
  if (value && typeof value === 'object' && !Array.isArray(value) && 'key' in value) {
    fail(`manifest.json has "key" inside "${section}". Move it to the top level, next to "version".`);
  }
}

const hadKey = 'key' in manifest;
delete manifest.key;

// Fresh staging folder
rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });

writeFileSync(join(stage, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
for (const item of INCLUDE) {
  const from = join(root, item);
  if (existsSync(from)) cpSync(from, join(stage, item), { recursive: true });
}

// Double-check before zipping: the copy must not contain the key.
const staged = JSON.parse(readFileSync(join(stage, 'manifest.json'), 'utf8'));
if ('key' in staged) fail('The key is still in the copied manifest. Nothing was zipped.');

const zipPath = join(dist, `emaildump-${manifest.version}.zip`);
rmSync(zipPath, { force: true });

if (process.platform === 'win32') {
  execFileSync(
    'powershell',
    ['-NoProfile', '-Command', `Compress-Archive -Path '${stage}\\*' -DestinationPath '${zipPath}'`],
    { stdio: 'inherit' }
  );
} else {
  // -r: folders, -X: no Mac extra file attributes, -q: quiet
  execFileSync('zip', ['-r', '-X', '-q', zipPath, '.', '-x', '.DS_Store', '*/.DS_Store'], { cwd: stage, stdio: 'inherit' });
}

console.log(`\n✓ Built ${zipPath.replace(root + '/', '')}`);
console.log(`  Version ${manifest.version}, client ID ${clientId.slice(0, 12)}…`);
console.log(hadKey ? '  The "key" line was removed for the store.' : '  (manifest.json had no "key" line.)');
console.log('\nUpload it in the Chrome Web Store developer dashboard.');
console.log('Remember: each new upload needs a higher "version" in manifest.json.\n');
