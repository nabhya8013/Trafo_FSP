import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const values = { 'pcl-tx':'tx', 'pcl-type':'OTI_WTI_READING', 'pcl-dt':'2026-01-01T10:00',
  'pcl-oil-temp':'60', 'pcl-wdg-temp':'70', 'pcl-amb-temp':'30', 'pcl-load-pct':'151' };
const elements = new Map();
const writes = [];
let permitted = true, confirm = false;
const context = {
  document: { getElementById: id => id in values ? { value: values[id] } :
    (elements.has(id) ? elements.get(id) : null) },
  window: { confirm: () => confirm },
  Auth: { canDo: () => permitted, currentUser: () => ({ id:'u' }) },
  DB: { insert: (table, data) => { writes.push({table, data}); return {id:'log'}; },
    filter: () => [], all: () => [], find: () => null },
  Modal: { close() {} }, toast() {}, setBreadcrumb() {}, esc: String,
};
elements.set('main-content', { innerHTML:'' });
const src = readFileSync(new URL('./js/views/postcommissioninglog.js', new URL('../../', import.meta.url)), 'utf8');
const view = runInNewContext(src + '\nViewPostCommissioningLog', context);
assert.equal(view._warrantyDate('2025-01-31', 1), '2025-02-28');
assert.equal(view._warrantyDate('invalid', 12), null);
assert.equal(view._warrantyDate('2024-02-29', 12), '2025-02-28');
view._save();
assert.equal(writes.length, 0);
values['pcl-load-pct']='100';
values['pcl-wdg-temp']='50';
view._save();
assert.equal(writes.length, 0);
confirm = true;
permitted = false;
view._save();
assert.equal(writes.length, 0);
permitted = true;
view._save();
assert.equal(writes[0].data.loadPct, 100);
assert.equal(writes[0].table, 'postCommLogs');
values['pcl-type']='COMMISSIONING_EVENT';
values['pcl-ce-inrush']='-1';
view._save();
assert.equal(writes.length, 1);
