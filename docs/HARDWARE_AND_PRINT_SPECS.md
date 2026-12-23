# Hardware & Print Specification (Test Defaults — Confirm Before UAT)

## 1. Supported Printers & Browser Setup
All printing uses standard HTML/CSS `@media print` layouts inside Chrome / Edge (no local driver plugin required, per SOW Section 4):
- Disable **Headers & Footers** and set **Margins = None / Minimum** in Chrome print dialog.
- Configure paper size per preset below.

## 2. Print Templates & Dimensions

| Document | Format | Size / Page Rule | Mandatory Fields |
|---|---|---|---|
| POS Receipt (default) | 80 mm Thermal Roll | `@page { size: 80mm auto; margin: 2mm; }`, printable width `72mm` | Company name, branch/counter, GSTIN, FSSAI no., invoice no. (`TR/ST/SN`), date/time, cashier, item/qty/rate/HSN/tax, CGST/SGST or IGST split, total, payment breakdown, change, "Thank you" |
| POS / Catering Tax Invoice | A4 Portrait | `@page { size: A4 portrait; margin: 10mm; }` | Full GST Tax Invoice header, buyer name/address/GSTIN, place of supply, HSN/SAC (`996334` for Catering), CGST/SGST/IGST table, advance adjusted (for Catering), net payable, amount in words, signature block |
| Catering Advance Receipt | A4 / A5 | `@page { size: A5 landscape; margin: 8mm; }` | Receipt no., booking ref., customer, event date/venue/plates, advance paid, payment mode & ref., balance due |
| Delivery Challan (Transfers) | A4 Portrait | `@page { size: A4 portrait; margin: 10mm; }` | Challan no., from (Central Kitchen) → to (branch), vehicle no., driver name/phone, departure time, start km, batch items & qty, shortage/damage receipt sign-off |
| Barcode Labels — Sheet | A4 Sheet (24/page) | `3 × 8` grid (`70mm × 37mm` or standard Avery L7160 `63.5mm × 38.1mm`) | Code-128 barcode, brand, item name, pack size, MRP, batch no., mfg date, best-before date, FSSAI no. |
| Barcode Labels — Roll | Thermal Label Roll | `@page { size: 50mm 25mm; margin: 1mm; }` | Compact Code-128 barcode (`height: ~9mm`), brand/item, pack size, MRP, batch, mfg/BB dates, FSSAI no. |

## 3. Code-128 Barcode Format (Test Default)
- Use **`JsBarcode`** (`CODE128`) rendering crisp inline **SVG** (never blurry raster images).
- **Item-level barcode** (existing seeded products): `890100100001` (EAN/internal code).
- **Batch-level barcode** (new production/purchase batches): `RP{PRODUCT_SHORT}{YYMMDD}{SEQ}` (max 16 alphanumeric chars so it scans reliably on a `50 × 25 mm` label).
- Lookup priority on scan:
  1. Exact match in `inventory_batches.barcode` → returns product + batch + MRP + best-before.
  2. Fallback match in `products.barcode` or `products.product_code` → returns product (FIFO/FEFO batch).

## 4. Barcode Scanner Expectations
- Any standard **USB or Bluetooth HID keyboard-wedge scanner** works out of the box.
- Configure scanner suffix to **Enter / CR** (`\r`).
- Keep barcode input focused on POS Billing and Stock Transfer Dispatch screens so rapid scans add items immediately.

## 5. Questions to Confirm With Client Before UAT
- Exact label printer model (e.g., TSC TE244 / Zebra ZD230 / Xprinter) & roll DPI (203 vs 300).
- Whether A4 24-label sheets use **63.5 × 38.1 mm** or **70 × 37 mm** die-cut stickers.
- Exact 80 mm thermal printer model & auto-cut setting.
