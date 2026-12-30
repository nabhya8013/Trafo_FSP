import { probeNativeInventory } from './native_inventory.mjs';
import { fieldObservations, linkInventory, readMatrix } from './inventory_linkage.mjs';

// Dialog openers only. No save, issue, approval, or status actions are invoked.
const screens = [
  ['A','dispatchdata',/Add Record/],
  ['A','transportationlog/{tx}',/Configure Transport/],
  ['A','receiptinspection/{tx}',/New Record/],
  ['B','oillog/{tx}',/Log Entry|Log First Entry/],
  ['B','oilquality',/New Oil Quality Report/],
  ['B','oiltreatment/{tx}',/Log Session|Log First Session/],
  ['C','foundation-checks/{tx}',/New Check/],
  ['C','tank-checks/{tx}',/New Check/],
  ['C','erectionlog/{tx}',/Add Log|Create First Log/],
  ['C','erectiondevicechecks/{tx}',/New Check/],
  ['C','tpchecks/{tx}',/New Check/],
  ['C','bushingtest',/New Assessment/],
  ['D','vacuumprocessing/{tx}',/New Log/],
  ['D','precommtests/{tx}',/Add Test/],
  ['D','commissioningchecklist/{tx}',/New Checklist/],
  ['D','charging-clearances/{tx}',/New Clearance/],
  ['D','post-charging/{tx}',/New Check/],
  ['E','dga/{tx}',/Record DGA Sample/],
  ['E','dielectrictest',/New HV Test/],
  ['E','pdtest',/New PD Test/],
  ['E','cabletests/{tx}',/Add Test|Add First Test/],
  ['F','postcommissioninglog/{tx}',/Add Entry/],
  ['G','handoverreport/{project}',/New Report|Create First Report/],
  ['G','shifthandover/{project}',/New Handover|Create First Handover/],
  ['H','riskassessment',/New Risk Assessment|Create Risk Assessment/],
  ['H','hotwork/{project}',/New Hot Work Permit/],
  ['H','incidents',/Log Incident/],
  ['H','ptw',/Issue PTW|Issue First PTW/],
  ['I','attendance',/Check In/],
  ['I','visitors/{project}',/Register Visitor/],
  ['I','qrmanager',null],
  ['J','materials',/Add Item|Add First Item/],
  ['J','equipment',/Add Equipment|Add First Equipment/],
  ['J','procurement',/Raise PO|Raise First PO/],
  ['J','costtracker/{project}',/Add Budget Line|Add First Budget Line/],
  ['J','warranty/{tx}',/New Claim|Raise First Claim/],
  ['K','reports',null],
  ['K','audit',null],
  ['K','schedule',null],
  ['K','notifications',null]
];

