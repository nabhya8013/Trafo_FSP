import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { runInNewContext } from 'node:vm';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const html = readFileSync(join(root, 'index.html'), 'utf8');
const scripts = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map(m => m[1].split('?')[0]);
if (!scripts.length) throw new Error('No frontend scripts found in index.html');
for (const script of scripts) {
  if (/^https?:\/\//i.test(script)) continue;
  if (!existsSync(join(root, script))) throw new Error(`Missing frontend asset: ${script}`);
}

const viewScripts = [];
function collectJs(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) collectJs(path);
    else if (entry.name.endsWith('.js')) viewScripts.push(path);
  }
}
collectJs(join(root, 'js'));
const source = readFileSync(join(root, 'index.html'), 'utf8') + scripts
  .filter(s => !/^https?:\/\//i.test(s))
  .map(s => readFileSync(join(root, s), 'utf8')).join('\n') +
  viewScripts.map(path => readFileSync(path, 'utf8')).join('\n');
for (const pattern of [/BEGIN (?:RSA|OPENSSH) PRIVATE KEY/, /ghp_[A-Za-z0-9]{20,}/, /sk-[A-Za-z0-9]{20,}/]) {
  if (pattern.test(source)) throw new Error(`Potential secret pattern found: ${pattern}`);
}
if (!html.includes('aria-live="polite"')) throw new Error('Missing live-region accessibility affordance');
if (!html.includes('id="login-form"')) throw new Error('Login form is missing');
if ((html.match(/<script(?:\s|>)/g) || []).length !== (html.match(/<\/script>/g) || []).length) throw new Error('Unclosed frontend script tag');
if (!html.includes("connect-src 'self' https://transformer-fsp-api.onrender.com")) throw new Error('Live API blocked by content security policy');
if (/<script>/.test(html) || /(?<![.\w-])on(?:click|change|submit|input|mouseenter|mouseleave|mousemove)\s*=/.test(source)) throw new Error('Inline scripts or event handlers remain');
const csp = html.match(/Content-Security-Policy" content="([^"]+)/)?.[1] || '';
if (/script-src[^;]*'unsafe-inline'/.test(csp) || /script-src[^;]*'unsafe-eval'/.test(csp)) throw new Error('Script CSP still permits inline code or eval');
if (/style-src[^;]*'unsafe-inline'/.test(csp) || !csp.includes("style-src-attr 'none'")) throw new Error('Style CSP still permits inline attributes');
if (/\sstyle\s*=\s*"/i.test(source)) throw new Error('Inline style attributes remain in frontend source');
if (!html.includes('styles.csp.css')) throw new Error('Extracted CSP stylesheet is missing');
if (!source.includes('js/csp-event-delegation.js')) throw new Error('CSP event delegation asset is missing');
// A changed script under its old ?v= can stay in a browser cache beside new ones.
// Compared with the main branch where the checkout has it.
const git = (...args) => { try { return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return null; } };
const mainHtml = git('show', 'origin/main:index.html');
const changedScripts = mainHtml === null ? [] : (git('diff', '--name-only', '--diff-filter=M', 'origin/main', '--', 'js') || '').split('\n').filter(Boolean);
const versionIn = (page, script) => page.match(new RegExp(`src="${script.replaceAll('.', '\\.')}\\?v=(\\d+)"`))?.[1];
const lazyVersion = text => text?.match(/ASSET_V = '(\d+)'/)?.[1];
for (const script of changedScripts) {
  const [before, after] = scripts.includes(script) ? [versionIn(mainHtml, script), versionIn(html, script)]
    : [lazyVersion(git('show', 'origin/main:js/lazyload.js')), lazyVersion(readFileSync(join(root, 'js/lazyload.js'), 'utf8'))];
  if (before && before === after && !script.endsWith('.test.mjs')) throw new Error(`Changed script keeps its old cache version: ${script}`);
}
const attachmentOrder = ['js/api.js', 'js/record-registry.js', 'js/attachment-sync.js', 'js/views/sync.js'].map(s => scripts.indexOf(s));
if (attachmentOrder.some((at, i) => at < 0 || at < attachmentOrder[i - 1])) throw new Error('Attachment sync must load after the API client and registry, and before sync');
for (const [dependency, caller] of [['js/db-seed.js', 'js/db.js'], ['js/views/sync-payload.js', 'js/views/sync.js'], ['js/app.js', 'js/app-effects.js']]) {
  if (scripts.indexOf(dependency) < 0 || scripts.indexOf(caller) <= scripts.indexOf(dependency)) throw new Error(`${dependency} must load before ${caller}`);
}
if (!source.includes('js/xss-sanitizer.js') || !source.includes('sanitizeMarkup')) throw new Error('Central XSS sink sanitizer is missing');
if (html.includes('admin@tfsp.com') || html.includes('hq@tfsp.com') || html.includes('eng@tfsp.com')) throw new Error('Browser demo credentials remain published');
if (!html.includes('transformer-fsp-api.onrender.com/portal')) throw new Error('Live account portal link is missing');
if (!source.includes("text.textContent = String(msg ?? '')")) throw new Error('Toast rendering is not text-safe');
if (!source.includes('${esc(p.title)}') || !source.includes('${esc(t.tagNumber)}')) throw new Error('Stored project/transformer fields are not escaped');
if (!source.includes('FspIntelligence') || !source.includes('765 kV Indian equipment')) throw new Error('Engineering fool-proofing rules are not wired into the frontend');
const holidayScript = readFileSync(join(root, 'js/head-bootstrap.js'), 'utf8');
if (!holidayScript.includes('refreshHolidayDecorations')) throw new Error('Holiday date gate is missing');
let simulatedTime = new Date(2026, 11, 25).getTime();
let midnightRefresh;
const holidayClasses = new Set();
class HolidayDate extends Date {
  constructor(...args) { super(...(args.length ? args : [simulatedTime])); }
}
runInNewContext(holidayScript, {
  location: { hostname: 'localhost' },
  document: { documentElement: { classList: {
    add: name => holidayClasses.add(name),
    toggle: (name, enabled) => enabled ? holidayClasses.add(name) : holidayClasses.delete(name),
  } } },
  localStorage: { getItem: () => null },
  matchMedia: () => ({ matches: false }),
  Date: HolidayDate,
  setTimeout: callback => { midnightRefresh = callback; },
});
if (!holidayClasses.has('holiday-snow') || !midnightRefresh) throw new Error('Holiday decoration did not start');
simulatedTime = new Date(2027, 0, 6).getTime();
midnightRefresh();
if (!holidayClasses.has('holiday-snow')) throw new Error('Holiday decoration ended before January 7');
simulatedTime = new Date(2027, 0, 7).getTime();
midnightRefresh();
if (holidayClasses.has('holiday-snow')) throw new Error('Holiday decoration did not end January 7');
const holidayCss = readFileSync(join(root, 'styles.css'), 'utf8');
if (!holidayCss.includes('.holiday-snow .dash-holiday-hat { display: block; }') || !holidayCss.includes('.dash-holiday-hat { display: none;')) throw new Error('Dashboard hat is not seasonal');
const escSource = source.match(/function esc\(v\) \{[\s\S]*?\n\}/)?.[0];
if (!escSource) throw new Error('HTML escape helper is missing');
const esc = Function(`${escSource}; return esc;`)();
if (esc('<img src=x onerror=alert(1)>') !== '&lt;img src=x onerror=alert(1)&gt;') throw new Error('HTML escape regression');
const isolatedAuth = runInNewContext(readFileSync(join(root, 'js/auth.js'), 'utf8') + '\nAuth', {});
if ((await isolatedAuth.login('admin@tfsp.com', 'anything')).ok !== false) throw new Error('Insecure browser context accepted login');
let insecureHashRejected = false;
try { await isolatedAuth.hashPassword('test'); } catch { insecureHashRejected = true; }
if (!insecureHashRejected) throw new Error('Password hashing fell back to plaintext');
execFileSync(process.execPath, [join(root, 'scripts/build_frontend.mjs')], { cwd: root });
if (readdirSync(join(root, 'frontend-dist/js'), { recursive: true }).some(path => /(?:\.test|_test)\.mjs$/.test(path)))
  throw new Error('Frontend bundle contains test files');
if (existsSync(join(root, 'frontend-dist/autologin.html'))) throw new Error('Auto-login page was published');
const headers = readFileSync(join(root, 'frontend-dist/_headers'), 'utf8');
if (!headers.includes("frame-ancestors 'none'") || !headers.includes('X-Frame-Options: DENY')) throw new Error('Clickjacking protection missing from Pages bundle');
console.log(`Frontend static checks: PASS (${scripts.length} script assets, secret scan, accessibility markers)`);
