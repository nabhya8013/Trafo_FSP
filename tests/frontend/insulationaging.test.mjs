import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

let inserts = 0;
const context = {
  Auth: { currentUser: () => ({ id: 'test' }) },
  DB: { insert: () => { inserts++; } },
  toast: () => {},
};
runInNewContext(readFileSync(new URL('./js/views/insulationaging.js', new URL('../../', import.meta.url)), 'utf8') + '\nthis.view = ViewInsulationAging;', context);
const fields = new Map([
  ['transformerId', 'test-transformer'], ['currentAgeYears', '5'],
  ['degreeOfPolymerization', '800'], ['hotspotTempC', '999'],
  ['avgLoadFactor', '0.8'], ['designLifeYears', '40'],
]);
context.view.createAssessment({ get: key => fields.get(key) ?? '' }, 'INS-TEST', 'test-transformer');
assert.equal(inserts, 0, 'extreme hotspot must not create an assessment');
