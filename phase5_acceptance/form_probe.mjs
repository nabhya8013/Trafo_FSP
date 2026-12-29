import { randomUUID } from 'node:crypto';

// UI-only observations. Native validity is not server or application acceptance.
export async function probeForm(page, locator = page.locator('#modal-body')) {
  const observations = [];
  const errors = [];
  const token = randomUUID();
  const marker = 'data-form-probe-' + token;
  const controls = locator.locator('select,input,textarea');
  const read = el => {
    const v = el.validity;
    return {
      value: el.value, checked: 'checked' in el ? el.checked : undefined,
      selected: el.tagName === 'SELECT' ? Array.from(el.options, o => o.selected) : undefined,
      validity: v ? Object.fromEntries(['valid','valueMissing','typeMismatch','patternMismatch',
        'tooLong','tooShort','rangeUnderflow','rangeOverflow','stepMismatch','badInput','customError']
        .map(k => [k, v[k]])) : null,
      message: el.validationMessage || '',
      tag: el.tagName.toLowerCase(), type: el.type,
      id: el.id, name: el.name, required: el.required, disabled: el.matches(':disabled'),
      readonly: el.readOnly || false, min: el.min, max: el.max, step: el.step,
      minLength: el.minLength, maxLength: el.maxLength, pattern: el.pattern,
      multiple: el.multiple,
      options: el.tagName === 'SELECT' ? Array.from(el.options, (o, index) => ({
        index, value: o.value, label: o.label, disabled: o.disabled || !!o.closest('optgroup[disabled]')
      })) : undefined
    };
  };
  // Use a temporary attribute to identify live controls across DOM re-renders.
  async function mark() {
    await controls.evaluateAll((els, marker) => {
      const seen = new Map();
      els.forEach((el, index) => {
        const base = el.id ? ['id', el.id] : el.name ? ['name', el.tagName, el.name, el.type] : ['index', index, el.tagName, el.type];
        const text = JSON.stringify(base);
        const occurrence = seen.get(text) || 0;
        seen.set(text, occurrence + 1);
        el.setAttribute(marker, encodeURIComponent(JSON.stringify([base, occurrence])));
      });
    }, marker);
  }
  async function scan() {
    await mark();
    const count = await controls.count();
    const result = [];
    for (let i = 0; i < count; i++) {
      const item = controls.nth(i);
      try {
        const key = await item.getAttribute(marker);
        const state = await item.evaluate(read);
        result.push({key, ...state, visible: await item.isVisible()});
      } catch (error) { errors.push(String(error.message)); }
    }
    return result;
  }
  const find = key => locator.locator('[' + marker + '="' + key + '"]');
  // Suppress native form submissions during probing, including requestSubmit().
  const guard = await locator.evaluateHandle(root => {
    const prevent = e => { e.preventDefault(); e.stopImmediatePropagation(); };
    root.ownerDocument.addEventListener('submit', prevent, true);
    const proto = root.ownerDocument.defaultView.HTMLFormElement.prototype;
    const submit = proto.submit;
    proto.submit = function () {};
    return {prevent, proto, submit};
  });
  let initial = [];
  async function restore(state) {
    await mark();
    const item = find(state.key);
    if (await item.count() !== 1) return;
    const current = await item.evaluate(read);
    if (current.value === state.value && JSON.stringify(current.selected) === JSON.stringify(state.selected) && current.checked === state.checked) return;
    if (state.tag === 'select') {
      await item.evaluate((el, s) => {
        Array.from(el.options).forEach((o,i) => { o.selected = !!s.selected[i]; });
        el.dispatchEvent(new Event('input', {bubbles:true}));
        el.dispatchEvent(new Event('change', {bubbles:true}));
      }, state);
    } else {
      await item.evaluate((el, s) => {
        if (el.type === 'file') return;
        el.value = s.value;
        if ('checked' in el && s.checked !== undefined) el.checked = s.checked;
      }, state);
    }
  }
  async function attempt(state, candidate) {
    await mark();
    const item = find(state.key);
    const entry = {field: {id:state.id, name:state.name, tag:state.tag, type:state.type, key:state.key},
      attempted: candidate, before: state.value};
    try {
      const actual = await item.evaluate((el, c) => {
        if (el.matches(':disabled') || el.readOnly) throw new Error('Control is no longer editable');
        if (el.tagName === 'SELECT') {
          const option = el.options[c.index];
          if (!option || option.disabled || option.closest('optgroup[disabled]') || option.value !== c.value)
            throw new Error('Option changed or disabled');
          el.selectedIndex = c.index;
          el.dispatchEvent(new Event('input', {bubbles:true}));
          el.dispatchEvent(new Event('change', {bubbles:true}));
        } else if (c.kind === 'checked') {
          el.checked = c.value;
        } else {
          // Native assignment avoids invoking application autosave listeners on text inputs.
          const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, c.value);
        }
        return {value:el.value, checked: 'checked' in el ? el.checked : undefined};
      }, candidate);
      entry.immediate = actual;
      // Reacquire after synchronous change handlers and a browser rendering turn.
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve())));
      await mark();
      if (await item.count() === 1) entry.observed = await item.evaluate(read);
      else entry.disappeared = true;
    } catch (error) { entry.error = String(error.message); }
    observations.push(entry);
  }
  async function inputCases(state) {
    const {type} = state;
    if (['hidden','file','submit','reset','button','image','password'].includes(type)) {
      if (type === 'file' || type === 'password') observations.push({field:{id:state.id,name:state.name,type}, skipped: type === 'file' ? 'File selection cannot be restored safely' : 'Sensitive value excluded'});
      return;
    }
    if (type === 'color') {
      try { for (const value of ['#000000','#ffffff','invalid']) await attempt(state, {kind:'value',value}); }
      finally { await restore(state); }
      return;
    }
    if (['checkbox','radio'].includes(type)) {
      const group = type === 'radio' ? (await scan()).filter(s => s.type === 'radio' && s.name === state.name) : [state];
      try { for (const value of [false,true]) await attempt(state, {kind:'checked', value}); }
      finally { for (const member of group) await restore(member); }
      return;
    }
    const cases = [''];
    if (['number','range'].includes(type)) {
      const min = state.min !== '' && state.min != null ? Number(state.min) : null;
      const max = state.max !== '' && state.max != null ? Number(state.max) : null;
      const step = Number(state.step) > 0 ? Number(state.step) : 1;
      cases.push('0', '-1', 'abc');
      if (min !== null && Number.isFinite(min)) cases.push(String(min), String(min-step));
      if (max !== null && Number.isFinite(max)) cases.push(String(max), String(max+step));
      if (state.step !== 'any') cases.push(String((min ?? 0) + step / 2));
    } else if (['date','datetime-local','time','month','week'].includes(type)) {
      const sample = {date:'2024-02-29','datetime-local':'2024-02-29T12:00',
        time:'12:00',month:'2024-02',week:'2024-W09'}[type];
      cases.push(sample, 'invalid');
      if (state.min) cases.push(state.min);
      if (state.max) cases.push(state.max);
    } else {
      cases.push('x', 'invalid', 'test@example.com');
      if (state.minLength > 0) cases.push('x'.repeat(Math.min(state.minLength, 4096)), 'x'.repeat(Math.min(state.minLength-1, 4096)));
      if (state.maxLength >= 0 && state.maxLength < 4096)
        cases.push('x'.repeat(state.maxLength), 'x'.repeat(state.maxLength+1));
    }
    try {
      for (const value of new Set(cases)) await attempt(state, {kind:'value', value});
    } finally { await restore(state); }
  }
  // Explore selects in DOM order. Re-scan after each change for dependent controls.
  async function visit(done) {
    const states = await scan();
    const eligible = states.filter(s => s.visible && !s.disabled && !s.readonly);
    const select = eligible.find(s => s.tag === 'select' && !done.has(s.key));
    if (!select) {
      for (const state of eligible.filter(s => s.tag !== 'select')) await inputCases(state);
      return;
    }
    const nextDone = new Set(done).add(select.key);
    if (!select.options.some(o => !o.disabled)) { await visit(nextDone); return; }
    try {
      for (const option of select.options.filter(o => !o.disabled)) {
        await attempt(select, {kind:'option', index:option.index, value:option.value});
        await visit(nextDone);
      }
    } finally { await restore(select); }
  }
  try {
    initial = await scan();
    await visit(new Set());
  } finally {
    try {
      // Restore parents first so dependent options exist before restoring their values.
      for (const state of initial) {
        try { await restore(state); } catch (error) { errors.push(String(error.message)); }
      }
    } finally {
      await guard.evaluate(({prevent, proto, submit}) => {
        document.removeEventListener('submit', prevent, true);
        proto.submit = submit;
      });
      await guard.dispose();
      await locator.locator('[' + marker + ']').evaluateAll((els, marker) =>
        els.forEach(el => el.removeAttribute(marker)), marker);
    }
  }
  return {scope:'browser UI only', observations, errors};
}
