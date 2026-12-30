import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('./js/views/tapchanger.js', new URL('../../', import.meta.url)), 'utf8');
const css = readFileSync(new URL('./styles.csp.css', new URL('../../', import.meta.url)), 'utf8');
assert.match(css, /\.csp-style-6b99de8b69\{display:none\}/);
const type = { value: 'OPERATION_COUNT' };
const groups = Object.fromEntries(['wear', 'oil', 'maint'].map(name =>
  [`oe-${name}-fields`, { style: { display: '' } }]));
const elements = { 'oe-type': type, ...groups };
const view = runInNewContext(source + '\nViewTapChanger', {
  document: { getElementById: id => elements[id] ?? null },
});
const visible = name => (groups[`oe-${name}-fields`].style.display || 'none') !== 'none';

for (const [entryType, expected] of [
  ['OPERATION_COUNT', null],
  ['CONTACT_WEAR_CHECK', 'wear'],
  ['OIL_SAMPLE', 'oil'],
  ['MAINTENANCE', 'maint'],
  ['CONTACT_WEAR_CHECK', 'wear'],
  ['OPERATION_COUNT', null],
]) {
  type.value = entryType;
  view._onEntryTypeChange();
  for (const name of ['wear', 'oil', 'maint']) {
    assert.equal(visible(name), name === expected, `${entryType}: ${name}`);
  }
}
