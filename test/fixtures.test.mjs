import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  computeTaxPaisa,
  splitGstTaxPaisa,
  validateFixtureSet,
  validateGstDocument,
} from '../src/validate.mjs';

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

function parseInrToPaisa(value) {
  const negative = value.startsWith('-');
  const abs = negative ? value.slice(1) : value;
  const [rupees, paisa = '00'] = abs.split('.');
  const total = Number.parseInt(rupees, 10) * 100 + Number.parseInt(paisa.padEnd(2, '0'), 10);
  return negative ? -total : total;
}

test('all shipped GST fixtures balance to the exact paisa', () => {
  assert.deepEqual(validateFixtureSet(fixtureSet), []);
});

test('integer-paisa half-up rounding and odd-paisa CGST/SGST split stay exact', () => {
  assert.equal(computeTaxPaisa(1005, 1000), 101); // 100.5 -> 101 half-up
  assert.equal(computeTaxPaisa(1005, 1800), 181); // 180.9 -> 181 odd paisa
  assert.equal(computeTaxPaisa(10, 500), 1); // 0.5 -> 1 paisa

  const oddSplit = splitGstTaxPaisa({ taxablePaisa: 1005, gstRateBps: 1800, intraState: true });
  assert.deepEqual(oddSplit, { cgstPaisa: 91, sgstPaisa: 90, igstPaisa: 0, totalTaxPaisa: 181 });
  assert.equal(Math.abs(oddSplit.cgstPaisa - oddSplit.sgstPaisa), 1);

  const oddSplitSgst = splitGstTaxPaisa({
    taxablePaisa: 1005,
    gstRateBps: 1800,
    intraState: true,
    oddPaisaTo: 'sgst',
  });
  assert.deepEqual(oddSplitSgst, {
    cgstPaisa: 90,
    sgstPaisa: 91,
    igstPaisa: 0,
    totalTaxPaisa: 181,
  });

  const singlePaisaSplit = splitGstTaxPaisa({
    taxablePaisa: 10,
    gstRateBps: 500,
    intraState: true,
  });
  assert.deepEqual(singlePaisaSplit, {
    cgstPaisa: 1,
    sgstPaisa: 0,
    igstPaisa: 0,
    totalTaxPaisa: 1,
  });

  const interState = splitGstTaxPaisa({ taxablePaisa: 1005, gstRateBps: 1800, intraState: false });
  assert.deepEqual(interState, { cgstPaisa: 0, sgstPaisa: 0, igstPaisa: 181, totalTaxPaisa: 181 });

  const oddDoc = {
    id: 'INV-2026-0099',
    kind: 'TAX_INVOICE',
    bucket: 'B2CS',
    date: '2026-12-20',
    placeOfSupplyStateCode: '29',
    supplierStateCode: '29',
    currency: 'INR',
    lines: [
      {
        description: 'Odd-paisa service sample (SAC 999311)',
        sacOrHsn: '999311',
        quantity: 1,
        taxablePaisa: 1005,
        gstRateBps: 1800,
        cgstPaisa: 91,
        sgstPaisa: 90,
        igstPaisa: 0,
      },
    ],
    totals: { taxablePaisa: 1005, cgstPaisa: 91, sgstPaisa: 90, igstPaisa: 0, totalPaisa: 1186 },
    journalEntries: [
      { account: '1100-ACCOUNTS-RECEIVABLE', debitPaisa: 1186, creditPaisa: 0 },
      { account: '4000-SERVICE-REVENUE', debitPaisa: 0, creditPaisa: 1005 },
      { account: '2210-OUTPUT-CGST', debitPaisa: 0, creditPaisa: 91 },
      { account: '2220-OUTPUT-SGST', debitPaisa: 0, creditPaisa: 90 },
    ],
  };
  assert.deepEqual(validateGstDocument(oddDoc), []);

  // Rejects uneven split with 2-paisa gap even when sum matches expected total tax.
  const skewedSplit = structuredClone(oddDoc);
  skewedSplit.lines[0].cgstPaisa = 92;
  skewedSplit.lines[0].sgstPaisa = 89;
  skewedSplit.totals.cgstPaisa = 92;
  skewedSplit.totals.sgstPaisa = 89;
  skewedSplit.journalEntries[2].creditPaisa = 92;
  skewedSplit.journalEntries[3].creditPaisa = 89;
  assert.ok(
    validateGstDocument(skewedSplit).some((err) => err.includes('CGST and SGST must split evenly')),
  );
});

