import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { probeForm } from './form_probe.mjs';

const require = createRequire(import.meta.url);
let playwright;
for (const name of [process.env.PLAYWRIGHT_MODULE, 'playwright-core', 'playwright'].filter(Boolean)) {
  try { playwright = require(name); break; } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error;
  }
}
const executablePath = [process.env.CHROME_BIN, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome', playwright?.chromium.executablePath()].find(p => p && existsSync(p));

test('probes dependent options and native validity without submitting, restoring values', {
  skip: !playwright || !executablePath ? 'Playwright or Chromium unavailable' : false
}, async () => {
  const browser = await playwright.chromium.launch({ executablePath, headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(`<form id="modal-body">
      <select id="parent"><option value="a">A</option><option value="b">B</option><option disabled>C</option></select>
      <select id="child"><option value="a1">A1</option></select>
      <input id="amount" type="number" required min="2" max="4" step="1" value="3">
      <button>Save</button>
    </form>`);
    await page.evaluate(() => {
      window.submits = 0;
      document.querySelector('form').addEventListener('submit', () => window.submits++);
      document.querySelector('#parent').addEventListener('change', e => {
        document.querySelector('#child').innerHTML = e.target.value === 'a'
          ? '<option value="a1">A1</option>' : '<option value="b1">B1</option><option value="b2">B2</option>';
      });
    });
    const result = await probeForm(page);
    assert.deepEqual(result.errors, []);
    const attempts = result.observations;
    assert(attempts.some(o => o.field.id === 'child' && o.attempted.value === 'b2' && o.observed?.value === 'b2'));
    assert(!attempts.some(o => o.field.id === 'parent' && o.attempted.index === 2));
    assert(attempts.some(o => o.field.id === 'amount' && o.observed?.validity.valueMissing));
    assert(attempts.some(o => o.field.id === 'amount' && o.observed?.validity.rangeOverflow));
    assert.deepEqual(await page.evaluate(() => [document.querySelector('#parent').value,
      document.querySelector('#child').value, document.querySelector('#amount').value, window.submits]),
      ['a', 'a1', '3', 0]);
  } finally { await browser.close(); }
});