async function inventory(root) {
  return root.locator('select,input,textarea').evaluateAll(els => els.map(el => {
    const v = el.validity;
    const flags = ['valid','valueMissing','typeMismatch','patternMismatch','tooLong','tooShort',
      'rangeUnderflow','rangeOverflow','stepMismatch','badInput','customError'];
    return {
      id: el.id, name: el.name, labels: Array.from(el.labels || [], label => label.textContent.trim()),
      tag: el.tagName.toLowerCase(), type: el.type,
      visible: !!(el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden'),
      disabled: el.matches(':disabled'), readonly: !!el.readOnly, required: !!el.required,
      min: el.min, max: el.max, step: el.step, minLength: el.minLength, maxLength: el.maxLength,
      pattern: el.pattern, multiple: !!el.multiple, willValidate: el.willValidate,
      validity: v ? Object.fromEntries(flags.map(k => [k, v[k]])) : null,
      options: el.tagName === 'SELECT' ? Array.from(el.options, (o, index) => ({
        index, value: o.value, label: o.label, selected: o.selected,
        disabled: o.disabled || !!o.closest('optgroup[disabled]')
      })) : undefined
    };
  }));
}

// Change one select at a time. Never traverse combinations of parent and child values.
async function probeSelects(page, root, fields) {
  const observations = [];
  // Compare shapes without transient validity or selection state. Full baseline
  // constraints and options are already recorded by the live inventory.
  const shape = f => {
    const { validity, ...rest } = f;
    if (rest.options) rest.options = rest.options.map(({ selected, ...option }) => option);
    return rest;
  };
  const baseline = fields.map(shape);
  const selects = fields.filter(f => f.tag === 'select');
  const possible = selects.reduce((n, f) => n + (f.visible && !f.disabled
    ? f.options.filter(o => !o.disabled).length : 0), 0);
  const url = page.url();
  const guard = await page.evaluateHandle(() => {
    const stop = e => { e.preventDefault(); e.stopImmediatePropagation(); };
    document.addEventListener('submit', stop, true);
    const proto = HTMLFormElement.prototype;
    const submit = proto.submit, requestSubmit = proto.requestSubmit;
    proto.submit = proto.requestSubmit = function () {};
    const methods = [];
    if (typeof DB !== 'undefined') {
      for (const key of ['insert','update','delete']) {
        if (typeof DB[key] !== 'function') continue;
        const original = DB[key];
        try {
          DB[key] = () => { throw Error('Inventory blocked a data mutation'); };
          if (DB[key] !== original) methods.push([key, original]);
        } catch {}
      }
    }
    return { stop, proto, submit, requestSubmit, methods };
  });
  try {
    // Round-robin across selects so a long first dropdown cannot consume the form budget.
    const plans = selects.map((field, index) => ({
      field, index, original: field.options.filter(o => o.selected).map(o => ({ index: o.index })),
      options: field.visible && !field.disabled ? field.options.filter(o => !o.disabled) : []
    }));
    const attempts = [];
    const maxOptions = Math.max(0, ...plans.map(p => p.options.length));
    for (let n = 0; n < maxOptions; n++) {
      for (const p of plans) if (p.options[n]) attempts.push({ ...p, option: p.options[n] });
    }
    for (const { field, index, original, option } of attempts) {
        const control = root.locator('select').nth(index);
        const entry = { field: field.id || field.name || 'select[' + index + ']', option };
        observations.push(entry);
        try {
          const identity = await control.evaluate((el, index) => ({
            id: el.id, name: el.name, value: el.options[index]?.value
          }), option.index);
          if (identity.id !== field.id || identity.name !== field.name || identity.value !== option.value)
            throw Error('Select or option moved');
          if (!(await control.isVisible()) || !(await control.isEnabled())) throw Error('Select no longer available');
          await control.selectOption({ index: option.index }, { timeout: 1500 });
          await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 0)));
          if (page.url() !== url || !(await root.isVisible())) throw Error('Dialog or route changed');
          entry.actual = await control.evaluate(el => ({
            value: el.value, selected: Array.from(el.selectedOptions, o => ({ index: o.index, value: o.value }))
          }));
          const current = (await inventory(root)).map(shape);
          entry.changedFields = current.filter((f, i) => JSON.stringify(f) !== JSON.stringify(baseline[i]));
          entry.fieldCount = current.length;
        } catch (error) {
          entry.error = String(error.message).split('\n')[0];
        } finally {
          try {
            if (page.url() !== url || !(await root.isVisible())) break;
            // Verify the original option still exists before restoring it.
            const exists = await control.evaluate((el, f) => el.id === f.id && el.name === f.name &&
              f.options.every(o => el.options[o.index]?.value === o.value),
              { id: field.id, name: field.name, options: field.options.filter(o => o.selected) });
            if (!exists) throw Error('Original option unavailable');
            await control.selectOption(original, { timeout: 1500 });
          } catch (error) {
            entry.restoreError = String(error.message).split('\n')[0];
            break;
          }
        }
    }
  } finally {
    await guard.evaluate(({ stop, proto, submit, requestSubmit, methods }) => {
      document.removeEventListener('submit', stop, true);
      proto.submit = submit;
      proto.requestSubmit = requestSubmit;
      for (const [key, original] of methods) DB[key] = original;
    });
    await guard.dispose();
  }
  return { scope: 'Individual select changes only; dependent shapes at observation time',
    possible, attempted: observations.length, unattempted: possible - observations.length, observations };
}

