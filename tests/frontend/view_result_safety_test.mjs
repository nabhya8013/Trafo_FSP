import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function loadView(path, name) {
  const context = vm.createContext({ Router: { register() {} } });
  vm.runInContext(readFileSync(path, 'utf8'), context, { filename: path });
  return context[name];
}

const bushing = loadView('js/views/bushingtest.js', 'ViewBushingTest');
assert.equal(bushing.overallResult([]), null);
assert.equal(bushing.overallResult([{ result: null }]), null);
assert.equal(bushing.overallResult([{ result: 'PASS' }, { result: null }]), null);
assert.equal(bushing.overallResult([{ result: 'FAIL' }, { result: null }]), 'FAIL');
assert.equal(bushing.overallResult([{ result: 'PASS' }]), 'PASS');
assert.equal(bushing.bushingResult(null, null), null);
assert.equal(bushing.bushingResult(Infinity, null), null);
assert.equal(bushing.bushingResult(0.4, 5), 'PASS');
assert.equal(bushing.bushingResult(0.7, 10), 'CAUTION');
assert.equal(bushing.bushingResult(0.71, 0), 'FAIL');

const thermal = loadView('js/views/thermal.js', 'ViewThermal');
assert.equal(thermal._getSeverity(undefined), null);
assert.equal(thermal._getSeverity(Infinity), null);
assert.equal(thermal._getSeverity(0), 'NORMAL');
assert.equal(thermal._getSeverity(70), 'SEVERE');
assert.equal(thermal._getSeverity(71), 'CRITICAL');

console.log('View result safety tests passed');
