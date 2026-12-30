import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const values = { 'eff-trf': '', 'eff-mva': '0', 'eff-p0': '100', 'eff-pk': '200',
  'eff-pf': '1.01', 'eff-imp': '5', 'eff-src': 'FIELD_MEASURED', 'eff-notes': '' };
let inserts = 0;
const context = {
  document: { getElementById: id => ({ value: values[id] }) },
  Auth: { canDo: () => true, currentUser: () => ({ id: 'test' }) },
  DB: { insert: () => { inserts++; return { id: 'x' }; } },
  Router: { register: () => {} }, toast: () => {},
};
runInNewContext(readFileSync(new URL('./js/views/efficiencycalc.js', new URL('../../', import.meta.url)), 'utf8') + '\nthis.view = ViewEfficiencyCalc;', context);
context.view.saveCalc({ preventDefault() {} });
assert.equal(inserts, 0, 'zero MVA and PF above one must be rejected');
values['eff-mva'] = '1';
values['eff-pf'] = '0';
context.view.saveCalc({ preventDefault() {} });
assert.equal(inserts, 0, 'zero PF must be rejected');
