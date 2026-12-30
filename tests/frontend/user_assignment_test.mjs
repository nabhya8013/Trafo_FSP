/* Live-account screen: assigning a transformer to a customer representative. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const element = (extra = {}) => ({ innerHTML: '', textContent: '', value: '', hidden: false, style: {}, listeners: {},
  addEventListener(type, fn) { this.listeners[type] = fn; }, querySelectorAll: () => [], ...extra });
const users = [
  { id: 'rep-1', email: 'rep@example.com', display_name: 'Rep', role: 'CUSTOMER_REP', extra_roles: [], assigned_transformer_id: null, is_active: true },
  { id: 'rep-2', email: 'set@example.com', display_name: 'Set', role: 'CUSTOMER_REP', extra_roles: [], assigned_transformer_id: 'gone', is_active: true },
  { id: 'eng-1', email: 'eng@example.com', display_name: 'Eng', role: 'FIELD_ENGINEER', extra_roles: [], assigned_transformer_id: null, is_active: true },
];
const calls = [], toasts = [], manage = users.map(u => element({ dataset: { manageUser: u.id } }));
const nodes = { 'tab-content': element(), 'user-tbody': element({ querySelectorAll: () => manage }) };
let modal = '';
const context = vm.createContext({
  document: { getElementById: id => nodes[id] || null, querySelectorAll: () => [] },
  Router: { register() {} }, sealDelegatedAction: () => '', toast: (...args) => toasts.push(args),
  esc: v => String(v ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;'),
  Auth: { getSession: () => ({ live: true }), canDo: () => true, can: () => true, currentUser: () => ({ id: 'admin' }), allPerms: () => [] },
  Transformers: { all: () => [{ id: 't-2', tagNumber: 'T-2' }, { id: 't-1', tagNumber: '<b>T-1' }] },
  Modal: { close() {}, open(_title, html) {
    modal = html;
    for (const id of ['live-user-role', 'live-assigned-transformer', 'live-assignment', 'live-assignment-note', 'live-role-preview', 'save-live-role']) nodes[id] = element();
    nodes['live-user-role'].value = html.match(/<option value="([A-Z_]+)" selected/)?.[1] ?? '';
    nodes['live-assigned-transformer'].value = html.match(/<option value="([^"]*)" selected>/g)?.map(m => m.match(/value="([^"]*)"/)[1]).find(v => !/^[A-Z_]+$/.test(v)) ?? '';
  } },
  TFSPApi: { listUsers: async () => ({ items: users }),
    updateUserExtraRoles: async (...args) => calls.push(['roles', ...args]),
    updateUserAssignedTransformer: async (...args) => calls.push(['assign', ...args]) },
});
vm.runInContext(readFileSync('js/views/users.js', 'utf8'), context, { filename: 'js/views/users.js' });
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

context.ViewUsers.switchTab('users');
await settle();
const rows = nodes['user-tbody'].innerHTML.split('</tr>');
assert.match(rows[0], /No transformer assigned/, 'an unassigned representative is flagged');
assert.doesNotMatch(rows[1], /No transformer assigned/);
assert.doesNotMatch(rows[2], /No transformer assigned/, 'other roles need no assignment');

manage[0].listeners.click();
assert.equal(nodes['live-user-role'].value, 'CUSTOMER_REP', 'opening the form must not silently change the role');
assert.equal(nodes['live-assignment'].hidden, false);
assert.match(nodes['live-assignment-note'].textContent, /only records they created/);
assert.ok(modal.includes('&lt;b>T-1') && !modal.includes('<b>T-1'), 'transformer tags are escaped');
nodes['live-assigned-transformer'].value = 't-1';
nodes['live-assigned-transformer'].listeners.change();
assert.match(nodes['live-assignment-note'].textContent, /only this transformer/);
await nodes['save-live-role'].listeners.click();
assert.deepEqual(JSON.parse(JSON.stringify(calls)), [['roles', 'rep-1', 'CUSTOMER_REP', []], ['assign', 'rep-1', 't-1']]);

calls.length = 0;
manage[1].listeners.click();
assert.match(modal, /value="gone" selected>Current assignment/, 'an assignment unknown to this device is kept');
await nodes['save-live-role'].listeners.click();
assert.deepEqual(calls.map(c => c[0]), ['roles'], 'an unchanged assignment is not sent');

manage[2].listeners.click();
assert.equal(nodes['live-assignment'].hidden, true);

const requests = [];
const api = vm.createContext({ location: { hostname: 'localhost' }, localStorage: { getItem: () => null }, console, DB: { accountToken: () => 1 },
  fetch: async (url, options) => { requests.push([url, options]); return { ok: true, json: async () => ({ csrf_token: 'c' }) }; } });
vm.runInContext(readFileSync('js/api.js', 'utf8') + ';globalThis.api = TFSPApi;', api);
await api.api.updateUserAssignedTransformer('a/b', 't-1');
await api.api.updateUserAssignedTransformer('a/b', '');
assert.match(requests.at(-1)[0], /\/api\/v1\/admin\/users\/a%2Fb\/assigned-transformer$/);
assert.equal(requests.at(-1)[1].method, 'PUT');
assert.deepEqual(requests.slice(-2).map(r => r[1].body), ['{"transformer_id":"t-1"}', '{"transformer_id":null}']);
assert.equal(toasts.filter(t => t[1] !== 'success').length, 0);
console.log('User transformer assignment tests passed');
