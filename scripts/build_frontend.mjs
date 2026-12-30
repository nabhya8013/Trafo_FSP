import { cp, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFileSync, existsSync } from 'node:fs';

const root = new URL('..', import.meta.url);
const output = new URL('../frontend-dist/', import.meta.url);
const files = [
  'index.html',
  '_headers',
  'manifest.webmanifest',
  'styles.css',
  'styles.enterprise.css',
  'styles.csp.css',
  'sw.js',
];

// Validate before replacing the previous build.
execFileSync(process.execPath, [fileURLToPath(new URL('./extract_inline_styles.mjs', import.meta.url)), '--check'], { stdio: 'inherit' });
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
for (const match of html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)="([^"]+)"/gi)) {
  const asset = match[1].split(/[?#]/)[0];
  if (!asset || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(asset)) continue;
  if (!existsSync(new URL(asset, root))) throw new Error(`Missing frontend asset: ${asset}`);
}

await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
for (const file of files) await cp(new URL(`../${file}`, import.meta.url), new URL(file, output));
await cp(new URL('../js', import.meta.url), new URL('js', output), {
  recursive: true,
  filter: source => !/(?:\.test|_test)\.mjs$/.test(source),
});
console.log('Frontend bundle ready in frontend-dist/');
