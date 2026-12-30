### Bilingual customer-facing slips (English + Telugu), English-first operator UI

Vajra's UI is English-only. Customer Master and Product Master carry an optional Telugu translation alongside the required English value. Customer-facing artifacts — Quotation, Credit Voucher, customer copies — render **both English and Telugu** whenever a distinct Telugu translation is present, and fall back to **English alone** when Telugu is missing (never a dangling `/` or blank gap):

- **Customer name**: `English / Telugu` (English first, Telugu second).
- **Product line names**: `Telugu / English` (Telugu first, English second).
- **Place**: Telugu-first with English fallback.

If the English and Telugu strings are identical (case-insensitive after trim), only the English string is printed. Walk-in sales have no Telugu master: the English strings stored on the Sale print as today. The End of Day Report and any other shopkeeper-facing artifact stays English. Operator UI (cart, pickers, masters) stays English. There is no bilingual print-settings UI in v2.

**Amends the earlier `English / Telugu` product-name order (and the earlier Telugu-only rule).** Printing product names as `Telugu / English` lets counter customers and shop helpers read familiar Telugu item names immediately while keeping the English master name beside it for cross-checking against books and stock. Customer names remain `English / Telugu`.

#### Consequences

- Every new Customer and Product entry has two name fields (English required, Telugu optional). A simple transliteration helper button is desirable for v2 but not a blocker; OS-level IME is acceptable interim.
- ~~Slip rendering must be tested early on the target thermal printer.~~ **Superseded by ADR-0012:** there is no thermal printer. Slips are HTML sheets that Chromium renders with the bundled Noto Sans and Noto Sans Telugu fonts, so Latin and Telugu conjuncts/matras are shaped before anything reaches the printer driver. Telugu quality no longer depends on the printer model.
- Customer names show `English / Telugu` and product names show `Telugu / English` on Quotations and Credit Vouchers when a distinct Telugu name is set, and English alone when not — layouts must wrap bilingual names gracefully without truncating either language (e.g. no `truncate` / ellipsis on voucher lines). Place uses Telugu when set and English when not.
- No Telugu UI mode in v2. If the shopkeeper later wants their own Telugu view of the app, that is a new ADR and a substantial UI investment.
