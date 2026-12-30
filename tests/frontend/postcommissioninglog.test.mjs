import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const elements = new Map();
const get = id => elements.get(id) || null;
for (const section of ['commissioning', 'temp', 'dga', 'loading', 'warranty', 'noise', 'routine']) {
  elements.set(`pcl-sec-${section}`, { style: { display: 'none' } });
}
const context = { document: { getElementById: get }, window: {}, setTimeout };
const source = readFileSync(new URL('./js/views/postcommissioninglog.js', new URL('../../', import.meta.url)), 'utf8');
const view = runInNewContext(`${source}\nViewPostCommissioningLog`, context);
for (const [type, section] of [['NOISE_CHECK', 'noise'], ['ROUTINE_CHECK', 'routine'], ['DGA_SAMPLE', 'dga']]) {
  view._onTypeChange(type);
  assert.equal(get(`pcl-sec-${section}`).style.display, 'block');
  assert.equal([...elements].filter(([id, el]) => id.startsWith('pcl-sec-') && el.style.display === 'block').length, 1);
}
for (const [id, value] of Object.entries({ h2: '1', ch4: '2', c2h6: '3', c2h4: '4', c2h2: '5', co: '6' })) {
  elements.set(`pcl-dga-${id}`, { value });
}
elements.set('pcl-dga-tdcg', { value: '' });
view._updateTdcg();
assert.equal(get('pcl-dga-tdcg').value, 21);
for (const [id, value] of [['pcl-wm-start','2025-01-31'], ['pcl-wm-months','1'], ['pcl-wm-expiry','']]) {
  elements.set(id, { value });
}
view._onTypeChange('WARRANTY_MILESTONE');
assert.equal(get('pcl-wm-expiry').value, '2025-02-28');
get('pcl-wm-months').value = '';
get('pcl-wm-months').oninput();
assert.equal(get('pcl-wm-expiry').value, '');
