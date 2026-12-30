import { mkdtempSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';

const browser = process.env.CHROME_BIN || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
].find(existsSync);
if (!browser) throw new Error('Set CHROME_BIN to a Chromium executable');
const dir = mkdtempSync(join(tmpdir(), 'delegation-test-'));
try {
  const scripts = ['js/xss-sanitizer.js', 'js/csp-event-delegation.js']
    .map(p => '<script src="' + pathToFileURL(resolve(p)).href + '"></script>').join('');
  const html = `<!doctype html><body>${scripts}<div id="fixture"></div><script>
    try {
      const fixture = document.getElementById('fixture');
      function check(ok, label) { if (!ok) throw Error(label); }
      const calls = [];
      window.App = { run(value) { calls.push(value); } };
      fixture.innerHTML = '<button data-csp-onclick="App.run(1)" onclick="alert(1)" style="color:red" data-csp-style="width:20px">x</button><svg viewBox="0 0 10 10"><path d="M0 0"/></svg><img src="javascript:alert(1)">';
      fixture.querySelector('button').click();
      check(calls.length === 0 && !fixture.querySelector('button').hasAttribute('onclick'), 'raw action');
      check(fixture.querySelector('button').style.width === '20px' && !!fixture.querySelector('svg path'), 'visuals');
      check(!fixture.querySelector('img').hasAttribute('src'), 'url');
      fixture.innerHTML = '<svg><animateColor attributeName="href"/><discard/><path d="M0 0"/></svg><div data-csp-style="background:url(javascript:alert(1))">text</div>';
      check(!fixture.querySelector('animateColor, discard') && !!fixture.querySelector('path'), 'svg mutation');
      check(!fixture.querySelector('div').hasAttribute('data-csp-style'), 'unsafe deferred style');
      const hostile = "x');App.run('injected');App.run('y";
      fixture.innerHTML = '<button data-csp-onclick="' + sealDelegatedAction\`App.run('\${hostile}')\` + '">go</button>';
      fixture.querySelector('button').click();
      check(calls.length === 1 && calls[0] === hostile, 'quoted value');
      fixture.innerHTML = '<button data-csp-onclick="' + sealDelegatedAction\`App.run(\${hostile})\` + '">go</button>';
      fixture.querySelector('button').click();
      check(calls.length === 2 && calls[1] === hostile, 'unquoted value');
      const ids = ['a', hostile];
      fixture.innerHTML = '<button data-csp-onclick="' + sealDelegatedAction\`App.run(\${ids})\` + '">go</button>';
      fixture.querySelector('button').click();
      check(calls[2] === ids, 'array value');
      fixture.insertAdjacentHTML('beforeend', '<button data-csp-onclick="App.run(3)">raw</button>');
      fixture.lastElementChild.click();
      check(calls.length === 3, 'alternate sink');
      const token = sealDelegatedAction\`App.run('bound')\`;
      fixture.innerHTML = '<button data-csp-onclick="' + token + '"><span>go</span></button>';
      const bound = fixture.firstElementChild;
      check(!bound.hasAttribute('data-csp-onclick') && !isSealedDelegatedAction(token), 'consume token');
      bound.firstElementChild.click();
      check(calls[3] === 'bound', 'bound descendant');
      fixture.insertAdjacentHTML('beforeend', '<button data-csp-onclick="' + token + '">replay</button>');
      fixture.lastElementChild.click();
      const clone = bound.cloneNode(true);
      fixture.appendChild(clone);
      clone.click();
      check(calls.length === 4, 'replay and clone rejected');
      const adjacent = sealDelegatedAction\`App.run('adjacent')\`;
      fixture.insertAdjacentHTML('beforeend', '<button data-csp-onclick="' + adjacent + '">go</button>');
      fixture.lastElementChild.click();
      check(calls[4] === 'adjacent' && !isSealedDelegatedAction(adjacent), 'adjacent binding');
      const clock = Date.now;
      const expired = sealDelegatedAction\`App.run('expired')\`;
      try {
        Date.now = () => clock() + 31000;
        check(!isSealedDelegatedAction(expired), 'expiration');
      } finally { Date.now = clock; }
      const oldest = sealDelegatedAction\`App.run('oldest')\`;
      for (let i = 0; i < 16384; i++) sealDelegatedAction\`App.run('unused')\`;
      check(!isSealedDelegatedAction(oldest), 'pending capacity');
      document.body.dataset.result = 'PASS';
    } catch (e) { document.body.dataset.result = 'FAIL ' + e.message; }
  </script>`;
  const file = join(dir, 'test.html');
  writeFileSync(file, html);
  const result = spawnSync(browser, ['--headless', '--disable-gpu', '--no-first-run', '--allow-file-access-from-files',
    '--user-data-dir=' + join(dir, 'profile'), '--dump-dom', pathToFileURL(file).href], { encoding: 'utf8', timeout: 30000 });
  assert.match(result.stdout || '', /<body data-result="PASS">/, (result.stdout || '') + '\n' + result.stderr);
  console.log('Delegation browser tests passed');
} finally { rmSync(dir, { recursive: true, force: true }); }
