const { chromium } = require(process.env.PLAYWRIGHT_MODULE);
const readline = require('node:readline');
const rl = readline.createInterface({input: process.stdin, output: process.stdout, terminal: false});
rl.once('line', async password => {
  rl.close();
  const browser = await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    const errors = []; const apiReads = [];
    page.on('response', response => { const u = new URL(response.url()); if (u.origin === 'https://transformer-fsp-api.onrender.com' && response.request().method() === 'GET') apiReads.push({path:u.pathname, status:response.status()}); });
    page.on('pageerror', e => errors.push(e.message));
    await page.goto('https://trafo-frp.pages.dev/', {waitUntil:'domcontentloaded'});
    await page.locator('#login-email').fill(process.env.TFSP_LOGIN_EMAIL);
    await page.locator('#login-password').fill(password);
    await page.locator('#login-form button[type=submit]').click();
    await page.waitForFunction(() => location.hash.includes('dashboard') || !document.querySelector('#login-error')?.classList.contains('hidden'), null, {timeout:30000});
    await page.waitForTimeout(3000);
    const result = await page.evaluate(() => ({
      hash:location.hash,
      loginError:document.querySelector('#login-error')?.classList.contains('hidden') ? null : document.querySelector('#login-error')?.textContent,
      authenticated:typeof Auth !== 'undefined' && !!Auth.currentUser(),
      projectCount:typeof DB !== 'undefined' ? DB.all('projects').length : null
    }));
    console.log(JSON.stringify({...result, pageErrors:errors.length, apiReads}));
  } finally { await browser.close(); }
});

