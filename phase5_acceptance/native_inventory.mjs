// Browser-native observations only. No live controls, listeners or submissions are used.
export async function probeNativeInventory(samplePage, fields) {
  if (!Array.isArray(fields)) throw new TypeError('fields must be an array');
  return samplePage.evaluate(fields => {
    const doc = document.implementation.createHTMLDocument('Native constraint probe');
    const flags = ['valid','valueMissing','typeMismatch','patternMismatch','tooLong','tooShort',
      'rangeUnderflow','rangeOverflow','stepMismatch','badInput','customError'];
    const types = new Set(['text','search','email','url','tel','number','range','date',
      'datetime-local','time','month','week','color']);
    const limit = 256;
    const huge = '9'.repeat(512);
    const results = [];
    const skipped = [];
    const read = el => ({
      value: el.value.slice(0, limit),
      valueLength: el.value.length,
      valueTruncated: el.value.length > limit,
      willValidate: el.willValidate,
      validity: Object.fromEntries(flags.map(k => [k, el.validity[k]]))
    });
    fields.forEach((field, index) => {
      const identity = { index, id: field.id || '', name: field.name || '',
        tag: field.tag, type: field.type };
      const tag = field.tag?.toLowerCase();
      const type = (field.type || '').toLowerCase();
      if (!field.visible || field.disabled || field.readonly ||
          !(tag === 'textarea' || (tag === 'input' && types.has(type)))) {
        skipped.push({ ...identity, reason: 'Not a visible editable supported scalar control' });
        return;
      }
      const el = doc.createElement(tag);
      if (tag === 'input') el.type = type;
      for (const key of ['min','max','step','pattern']) {
        if (typeof field[key] === 'string' && field[key] !== '') el.setAttribute(key, field[key]);
      }
      for (const [key, attr] of [['minLength','minlength'],['maxLength','maxlength']]) {
        if (Number.isInteger(field[key]) && field[key] >= 0) el.setAttribute(attr, String(field[key]));
      }
      el.required = !!field.required;
      if (tag === 'input') el.multiple = !!field.multiple;
      doc.body.append(el);
      const cases = [
        ['empty',''], ['whitespace','   '], ['negative','-1'], ['zero','0'],
        ['huge',huge], ['invalid-date','2024-02-30'], ['invalid','invalid'],
        ['html','<b>probe</b>'], ['sql',"' OR '1'='1"],
        ['text','sample'], ['email','probe@example.com']
      ];
      const dates = {date:'2024-02-29','datetime-local':'2024-02-29T12:00',
        time:'12:00',month:'2024-02',week:'2024-W09'};
      if (dates[type]) cases.push(['valid-date',dates[type]]);
      for (const key of ['min','max']) {
        if (typeof field[key] !== 'string' || !field[key]) continue;
        cases.push([key,field[key]]);
        const n = Number(field[key]);
        if (['number','range'].includes(type) && Number.isFinite(n)) {
          const step = Number(field.step) > 0 && Number.isFinite(Number(field.step)) ? Number(field.step) : 1;
          cases.push([key === 'min' ? 'below-min' : 'above-max',
            String(n + (key === 'min' ? -step : step))]);
        }
      }
      for (const [key, delta] of [['minLength',-1],['maxLength',1]]) {
        const n = field[key];
        if (Number.isInteger(n) && n >= 0) {
          const length = Math.max(0, n + delta);
          cases.push([key + '-boundary', 'x'.repeat(Math.min(length, 4096))]);
        }
      }
      const observations = cases.map(([caseName, value]) => {
        el.value = value;
        return { case: caseName, attempted: value.slice(0, limit),
          attemptedLength: value.length, attemptedTruncated: value.length > limit, ...read(el) };
      });
      results.push({ ...identity, observations });
      el.remove();
    });
    return {
      scope: 'Isolated native property assignment only; no application or server acceptance tested',
      limits: { valuePreview: limit, hugeDigits: 512, lengthBoundaryCharacters: 4096,
        notes: [
          'Programmatic assignment may sanitize values and does not simulate user typing; length validity may differ from user edits.',
          'Only inventory-provided constraints are copied. Custom validity, value attributes, scripts and server rules are not copied.',
          'Boundary strings are capped at 4096 characters; numeric boundaries use floating-point arithmetic.',
          'Range and color inputs may normalize empty or invalid values.'
        ] },
      results, skipped
    };
  }, fields);
}
