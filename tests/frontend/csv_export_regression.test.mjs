import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const context = {};
const source = readFileSync(new URL('./js/utils.js', new URL('../../', import.meta.url)), 'utf8');
runInNewContext(source + '\nthis.csvText = ExportUtils.csvText;', context);
const { csvText } = context;

test('escapes commas, quotes and line breaks with CRLF row separators', () => {
  assert.equal(
    csvText([{ a: 'one,two', b: 'say "hi"', c: 'a\nb\rc' }], ['a', 'b', 'c']),
    'a,b,c\r\n"one,two","say ""hi""","a\nb\rc"'
  );
});

test('neutralizes formula prefixes, including leading whitespace', () => {
  const values = ['=1+1', '+SUM(A1)', '-cmd', '@SUM(A1)', '  =1', '\t+cmd', '\r=1', '\n@x', '\u00a0=1'];
  const expected = ["'=1+1", "'+SUM(A1)", "'-cmd", "'@SUM(A1)", "'  =1", "'\t+cmd", "'\r=1", "'\n@x", "'\u00a0=1"];
  for (let i = 0; i < values.length; i++) {
    const escaped = /[,"\r\n]/.test(expected[i]) ? '"' + expected[i] + '"' : expected[i];
    assert.equal(csvText([{ value: values[i] }], ['value']), 'value\r\n' + escaped, JSON.stringify(values[i]));
  }
});

test('neutralizes leading tab and line breaks even without a formula', () => {
  assert.equal(csvText([{ v: '\ttext' }, { v: '\ntext' }, { v: '\rtext' }], ['v']),
    'v\r\n\'\ttext\r\n"\'\ntext"\r\n"\'\rtext"');
});

test('preserves numbers and numeric strings, including signed values', () => {
  const values = [-12, 0, 3.5, '-12', '+3.5', '  -2.5 ', '-1e3'];
  for (const v of values) {
    assert.equal(csvText([{ v }], ['v']), 'v\r\n' + String(v), String(v));
  }
});

test('escapes and neutralizes headers using the same rules as cells', () => {
  const headers = ['=SUM(A1)', '  @name', 'a,"b"'];
  assert.equal(csvText([{ '=SUM(A1)': 'ok', '  @name': 2, 'a,"b"': null }], headers),
    '\'=SUM(A1),\'  @name,"a,""b"""\r\nok,2,');
});

test('keeps ordinary text unchanged and renders missing values as empty cells', () => {
  assert.equal(csvText([{ a: '  text', b: null }, { a: '', b: undefined }], ['a', 'b', 'c']),
    'a,b,c\r\n  text,,\r\n,,');
  assert.equal(csvText([], ['a', 'b']), 'a,b');
});
