function isNonNegativeSafeInt(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

/**
 * Computes tax in integer paisa using exact BigInt half-up rounding so
 * floating-point representation cannot shift odd-paisa totals.
 */
export function computeTaxPaisa(taxablePaisa, gstRateBps) {
  if (!isNonNegativeSafeInt(taxablePaisa)) {
    throw new RangeError('taxablePaisa must be a non-negative safe integer');
  }
  if (!isNonNegativeSafeInt(gstRateBps)) {
    throw new RangeError('gstRateBps must be a non-negative safe integer');
  }
  const rounded = (BigInt(taxablePaisa) * BigInt(gstRateBps) + 5000n) / 10000n;
  const result = Number(rounded);
  if (!Number.isSafeInteger(result)) {
    throw new RangeError('computed tax exceeds safe integer range');
  }
  return result;
}

/**
 * Splits computed GST tax into CGST+SGST (intra-state, max 1-paisa difference
 * on odd totals) or IGST (inter-state).
 */
export function splitGstTaxPaisa({ taxablePaisa, gstRateBps, intraState, oddPaisaTo = 'cgst' }) {
  const totalTaxPaisa = computeTaxPaisa(taxablePaisa, gstRateBps);
  if (!intraState) {
    return { cgstPaisa: 0, sgstPaisa: 0, igstPaisa: totalTaxPaisa, totalTaxPaisa };
  }
  const half = Math.floor(totalTaxPaisa / 2);
  const remainder = totalTaxPaisa % 2;
  if (oddPaisaTo === 'sgst') {
    return { cgstPaisa: half, sgstPaisa: half + remainder, igstPaisa: 0, totalTaxPaisa };
  }
  return { cgstPaisa: half + remainder, sgstPaisa: half, igstPaisa: 0, totalTaxPaisa };
}

export function validateGstDocument(doc) {
  const errors = [];
  if (!doc || typeof doc !== 'object') return ['document must be an object'];
  if (!/^(INV|CN)-\d{4}-\d{4}$/.test(doc.id ?? '')) errors.push(`invalid document id: ${doc.id}`);
  if (!['TAX_INVOICE', 'CREDIT_NOTE'].includes(doc.kind)) errors.push(`invalid kind: ${doc.kind}`);
  if (typeof doc.id === 'string' && doc.id.startsWith('INV-') && doc.kind !== 'TAX_INVOICE') {
    errors.push(`INV id must use kind TAX_INVOICE: ${doc.id}`);
  }
  if (typeof doc.id === 'string' && doc.id.startsWith('CN-') && doc.kind !== 'CREDIT_NOTE') {
    errors.push(`CN id must use kind CREDIT_NOTE: ${doc.id}`);
  }
  if (!['B2B', 'B2CS', 'CDNR'].includes(doc.bucket)) errors.push(`invalid bucket: ${doc.bucket}`);
  if (doc.currency !== 'INR') errors.push(`unsupported currency: ${doc.currency}`);
  if (
    doc.kind === 'CREDIT_NOTE' &&
    doc.originalInvoiceId !== undefined &&
    !/^INV-\d{4}-\d{4}$/.test(doc.originalInvoiceId ?? '')
  ) {
    errors.push(`invalid originalInvoiceId: ${doc.originalInvoiceId}`);
  }
  if (
    !/^\d{2}$/.test(doc.supplierStateCode ?? '') ||
    !/^\d{2}$/.test(doc.placeOfSupplyStateCode ?? '')
  ) {
    errors.push('supplierStateCode and placeOfSupplyStateCode must be 2-digit GST state codes');
  }

  const intraState = doc.supplierStateCode === doc.placeOfSupplyStateCode;
  let taxableSum = 0;
  let cgstSum = 0;
  let sgstSum = 0;
  let igstSum = 0;

  if (!Array.isArray(doc.lines) || doc.lines.length === 0) {
    errors.push('at least one line item is required');
  } else {
    for (const [idx, line] of doc.lines.entries()) {
      if (!/^\d{4,8}$/.test(line.sacOrHsn ?? '')) errors.push(`line ${idx}: invalid HSN/SAC`);
      let lineNumbersValid = true;
      for (const field of ['taxablePaisa', 'gstRateBps', 'cgstPaisa', 'sgstPaisa', 'igstPaisa']) {
        if (!isNonNegativeSafeInt(line[field])) {
          errors.push(`line ${idx}: ${field} must be integer >= 0`);
          lineNumbersValid = false;
        }
      }
      if (!lineNumbersValid) continue;

      const expectedTax = computeTaxPaisa(line.taxablePaisa, line.gstRateBps);
      if (intraState) {
        if (line.igstPaisa !== 0) errors.push(`line ${idx}: intra-state supply cannot carry IGST`);
        if (line.cgstPaisa + line.sgstPaisa !== expectedTax) {
          errors.push(
            `line ${idx}: CGST+SGST ${line.cgstPaisa + line.sgstPaisa} != expected ${expectedTax}`,
          );
        }
        if (Math.abs(line.cgstPaisa - line.sgstPaisa) > 1) {
          errors.push(`line ${idx}: CGST and SGST must split evenly`);
        }
      } else {
        if (line.cgstPaisa !== 0 || line.sgstPaisa !== 0) {
          errors.push(`line ${idx}: inter-state supply cannot carry CGST/SGST`);
        }
        if (line.igstPaisa !== expectedTax) {
          errors.push(`line ${idx}: IGST ${line.igstPaisa} != expected ${expectedTax}`);
        }
      }
      taxableSum += line.taxablePaisa;
      cgstSum += line.cgstPaisa;
      sgstSum += line.sgstPaisa;
      igstSum += line.igstPaisa;
    }
  }

  const totalSum = taxableSum + cgstSum + sgstSum + igstSum;
  if (!doc.totals || typeof doc.totals !== 'object') {
    errors.push('totals object is required');
  } else {
    if (doc.totals.taxablePaisa !== taxableSum) errors.push('totals.taxablePaisa mismatch');
    if (doc.totals.cgstPaisa !== cgstSum) errors.push('totals.cgstPaisa mismatch');
    if (doc.totals.sgstPaisa !== sgstSum) errors.push('totals.sgstPaisa mismatch');
    if (doc.totals.igstPaisa !== igstSum) errors.push('totals.igstPaisa mismatch');
    if (doc.totals.totalPaisa !== totalSum) errors.push('totals.totalPaisa mismatch');
  }

  if (!Array.isArray(doc.journalEntries) || doc.journalEntries.length < 2) {
    errors.push('at least two journal entries are required');
  } else {
    let debitSum = 0;
    let creditSum = 0;
    let journalEntriesValid = true;
    const taxNetByAccount = new Map([
      ['2210-OUTPUT-CGST', 0],
      ['2220-OUTPUT-SGST', 0],
      ['2230-OUTPUT-IGST', 0],
    ]);
    for (const [idx, entry] of doc.journalEntries.entries()) {
      if (!isNonNegativeSafeInt(entry.debitPaisa) || !isNonNegativeSafeInt(entry.creditPaisa)) {
        errors.push(`journal ${idx}: debit/credit must be integer >= 0`);
        journalEntriesValid = false;
        continue;
      }
      if (entry.debitPaisa > 0 && entry.creditPaisa > 0) {
        errors.push(`journal ${idx}: entry cannot set both debit and credit`);
      }
      if (entry.account === '1100-ACCOUNTS-RECEIVABLE') {
        if (doc.kind === 'TAX_INVOICE' && entry.creditPaisa > 0) {
          errors.push(`journal ${idx}: TAX_INVOICE receivable must be debited`);
        }
        if (doc.kind === 'CREDIT_NOTE' && entry.debitPaisa > 0) {
          errors.push(`journal ${idx}: CREDIT_NOTE receivable must be credited`);
        }
      }
      if (taxNetByAccount.has(entry.account)) {
        if (doc.kind === 'TAX_INVOICE' && entry.debitPaisa > 0) {
          errors.push(`journal ${idx}: TAX_INVOICE output GST (${entry.account}) must be credited`);
        }
        if (doc.kind === 'CREDIT_NOTE' && entry.creditPaisa > 0) {
          errors.push(`journal ${idx}: CREDIT_NOTE output GST (${entry.account}) must be debited`);
        }
        const movement =
          doc.kind === 'CREDIT_NOTE'
            ? entry.debitPaisa - entry.creditPaisa
            : entry.creditPaisa - entry.debitPaisa;
        taxNetByAccount.set(entry.account, taxNetByAccount.get(entry.account) + movement);
      }
      debitSum += entry.debitPaisa;
      creditSum += entry.creditPaisa;
    }
    if (journalEntriesValid) {
      if (debitSum !== creditSum) {
        errors.push(`unbalanced journal: debit ${debitSum} != credit ${creditSum}`);
      }
      if (debitSum !== totalSum) {
        errors.push(`journal total ${debitSum} != invoice total ${totalSum}`);
      }
      if (doc.journalEntries.some((entry) => taxNetByAccount.has(entry.account))) {
        if (taxNetByAccount.get('2210-OUTPUT-CGST') !== cgstSum) {
          errors.push(
            `journal CGST ${taxNetByAccount.get('2210-OUTPUT-CGST')} != document CGST ${cgstSum}`,
          );
        }
        if (taxNetByAccount.get('2220-OUTPUT-SGST') !== sgstSum) {
          errors.push(
            `journal SGST ${taxNetByAccount.get('2220-OUTPUT-SGST')} != document SGST ${sgstSum}`,
          );
        }
        if (taxNetByAccount.get('2230-OUTPUT-IGST') !== igstSum) {
          errors.push(
            `journal IGST ${taxNetByAccount.get('2230-OUTPUT-IGST')} != document IGST ${igstSum}`,
          );
        }
      }
    }
  }

  return errors;
}

export function validateFixtureSet(fixtureSet) {
  if (!fixtureSet || fixtureSet.schemaVersion !== 1 || !Array.isArray(fixtureSet.documents)) {
    return ['fixtureSet must specify schemaVersion: 1 and documents array'];
  }
  const errors = [];
  const docsById = new Map();
  for (const doc of fixtureSet.documents) {
    const id = doc?.id ?? 'unknown';
    if (docsById.has(id)) {
      errors.push(`${id}: duplicate document id`);
    } else {
      docsById.set(id, doc);
    }
    for (const err of validateGstDocument(doc)) {
      errors.push(`${id}: ${err}`);
    }
  }

  const reversedByInvoice = new Map();
  for (const doc of fixtureSet.documents) {
    if (doc?.kind !== 'CREDIT_NOTE' || !doc.originalInvoiceId) continue;
    const original = docsById.get(doc.originalInvoiceId);
    if (!original) continue;
    if (
      doc.supplierStateCode !== original.supplierStateCode ||
      doc.placeOfSupplyStateCode !== original.placeOfSupplyStateCode
    ) {
      errors.push(
        `${doc.id}: credit note state codes must match original invoice ${original.id}`,
      );
    }
    const prev = reversedByInvoice.get(original.id) ?? {
      taxablePaisa: 0,
      cgstPaisa: 0,
      sgstPaisa: 0,
      igstPaisa: 0,
      totalPaisa: 0,
    };
    prev.taxablePaisa += doc.totals?.taxablePaisa ?? 0;
    prev.cgstPaisa += doc.totals?.cgstPaisa ?? 0;
    prev.sgstPaisa += doc.totals?.sgstPaisa ?? 0;
    prev.igstPaisa += doc.totals?.igstPaisa ?? 0;
    prev.totalPaisa += doc.totals?.totalPaisa ?? 0;
    reversedByInvoice.set(original.id, prev);
  }

  for (const [invoiceId, reversed] of reversedByInvoice.entries()) {
    const original = docsById.get(invoiceId);
    if (!original?.totals) continue;
    for (const field of ['taxablePaisa', 'cgstPaisa', 'sgstPaisa', 'igstPaisa', 'totalPaisa']) {
      if (reversed[field] > original.totals[field]) {
        errors.push(
          `${invoiceId}: cumulative credit notes ${field} ${reversed[field]} exceeds original ${original.totals[field]}`,
        );
      }
    }
  }

  return errors;
}
