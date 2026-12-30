import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

test('page effects keep back-to-top and ripple interactions', () => {
  const listeners = {};
  const button = { classList: { toggle: (...args) => { button.visibility = args; } },
    addEventListener: (event, fn) => { button[event] = fn; }, setAttribute() {} };
  const main = { scrollTop: 450, addEventListener: (event, fn) => { main[event] = fn; },
    scrollTo: options => { main.scrolled = options; } };
  const document = { getElementById: () => main, createElement: () => button,
    body: { appendChild: el => { assert.equal(el, button); } },
    addEventListener: (event, fn) => { listeners[event] = fn; } };
  runInNewContext(readFileSync(new URL('./js/app-effects.js', new URL('../../', import.meta.url)), 'utf8'), { document });
  main.scroll();
  assert.deepEqual(button.visibility, ['visible', true]);
  button.click();
  assert.equal(main.scrolled.top, 0);

  const ripple = { style: {}, addEventListener() {}, remove() {} };
  document.createElement = () => ripple;
  const target = { getBoundingClientRect: () => ({ width: 40, height: 20, left: 10, top: 10 }),
    appendChild: child => { assert.equal(child, ripple); } };
  listeners.click({ target: { closest: () => target }, clientX: 30, clientY: 20 });
  assert.equal(ripple.className, 'btn-ripple');
  assert.match(ripple.style.cssText, /width:60px/);
});
