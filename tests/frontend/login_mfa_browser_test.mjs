// The sign-in form asks for an authenticator code when the server wants one.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve, extname, sep } from 'node:path';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
let playwright;
for (const path of ['playwright-core', process.env.PLAYWRIGHT_MODULE].filter(Boolean)) {
  try { playwright = require(path); break; } catch (error) { if (error.code !== 'MODULE_NOT_FOUND') throw error; }
}
assert(playwright, 'Install playwright-core or set PLAYWRIGHT_MODULE');
const executablePath = [process.env.CHROME_BIN, process.env.CHROMIUM_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && existsSync(p));
const root = resolve('.');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const web = createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const file = resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
    if (!file.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    let content = await readFile(file);
    if (pathname === '/') content = content.toString().replace("connect-src 'self'", "connect-src 'self' http://api.test");
    res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream' }).end(content);
  } catch { res.writeHead(404).end(); }
});
await new Promise(done => web.listen(0, '127.0.0.1', done));
const origin = 'http://127.0.0.1:' + web.address().port;
const browser = await playwright.chromium.launch({ executablePath, headless: true });
try {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  await context.addInitScript(() => localStorage.setItem('tfsp_api_url', 'http://api.test'));
  const sent = [];
  let code = 'MFA_REQUIRED';
  await context.route('**/*', route => {
    const request = route.request();
    if (request.url().startsWith(origin)) return route.continue();
    if (!request.url().startsWith('http://api.test/')) return route.abort();
    const headers = { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Headers': 'content-type,x-csrf-token' };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (request.url().endsWith('/auth/login')) sent.push(request.postDataJSON());
    return route.fulfill({ status: 401, headers, json: { detail: { code, message: 'A valid authenticator code is required' } } });
  });
  const page = await context.newPage();
  await page.goto(origin);
  const otp = page.getByRole('textbox', { name: 'Authenticator code' });
  const signIn = page.getByRole('button', { name: 'Sign In', exact: true });
  assert.equal(await otp.isVisible(), false);
  await page.getByRole('textbox', { name: 'Email Address' }).fill('user@example.com');
  await page.getByRole('textbox', { name: 'Password' }).fill('Password-123!');
  await signIn.click();
  await otp.waitFor({ state: 'visible' });
  await page.getByText('Enter the 6-digit code from your authenticator app.').waitFor();
  await otp.fill('123456');
  await signIn.click();
  await page.getByText('A valid authenticator code is required').waitFor();
  assert.deepEqual(sent.map(body => body.otp), [undefined, '123456']);
  assert.equal(await otp.inputValue(), '');
  code = 'INVALID_LOGIN';
  await otp.fill('654321');
  await signIn.click();
  await otp.waitFor({ state: 'hidden' });
  console.log('Two-step code on the sign-in form: PASS');
} finally {
  await browser.close();
  await new Promise(done => web.close(done));
}
