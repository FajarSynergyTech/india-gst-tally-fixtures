import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { validateFixtureSet, validateGstDocument } from '../src/validate.mjs';

const fixtureSet = JSON.parse(
  readFileSync(new URL('../fixtures/sample-documents.json', import.meta.url), 'utf8'),
);
const tallyXml = readFileSync(
  new URL('../fixtures/tally-sales-voucher-sample.xml', import.meta.url),
  'utf8',
);
const zohoCsv = readFileSync(
  new URL('../fixtures/zoho-books-mapping-sample.csv', import.meta.url),
  'utf8',
);

test('all shipped GST fixtures balance to the exact paisa', () => {
  assert.deepEqual(validateFixtureSet(fixtureSet), []);
});

test('validator rejects unbalanced journal and cross-regime tax mistakes', () => {
  const intra = structuredClone(fixtureSet.documents[0]);
  intra.lines[0].igstPaisa = 100;
  assert.ok(validateGstDocument(intra).some((err) => err.includes('intra-state supply cannot carry IGST')));

  const unbalanced = structuredClone(fixtureSet.documents[1]);
  unbalanced.journalEntries[0].debitPaisa += 1;
  assert.ok(validateGstDocument(unbalanced).some((err) => err.includes('unbalanced journal')));
});

test('Tally XML and Zoho Books CSV samples match INV-2026-0001 totals', () => {
  assert.ok(tallyXml.includes('<VOUCHERNUMBER>INV-2026-0001</VOUCHERNUMBER>'));
  assert.ok(tallyXml.includes('<AMOUNT>-3540.00</AMOUNT>'));
  assert.ok(tallyXml.includes('<AMOUNT>270.00</AMOUNT>'));
  assert.ok(zohoCsv.includes('INV-2026-0001,2026-12-01,B2CS,29-Karnataka,999311,3000.00,270.00,270.00,0.00,3540.00'));
});
