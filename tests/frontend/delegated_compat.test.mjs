import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
let playwright;
for (const name of ['playwright-core', 'playwright', process.env.PLAYWRIGHT_MODULE,
  'D:/Trafo_Insights/node_modules/playwright-core'].filter(Boolean)) {
  try { playwright = require(name); break; } catch (e) { if (e.code !== 'MODULE_NOT_FOUND') throw e; }
}
if (!playwright) throw new Error('Install playwright-core or set PLAYWRIGHT_MODULE.');
const executablePath = [process.env.CHROMIUM_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', playwright.chromium.executablePath()]
  .find(path => path && existsSync(path));
if (!executablePath) throw new Error('Set CHROMIUM_PATH.');
const browser = await playwright.chromium.launch({ executablePath, headless: true });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setContent('<div id="target"></div><div id="controls"></div><div id="row"></div>');
  for (const file of ['js/csp-event-delegation.js', 'js/xss-sanitizer.js']) {
    await page.addScriptTag({ path: fileURLToPath(new URL(file, new URL('../../', import.meta.url))) });
  }
  await page.evaluate(() => {
    const id = 'row';
    document.querySelector('#controls').insertAdjacentHTML('beforeend',
      `<input id="check" type="checkbox" data-csp-onchange="${sealDelegatedAction`document.getElementById('target').style.display=this.checked?'block':'none'`}">
      <button id="remove" data-csp-onclick="${sealDelegatedAction`document.getElementById('${id}').remove()`}">Remove</button>`);
  });
  await page.locator('#check').check();
  assert.equal(await page.locator('#target').evaluate(el => el.style.display), 'block');
  await page.locator('#check').uncheck();
  assert.equal(await page.locator('#target').evaluate(el => el.style.display), 'none');
  await page.locator('#remove').click();
  assert.equal(await page.locator('#row').count(), 0);
  await page.evaluate(() => {
    document.querySelector('#target').insertAdjacentHTML('beforeend',
      '<img src=x onerror=alert(1)><button data-csp-onclick="App.showLogin()">Bad</button><script>alert(1)</script>');
  });
  assert.equal(await page.locator('#target [onerror], #target [data-csp-onclick], #target script').count(), 0);
  assert.equal(await page.locator('#target img').count(), 1);
  assert.deepEqual(errors, []);
  console.log('Delegated compatibility and adjacent HTML sanitization: PASS');
} finally {
  await browser.close();
}
