import { readFileSync } from 'node:fs';

// Keys are the exact inventory route templates. Ambiguous routes are omitted.
export const routeSections = Object.freeze({
  dispatchdata: 'Dispatch Data',
  'receiptinspection/{tx}': 'Receipt Inspection',
  oilquality: 'Oil Quality',
  'oiltreatment/{tx}': 'Oil Treatment',
  'foundation-checks/{tx}': 'Foundation Check',
  'tank-checks/{tx}': 'Tank Checks',
  'erectionlog/{tx}': 'Erection Log',
  'tpchecks/{tx}': 'T&P Checks',
  bushingtest: 'Bushing Tests',
  'precommtests/{tx}': 'Pre-Comm Tests',
  'commissioningchecklist/{tx}': 'Comm Checklist',
  'charging-clearances/{tx}': 'Charging Gate',
  dielectrictest: 'Dielectric Tests',
  pdtest: 'Partial Discharge',
  'cabletests/{tx}': 'Cable Tests',
  'handoverreport/{project}': 'Handover Rpt',
  'shifthandover/{project}': 'Shift Handover',
  riskassessment: 'Risk Assess.',
  'hotwork/{project}': 'Hot Work',
  incidents: 'Incidents',
  ptw: 'Permits (PTW)',
  attendance: 'Attendance',
  'visitors/{project}': 'Visitors',
  materials: 'Materials',
  equipment: 'Equipment',
  procurement: 'Procurement',
  'warranty/{tx}': 'Warranty'
});

// CSV permits quoted commas, escaped quotes and embedded newlines.
export function parseCsv(text) {
  text = text.replace(/^\uFEFF/, '');
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (quoted) throw Error('Unterminated CSV field');
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

export function readMatrix(path = new URL('../requirements/requirements_matrix.csv', import.meta.url)) {
  const [header, ...rows] = parseCsv(readFileSync(path, 'utf8'));
  const indexes = ['requirement_id', 'section', 'field_name'].map(k => header?.indexOf(k));
  if (indexes.some(i => i == null || i < 0)) throw Error('Missing matrix columns');
  const ids = new Set();
  return rows.filter(row => row.some(Boolean)).map(row => {
    const [id, section, field] = indexes.map(i => row[i]);
    if (!id || !/^FVS-\d{4}$/.test(id) || ids.has(id) || !section || !field)
      throw Error('Invalid matrix row or duplicate ID: ' + id);
    ids.add(id);
    return { id, section, field };
  });
}

// Only visible controls with an exact label can link. IDs and names are
// diagnostic attributes, since they are not source field names.
export function linkInventory(template, fields, matrix) {
  const section = Object.hasOwn(routeSections, template) ? routeSections[template] : null;
  const rows = section ? matrix.filter(row => row.section === section) : [];
  const labels = fields.map(f => f.visible && Array.isArray(f.labels)
    ? [...new Set(f.labels.filter(s => typeof s === 'string' && s.trim()).map(s => s.trim()))] : []);
  const counts = new Map();
  for (const list of labels) for (const label of list) counts.set(label, (counts.get(label) || 0) + 1);
  return fields.map((field, index) => {
    const observed = labels[index];
    const candidates = rows.filter(row => observed.includes(row.field));
    const unique = candidates.length === 1 && counts.get(candidates[0].field) === 1;
    return {
      index, section, field: field.id || field.name || null, labels: observed,
      requirementId: unique ? candidates[0].id : null,
      reason: !section ? 'unmapped route' : !field.visible ? 'hidden control'
        : !observed.length ? 'no label' : !candidates.length ? 'no exact match'
        : !unique ? 'ambiguous match' : 'exact unique label'
    };
  });
}

// Keep source-linked evidence compact while retaining the observed cases.
export function fieldObservations(index, fields, native, dependent) {
  const field = fields[index];
  const scalar = native.results?.find(result => result.index === index);
  const selectIndex = fields.slice(0, index).filter(f => f.tag === 'select').length;
  const key = field.id || field.name || `select[${selectIndex}]`;
  const uniqueKey = fields.filter(f => f.tag === 'select' && (f.id || f.name || '') === key).length <= 1;
  return {
    native: scalar?.observations.map(({ case: name, validity }) => ({ case: name, validity })) || [],
    options: field.tag === 'select' && uniqueKey ? (dependent.observations || [])
      .filter(item => item.field === key).map(({ option, actual, error, restoreError }) =>
        ({ option: option.value, actual: actual?.value, error, restoreError })) : []
  };
}
