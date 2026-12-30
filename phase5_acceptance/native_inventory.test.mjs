import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { probeNativeInventory } from './native_inventory.mjs';

const require = createRequire(import.meta.url);
let playwright;
for (const name of [process.env.PLAYWRIGHT_MODULE, 'playwright-core', 'playwright'].filter(Boolean)) {
  try { playwright = require(name); break; }
  catch (error) { if (error.code !== 'MODULE_NOT_FOUND') throw error; }
}
const executablePath = [process.env.CHROME_BIN, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome', playwright?.chromium.executablePath()].find(p => p && existsSync(p));

test('batches isolated native constraints without modifying the live document', {
  skip: !playwright || !executablePath ? 'Playwright or Chromium unavailable' : false
}, async () => {
  const browser = await playwright.chromium.launch({ executablePath, headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent('<input id="live" value="original" required>');
    const fields = [
      {id:'amount',tag:'input',type:'number',visible:true,required:true,min:'2',max:'4',step:'1'},
      {id:'day',tag:'input',type:'date',visible:true,required:true},
      {id:'text',tag:'textarea',type:'textarea',visible:true,minLength:2,maxLength:8},
      {id:'hidden',tag:'input',type:'text',visible:false},
      {id:'pass',tag:'input',type:'password',visible:true}
    ];
    const result = await probeNativeInventory(page, fields);
    const find = (index, name) => result.results[index].observations.find(o => o.case === name);
    assert.equal(result.results.length, 3);
    assert.equal(result.skipped.length, 2);
    assert.equal(find(0, 'empty').validity.valueMissing, true);
    assert.equal(find(0, 'below-min').validity.rangeUnderflow, true);
    assert.equal(find(0, 'above-max').validity.rangeOverflow, true);
    assert.equal(find(0, 'huge').attemptedTruncated, true);
    assert.equal(find(1, 'invalid-date').value, '');
    assert.equal(find(2, 'html').value, '<b>probe</b>');
    assert.equal(await page.locator('#live').inputValue(), 'original');
    assert.equal(await page.locator('input,textarea').count(), 1);
    assert.match(result.scope, /no application or server/);
  } finally { await browser.close(); }
});
