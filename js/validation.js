import { RULE_CATALOGUE, FIELD_REQUIREMENTS, CATALOGUE_VERSION } from './validation-catalogue.js';

export { CATALOGUE_VERSION, FIELD_REQUIREMENTS, RULE_CATALOGUE };

const RULES = new Map(RULE_CATALOGUE.map((rule) => [rule.rule_id, rule]));

function numeric(value) {
  if ((typeof value !== 'number' && typeof value !== 'string') || (typeof value === 'string' && !value.trim())) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function textLength(value, min, max) {
  const text = String(value ?? '').trim();
  if (text.length < min || text.length > max || !text) return false;
  return text;
}

export function ruleById(ruleId) {
  return RULES.get(ruleId) || null;
}

export function validateByRule(ruleId, value, { required = false } = {}) {
  const rule = ruleById(ruleId);
  if (!rule) return { errors: [`Unknown catalogue rule: ${ruleId}`], warnings: [] };
  const errors = [];
  const warnings = [];
  const empty = value === null || value === undefined || (typeof value === 'string' && !value.trim());
  if (empty && !required && (value == null || value === '' || ruleId === 'TEXT_LONG')) {
    return { errors, warnings, rule, catalogueVersion: CATALOGUE_VERSION };
  }
  if (required && empty) {
    errors.push('A value is required.');
    return { errors, warnings, rule, catalogueVersion: CATALOGUE_VERSION };
  }

  if (ruleId === 'TEXT_NAME') {
    if (!textLength(value, 2, 150)) errors.push('Enter 2–150 characters and preserve internal spaces.');
  } else if (ruleId === 'TEXT_LONG') {
    if (String(value).length > 2000) errors.push('Enter no more than 2,000 characters.');
  } else if (ruleId === 'CODE') {
    if (!/^[A-Za-z0-9][A-Za-z0-9/_-]{1,49}$/.test(String(value).trim())) errors.push('Use 2–50 letters, numbers, /, _, or - and trim only the ends.');
  } else if (ruleId === 'EMAIL') {
    if (String(value).length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value).trim())) errors.push('Enter a valid email address.');
  } else if (ruleId === 'PHONE_IN') {
    if (!/^(?:\+91)?[6-9]\d{9}$/.test(String(value).replace(/[\s-]/g, ''))) errors.push('Enter a valid Indian mobile number.');
  } else if (ruleId === 'DATE_ACTUAL') {
    const date = new Date(`${String(value).trim()}T00:00:00Z`);
    const today = new Date();
    if (Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== String(value).trim()) errors.push('Enter a real calendar date as YYYY-MM-DD.');
    else if (date > new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + 1))) errors.push('Actual dates cannot be in the future.');
    else if (date.getUTCFullYear() < 1950) errors.push('Asset dates cannot be before 1950.');
  } else if (['NUM_NONNEG', 'NUMBER_NONNEGATIVE', 'NUM_POSITIVE'].includes(ruleId)) {
    const number = numeric(value);
    if (number === null || (ruleId === 'NUM_POSITIVE' ? number <= 0 : number < 0)) errors.push('Enter a finite non-negative number.');
  } else if (ruleId === 'HUMIDITY') {
    const number = numeric(value);
    if (number === null || number < 0 || number > 100) errors.push('Enter humidity from 0 to 100 %.');
    else if (number > 80) warnings.push('Humidity is above the typical internal-inspection alert threshold.');
  } else if (ruleId === 'PF') {
    const number = numeric(value);
    if (number === null || number < 0 || number > 1) errors.push('Enter power factor from 0 to 1.');
  } else if (ruleId === 'DERIVED_CALC') {
    errors.push('Derived fields are read-only and cannot be entered.');
  }
  return { errors, warnings, rule, catalogueVersion: CATALOGUE_VERSION };
}
