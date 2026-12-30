# india-gst-tally-fixtures

Synthetic, balanced Indian GST/HSN/SAC invoice, credit-note, Tally XML voucher, and Zoho Books CSV mapping fixtures with a zero-dependency integer-paisa double-entry validator.

Maintained by [Fajar Synergy Tech](https://fajarsynergytech.com) under the MIT License.

> **Notice:** These are synthetic reference fixtures for software verification and accountant mapping checks. They are not tax or legal advice; always verify live GST filing rules and HSN/SAC classifications with a Chartered Accountant.

## What is included

- `fixtures/sample-documents.json`: Intra-state B2CS (`CGST + SGST`), inter-state B2B (`IGST` + exempt good), and credit note (`CDNR`) with balanced integer-paisa journal lines.
- `fixtures/tally-sales-voucher-sample.xml`: Sample Tally Sales voucher XML matching `INV-2026-0001`.
- `fixtures/zoho-books-mapping-sample.csv`: Sample tabular mapping matching the JSON fixtures.
- `src/validate.mjs`: Validates GST regime separation (`CGST+SGST` vs `IGST`), exact `BigInt` half-up integer-paisa rounding, odd-paisa 1-paisa split tolerance, credit-note reversal polarity/caps, totals, and `sum(debit) === sum(credit)`.

## Conventions

- **Integer paisa:** All monetary arithmetic avoids floating-point math; tax rounding uses half-up integer arithmetic (`computeTaxPaisa`) and odd-paisa intra-state tax splits assign the extra 1 paisa deterministically (`splitGstTaxPaisa`).
- **Tally Prime XML sign convention:** Debit ledger entries (`<ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>`) carry negative `<AMOUNT>` values; credit entries (`No`) carry positive values so the voucher sums to `0.00`.
- **Credit notes (`CDNR`):** Reversals credit Accounts Receivable (`1100-ACCOUNTS-RECEIVABLE`), debit output GST accounts (`2210`/`2220`/`2230`), match the original invoice's state codes, and appear with negative amounts in tabular CSV exports.

## Testing

```bash
npm test
```

## License

MIT