// Preserve complete JSON across bounded evidence entries.
async function partial(record, check, value) {
  const json = JSON.stringify(value);
  const size = 30000;
  const count = Math.ceil(json.length / size);
  for (let i = 0; i < count; i++) {
    await record({ requirementIds: [], check: check + (count > 1 ? ' (' + (i + 1) + '/' + count + ')' : ''),
      outcome: 'Partial', evidence: json.slice(i * size, (i + 1) * size) });
  }
}

export async function run({ page, api, assert, record }) {
  const matrix = readMatrix();
  const seed = await page.evaluate(() => ({
    tx: DB.all('transformers').find(x => x.tagNumber === 'P5-T1'),
    project: DB.all('projects').find(x => x.projectCode === 'P5-TEST')
  }));
  if (!seed.tx || !seed.project) {
    await record({ requirementIds: [], check: 'Form inventory', outcome: 'Not tested',
      evidence: 'Seeded P5-T1 transformer or P5-TEST project unavailable.' });
    return;
  }
  const origin = new URL(page.url()).origin;
  // The risk picker needs a work order. Create it through the UI before
  // installing the read-only guard used for all inventory interactions.
  let workOrder;
  if (!process.env.TFSP_INVENTORY_ROUTES ||
      process.env.TFSP_INVENTORY_ROUTES.split(',').includes('riskassessment')) {
    await page.goto(origin + '/#/workorders');
    await page.getByRole('button', { name: 'New Work Order', exact: true }).click();
    const code = 'INV-' + Date.now().toString(36);
    await page.locator('#workorders-workOrderCode-1').fill(code);
    await page.locator('#workorders-scheduledDate-6').fill(new Date().toISOString().slice(0, 10));
    await page.locator('#wo-form-project').selectOption(seed.project.id);
    await page.locator('#wo-form-transformer').selectOption(seed.tx.id);
    const assignee = page.locator('#workorders-assignedToId-3');
    const options = await assignee.locator('option').evaluateAll(els => els.map(e => e.value).filter(Boolean));
    if (options.length) await assignee.selectOption(options[0]);
    await page.getByRole('button', { name: 'Create Work Order', exact: true }).click();
    // Wait for server persistence before preventing further writes.
    for (let i = 0; i < 80 && !workOrder; i++) {
      const response = await page.request.get(api + '/api/v1/records/workOrders?offset=0');
      if (!response.ok()) throw Error('Cannot read work order fixture: ' + response.status());
      workOrder = (await response.json()).items.find(r => r.payload?.workOrderCode === code);
      if (!workOrder) await new Promise(resolve => setTimeout(resolve, 250));
    }
    if (!workOrder) throw Error('Work order fixture was not persisted');
  }
  // Prevent accidental writes from UI handlers while allowing read-only loading.
  const readOnly = route => ['GET','HEAD','OPTIONS'].includes(route.request().method())
    ? route.fallback() : route.abort();
  await page.route('**/*', readOnly);
  const samplePage = await page.context().newPage();
  // Chromium may throttle animation frames in the background application tab.
  // Playwright's click stability check depends on those frames.
  await page.bringToFront();
  const missing = [];
  const started = Date.now();
  try {
    for (const [section, template, opener] of screens) {
      if (process.env.TFSP_INVENTORY_ROUTES &&
          !process.env.TFSP_INVENTORY_ROUTES.split(',').includes(template)) continue;
      const path = '/' + template.replace('{tx}', seed.tx.id).replace('{project}', seed.project.id);
      try {
        // Probe changes mark dialogs dirty. Close programmatically to avoid the
        // application's discard confirmation, which would block navigation.
        await page.evaluate(() => {
          if (!document.getElementById('modal-overlay').classList.contains('hidden')) Modal.close();
        });
        await page.goto(origin + '/#' + path, { waitUntil: 'domcontentloaded', timeout: 12000 });
        await page.locator('#app-shell').waitFor({ state: 'visible', timeout: 6000 });
        await page.waitForFunction(expected => typeof Router !== 'undefined' &&
          Router.getCurrent()?.path === expected, path, { timeout: 6000 });
        if (!opener) {
          const fields = await inventory(page.locator('#main-content'));
          await partial(record, section + ' ' + template,
            { path, scope: 'Live screen controls; no dialog opened', fields });
          missing.push(template + ' (dialog opener not identified)');
          continue;
        }
        // Some screens retain aria-hidden on the shell after a dialog closes.
        // Locate the rendered opener by text and require the overlay to be closed.
        await page.locator('#modal-overlay').waitFor({ state: 'hidden', timeout: 2000 });
        const button = page.locator('#main-content button').filter({ hasText: opener }).first();
        if (template !== 'riskassessment') await button.waitFor({ state: 'visible', timeout: 6000 });
        // The page-enter animation moves the entire content pane. The opener
        // is already visible and the overlay is closed, so skip stability
        // polling for this navigation-only click.
        if (template === 'riskassessment') {
          await page.locator('#main-content tr').filter({ hasText: workOrder.payload.workOrderCode })
            .getByRole('button', { name: 'View', exact: true }).click();
          await page.getByRole('button', { name: /Create Risk Assessment|New Risk Assessment/ }).first().click();
        } else {
          await button.click({ force: true, timeout: 3500 });
        }
        const root = page.locator('#modal-body');
        await root.waitFor({ state: 'visible', timeout: 3500 });
        if (template === 'precommtests/{tx}') {
          // Open a concrete type from its rendered card, as in the C/D
          // browser workflow, before inspecting any controls.
          await page.locator('#modal-close').click();
          await page.locator('.card').filter({ hasText: 'Vector Group Verification' })
            .getByRole('button', { name: '+ Add', exact: true }).click();
          await root.waitFor({ state: 'visible', timeout: 3500 });
        }
        const fields = await inventory(root);
        if (!fields.length) throw Error('Opened dialog contains no native input controls');
        const linkage = linkInventory(template, fields, matrix);
        const native = await probeNativeInventory(samplePage, fields).catch(e => ({
          scope: 'Isolated native property assignment only; no application or server acceptance tested',
          error: String(e.message)
        }));
        const dependent = await probeSelects(page, root, fields).catch(e => ({ error: String(e.message) }));
        await partial(record, section + ' ' + template, { path,
          scope: 'Live dialog constraints and options; no submission',
          fields, linkage, nativeInventory: native, dependent });
        // Link each observed control separately. The complete diagnostic
        // inventory above remains available even when no source row matches.
        for (const match of linkage) {
          if (!match.requirementId) continue;
          const { options, ...field } = fields[match.index];
          await record({ requirementIds: [match.requirementId],
            check: section + ' ' + template + ' field ' + match.index,
            outcome: 'Partial',
            evidence: JSON.stringify({ path, section: match.section, labels: match.labels,
              scope: 'Live dialog and isolated native observations only; no submission or server validation',
              field, optionCount: options?.length,
              observations: fieldObservations(match.index, fields, native, dependent) }) });
        }
      } catch (error) {
        const screen = await page.locator('#main-content').innerText({ timeout: 1000 })
          .then(s => s.slice(0, 160)).catch(() => '');
        missing.push(template);
        await record({ requirementIds: [], check: section + ' ' + template, outcome: 'Not tested',
          evidence: ('Dialog unavailable at ' + path + ': ' + String(error.message).slice(0, 2000) +
            ' | Screen: ' + screen).slice(0, 30000) });
      }
    }
    await record({ requirementIds: [], check: 'Form inventory coverage gaps', outcome: 'Partial',
      evidence: 'Runtime: ' + (Date.now() - started) + ' ms. Unopened dialogs and routes needing further navigation or fixtures: ' +
        (missing.join('; ') || 'None in configured list') +
        '. Conditional rows, role-specific flows and server acceptance remain untested.' });
  } finally {
    await page.evaluate(() => Modal.close()).catch(() => {});
    await samplePage.close();
    await page.unroute('**/*', readOnly);
  }
}
