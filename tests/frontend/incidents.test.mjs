import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('./js/views/incidents.js', new URL('../../', import.meta.url)), 'utf8');

function submit(date) {
  const now = new Date(2026, 11, 28, 12, 30, 0).getTime();
  class FixedDate extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }
  const fields = Object.fromEntries(Object.entries({
    'inc-type': 'NEAR_MISS', 'inc-title': 'Near miss', 'inc-desc': 'Details',
    'inc-severity': 'LOW', 'inc-date': date, 'inc-proj': 'p',
  }).map(([id, value]) => [id, { value }]));
  const records = [], messages = [];
  const ctx = {
    Date: FixedDate,
    document: { getElementById: id => fields[id] },
    DB: { all: () => [], insert: (_table, row) => { records.push(row); return { id: 'i' }; }, audit: () => {} },
    CodeSeq: { next: () => 'INC-001' }, toast: (...args) => messages.push(args),
    Modal: { close: () => {} }, setBreadcrumb: () => {}, renderMain: () => {},
    sealDelegatedAction: () => '',
    Auth: { canDo: () => true, currentUser: () => ({ id: 'u' }), can: () => false },
  };
  runInNewContext(source, ctx);
  ctx.ViewIncidents.createIncident();
  return { records, messages };
}

test('accepts a current-day local timestamp and stores the matching UTC instant', () => {
  const { records } = submit('2026-12-28T10:15');
  assert.equal(records.length, 1);
  assert.equal(records[0].reportedAt, new Date(2026, 11, 28, 10, 15).toISOString());
});

test('accepts the current minute and rejects future or invalid timestamps', () => {
  assert.equal(submit('2026-12-28T12:30').records.length, 1);
  for (const date of ['2026-12-28T12:31', '2026-12-29T00:00', '', 'invalid']) {
    const { records, messages } = submit(date);
    assert.equal(records.length, 0, date);
    assert.equal(messages.at(-1)[1], 'danger');
  }
});