test('credit-note reversal parity nets taxable value and GST output liability accurately', () => {
  const inv1 = fixtureSet.documents.find((d) => d.id === 'INV-2026-0001');
  const cn1 = fixtureSet.documents.find((d) => d.id === 'CN-2026-0001');
  assert.equal(inv1.totals.taxablePaisa - cn1.totals.taxablePaisa, 200000);
  assert.equal(inv1.totals.cgstPaisa - cn1.totals.cgstPaisa, 18000);
  assert.equal(inv1.totals.sgstPaisa - cn1.totals.sgstPaisa, 18000);
  assert.equal(inv1.totals.totalPaisa - cn1.totals.totalPaisa, 236000);

  // Full inter-state IGST reversal nets to zero
  const inv2 = fixtureSet.documents.find((d) => d.id === 'INV-2026-0002');
  const fullInterStateCn = {
    id: 'CN-2026-0002',
    kind: 'CREDIT_NOTE',
    bucket: 'CDNR',
    originalInvoiceId: inv2.id,
    date: '2026-12-18',
    placeOfSupplyStateCode: inv2.placeOfSupplyStateCode,
    supplierStateCode: inv2.supplierStateCode,
    currency: 'INR',
    lines: structuredClone(inv2.lines),
    totals: structuredClone(inv2.totals),
    journalEntries: [
      { account: '4090-SALES-RETURNS', debitPaisa: 1250000, creditPaisa: 0 },
      { account: '2230-OUTPUT-IGST', debitPaisa: 180000, creditPaisa: 0 },
      { account: '1100-ACCOUNTS-RECEIVABLE', debitPaisa: 0, creditPaisa: 1430000 },
    ],
  };
  assert.deepEqual(
    validateFixtureSet({ schemaVersion: 1, documents: [...fixtureSet.documents, fullInterStateCn] }),
    [],
  );

  // Rejects over-reversal and state-code mismatch against original invoice
  const overReversal = structuredClone(cn1);
  overReversal.id = 'CN-2026-0003';
  overReversal.lines[0].taxablePaisa = 250000;
  overReversal.lines[0].cgstPaisa = 22500;
  overReversal.lines[0].sgstPaisa = 22500;
  overReversal.totals = {
    taxablePaisa: 250000,
    cgstPaisa: 22500,
    sgstPaisa: 22500,
    igstPaisa: 0,
    totalPaisa: 295000,
  };
  overReversal.journalEntries = [
    { account: '4090-SALES-RETURNS', debitPaisa: 250000, creditPaisa: 0 },
    { account: '2210-OUTPUT-CGST', debitPaisa: 22500, creditPaisa: 0 },
    { account: '2220-OUTPUT-SGST', debitPaisa: 22500, creditPaisa: 0 },
    { account: '1100-ACCOUNTS-RECEIVABLE', debitPaisa: 0, creditPaisa: 295000 },
  ];
  assert.ok(
    validateFixtureSet({ schemaVersion: 1, documents: [...fixtureSet.documents, overReversal] }).some(
      (err) => err.includes('exceeds original'),
    ),
  );

  const wrongRegime = structuredClone(fullInterStateCn);
  wrongRegime.placeOfSupplyStateCode = '29';
  assert.ok(
    validateFixtureSet({ schemaVersion: 1, documents: [inv2, wrongRegime] }).some((err) =>
      err.includes('state codes must match original invoice'),
    ),
  );
});

test('validator rejects unbalanced journal, wrong polarity, non-integer inputs, duplicates, and cross-regime tax mistakes', () => {
  const intra = structuredClone(fixtureSet.documents[0]);
  intra.lines[0].igstPaisa = 100;
  assert.ok(
    validateGstDocument(intra).some((err) => err.includes('intra-state supply cannot carry IGST')),
  );

  const unbalanced = structuredClone(fixtureSet.documents[1]);
  unbalanced.journalEntries[0].debitPaisa += 1;
  assert.ok(validateGstDocument(unbalanced).some((err) => err.includes('unbalanced journal')));

  const nonInt = structuredClone(fixtureSet.documents[0]);
  nonInt.lines[0].taxablePaisa = 3000.5;
  const nonIntErrors = validateGstDocument(nonInt);
  assert.ok(nonIntErrors.some((err) => err.includes('taxablePaisa must be integer >= 0')));
  assert.ok(!nonIntErrors.some((err) => err.includes('NaN')));

  const badPolarity = structuredClone(fixtureSet.documents[2]);
  badPolarity.journalEntries = [
    { account: '1100-ACCOUNTS-RECEIVABLE', debitPaisa: 118000, creditPaisa: 0 },
    { account: '4090-SALES-RETURNS', debitPaisa: 0, creditPaisa: 100000 },
    { account: '2210-OUTPUT-CGST', debitPaisa: 0, creditPaisa: 9000 },
    { account: '2220-OUTPUT-SGST', debitPaisa: 0, creditPaisa: 9000 },
  ];
  assert.ok(
    validateGstDocument(badPolarity).some((err) =>
      err.includes('CREDIT_NOTE receivable must be credited'),
    ),
  );

  const swappedTax = structuredClone(fixtureSet.documents[0]);
  swappedTax.journalEntries[2].creditPaisa = 26000;
  swappedTax.journalEntries[3].creditPaisa = 28000;
  assert.ok(validateGstDocument(swappedTax).some((err) => err.includes('journal CGST')));

  const wrongPrefix = structuredClone(fixtureSet.documents[0]);
  wrongPrefix.id = 'CN-2026-0090';
  assert.ok(
    validateGstDocument(wrongPrefix).some((err) => err.includes('CN id must use kind CREDIT_NOTE')),
  );

  assert.ok(
    validateFixtureSet({
      schemaVersion: 1,
      documents: [fixtureSet.documents[0], fixtureSet.documents[0]],
    }).some((err) => err.includes('duplicate document id')),
  );
});

