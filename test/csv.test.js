const test = require('node:test');
const assert = require('node:assert/strict');
const csvCell = require('../public/csv');

test('quotes and escapes CSV values', () => {
  assert.equal(csvCell('Cafe "Le Soleil"'), '"Cafe ""Le Soleil"""');
});

test('prefixes spreadsheet formula-like cells with a literal apostrophe', () => {
  for (const value of ['=1+1', '+SUM(A1:A2)', '-2+3', '@HYPERLINK("x")', ' \t=2+2']) {
    assert.equal(csvCell(value)[1], "'");
  }
});

test('leaves ordinary values intact and represents empty values', () => {
  assert.equal(csvCell('Lomé'), '"Lomé"');
  assert.equal(csvCell(null), '""');
});
