import assert from 'node:assert/strict';
import { CATALOGUE_VERSION, FIELD_REQUIREMENTS, RULE_CATALOGUE, validateByRule } from '../../js/validation.js';

assert.match(CATALOGUE_VERSION, /^phase1-/);
assert.equal(FIELD_REQUIREMENTS.length, 1185);
assert.equal(RULE_CATALOGUE.length, 170);
const ids = new Set(RULE_CATALOGUE.map((rule) => rule.rule_id));
assert.equal(ids.size, 170);
assert.ok(FIELD_REQUIREMENTS.every((field) => ids.has(field.rule_id)));
assert.deepEqual(validateByRule('HUMIDITY', 100).errors, []);
assert.ok(validateByRule('HUMIDITY', 101).errors.length);
assert.ok(validateByRule('DERIVED_CALC', 1).errors.length);
for (const rule of ['NUM_NONNEG', 'NUM_POSITIVE', 'HUMIDITY', 'PF']) {
  for (const value of [true, false, [], [1], {}]) {
    assert.ok(validateByRule(rule, value).errors.length, rule);
  }
}
assert.ok(validateByRule('DATE_ACTUAL', '20240101').errors.length);
console.log(`validation catalogue ${CATALOGUE_VERSION}: ${FIELD_REQUIREMENTS.length} fields, ${RULE_CATALOGUE.length} rules`);