test('Tally XML parses balanced voucher entries matching INV-2026-0001 to the paisa', () => {
  const voucherNumber = /<VOUCHERNUMBER>([^<]+)<\/VOUCHERNUMBER>/.exec(tallyXml)?.[1];
  assert.equal(voucherNumber, 'INV-2026-0001');

  const entries = [...tallyXml.matchAll(/<ALLLEDGERENTRIES\.LIST>([\s\S]*?)<\/ALLLEDGERENTRIES\.LIST>/g)].map(
    (match) => {
      const block = match[1];
      return {
        ledgerName: /<LEDGERNAME>([^<]+)<\/LEDGERNAME>/.exec(block)?.[1],
        isDeemedPositive: /<ISDEEMEDPOSITIVE>([^<]+)<\/ISDEEMEDPOSITIVE>/.exec(block)?.[1],
        amountPaisa: parseInrToPaisa(/<AMOUNT>([^<]+)<\/AMOUNT>/.exec(block)?.[1] ?? '0'),
      };
    },
  );
  assert.equal(entries.length, 4);
  // Tally Prime Sales voucher convention: debit entries are negative (ISDEEMEDPOSITIVE=Yes).
  assert.equal(
    entries.reduce((sum, entry) => sum + entry.amountPaisa, 0),
    0,
  );

  const inv = fixtureSet.documents.find((d) => d.id === voucherNumber);
  const byLedger = new Map(entries.map((entry) => [entry.ledgerName, entry]));
  assert.equal(byLedger.get('Walk-in Retail Customer').isDeemedPositive, 'Yes');
  assert.equal(byLedger.get('Walk-in Retail Customer').amountPaisa, -inv.totals.totalPaisa);
  assert.equal(byLedger.get('Service Revenue').amountPaisa, inv.totals.taxablePaisa);
  assert.equal(byLedger.get('Output CGST').amountPaisa, inv.totals.cgstPaisa);
  assert.equal(byLedger.get('Output SGST').amountPaisa, inv.totals.sgstPaisa);
});

test('Zoho Books CSV mapping matches all JSON documents including credit-note signs', () => {
  const rows = zohoCsv
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .map((line) => {
      const [id, date, bucket, pos, hsn, taxable, cgst, sgst, igst, total] = line.split(',');
      return {
        id,
        date,
        bucket,
        stateCode: pos.split('-')[0],
        hsn,
        taxablePaisa: parseInrToPaisa(taxable),
        cgstPaisa: parseInrToPaisa(cgst),
        sgstPaisa: parseInrToPaisa(sgst),
        igstPaisa: parseInrToPaisa(igst),
        totalPaisa: parseInrToPaisa(total),
      };
    });

  const totalsById = new Map();
  for (const row of rows) {
    assert.equal(
      row.taxablePaisa + row.cgstPaisa + row.sgstPaisa + row.igstPaisa,
      row.totalPaisa,
    );
    const prev = totalsById.get(row.id) ?? {
      date: row.date,
      bucket: row.bucket,
      stateCode: row.stateCode,
      taxablePaisa: 0,
      cgstPaisa: 0,
      sgstPaisa: 0,
      igstPaisa: 0,
      totalPaisa: 0,
    };
    prev.taxablePaisa += row.taxablePaisa;
    prev.cgstPaisa += row.cgstPaisa;
    prev.sgstPaisa += row.sgstPaisa;
    prev.igstPaisa += row.igstPaisa;
    prev.totalPaisa += row.totalPaisa;
    totalsById.set(row.id, prev);
  }

  for (const doc of fixtureSet.documents) {
    const sign = doc.kind === 'CREDIT_NOTE' ? -1 : 1;
    const signed = (value) => (value === 0 ? 0 : sign * value);
    const mapped = totalsById.get(doc.id);
    assert.ok(mapped, `missing Zoho CSV rows for ${doc.id}`);
    assert.equal(mapped.date, doc.date);
    assert.equal(mapped.bucket, doc.bucket);
    assert.equal(mapped.stateCode, doc.placeOfSupplyStateCode);
    assert.equal(mapped.taxablePaisa, signed(doc.totals.taxablePaisa));
    assert.equal(mapped.cgstPaisa, signed(doc.totals.cgstPaisa));
    assert.equal(mapped.sgstPaisa, signed(doc.totals.sgstPaisa));
    assert.equal(mapped.igstPaisa, signed(doc.totals.igstPaisa));
    assert.equal(mapped.totalPaisa, signed(doc.totals.totalPaisa));
  }
});
