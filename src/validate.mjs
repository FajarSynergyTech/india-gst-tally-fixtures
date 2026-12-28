function isNonNegativeSafeInt(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

export function validateGstDocument(doc) {
  const errors = [];
  if (!doc || typeof doc !== 'object') return ['document must be an object'];
  if (!/^(INV|CN)-\d{4}-\d{4}$/.test(doc.id ?? '')) errors.push(`invalid document id: ${doc.id}`);
  if (!['TAX_INVOICE', 'CREDIT_NOTE'].includes(doc.kind)) errors.push(`invalid kind: ${doc.kind}`);
  if (!['B2B', 'B2CS', 'CDNR'].includes(doc.bucket)) errors.push(`invalid bucket: ${doc.bucket}`);
  if (doc.currency !== 'INR') errors.push(`unsupported currency: ${doc.currency}`);
  if (!/^\d{2}$/.test(doc.supplierStateCode ?? '') || !/^\d{2}$/.test(doc.placeOfSupplyStateCode ?? '')) {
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
      for (const field of ['taxablePaisa', 'gstRateBps', 'cgstPaisa', 'sgstPaisa', 'igstPaisa']) {
        if (!isNonNegativeSafeInt(line[field])) errors.push(`line ${idx}: ${field} must be integer >= 0`);
      }
      const expectedTax = Math.round((line.taxablePaisa * line.gstRateBps) / 10000);
      if (intraState) {
        if (line.igstPaisa !== 0) errors.push(`line ${idx}: intra-state supply cannot carry IGST`);
        if (line.cgstPaisa + line.sgstPaisa !== expectedTax) {
          errors.push(`line ${idx}: CGST+SGST ${line.cgstPaisa + line.sgstPaisa} != expected ${expectedTax}`);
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
    for (const [idx, entry] of doc.journalEntries.entries()) {
      if (!isNonNegativeSafeInt(entry.debitPaisa) || !isNonNegativeSafeInt(entry.creditPaisa)) {
        errors.push(`journal ${idx}: debit/credit must be integer >= 0`);
      }
      if (entry.debitPaisa > 0 && entry.creditPaisa > 0) {
        errors.push(`journal ${idx}: entry cannot set both debit and credit`);
      }
      debitSum += entry.debitPaisa;
      creditSum += entry.creditPaisa;
    }
    if (debitSum !== creditSum) errors.push(`unbalanced journal: debit ${debitSum} != credit ${creditSum}`);
    if (debitSum !== totalSum) errors.push(`journal total ${debitSum} != invoice total ${totalSum}`);
  }

  return errors;
}

export function validateFixtureSet(fixtureSet) {
  if (!fixtureSet || fixtureSet.schemaVersion !== 1 || !Array.isArray(fixtureSet.documents)) {
    return ['fixtureSet must specify schemaVersion: 1 and documents array'];
  }
  const errors = [];
  for (const doc of fixtureSet.documents) {
    for (const err of validateGstDocument(doc)) {
      errors.push(`${doc?.id ?? 'unknown'}: ${err}`);
    }
  }
  return errors;
}
