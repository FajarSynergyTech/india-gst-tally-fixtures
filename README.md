# india-gst-tally-fixtures

Synthetic, balanced Indian GST/HSN/SAC invoice, credit-note, Tally XML voucher, and Zoho Books CSV mapping fixtures with a zero-dependency integer-paisa double-entry validator.

Maintained by [Fajar Synergy Tech](https://fajarsynergytech.com) under the MIT License.

> **Notice:** These are synthetic reference fixtures for software verification and accountant mapping checks. They are not tax or legal advice; always verify live GST filing rules and HSN/SAC classifications with a Chartered Accountant.

## What is included

- `fixtures/sample-documents.json`: Intra-state B2CS (`CGST + SGST`), inter-state B2B (`IGST` + exempt good), and credit note (`CDNR`) with balanced integer-paisa journal lines.
- `fixtures/tally-sales-voucher-sample.xml`: Sample Tally Sales voucher XML matching `INV-2026-0001`.
- `fixtures/zoho-books-mapping-sample.csv`: Sample tabular mapping matching the JSON fixtures.
- `src/validate.mjs`: Validates GST regime separation (`CGST+SGST` vs `IGST`), rounding, totals, and `sum(debit) === sum(credit)`.

## Testing

```bash
npm test
```

## License

MIT
