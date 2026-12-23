# GST & Reports Module + Modules 1–4 SOW Gap Closure

## 1. Database Migration & Seed
- **Migration:** `database/migrations/012_gst_reports_and_gap_closure.sql`
  - New tables: `contra_vouchers`, `customer_payments`
  - Extended: `sales_returns` (CGST/SGST/IGST/supply_type/place_of_supply), `sales_invoices` (`place_of_supply_code`, `series_prefix`, `financial_year`, `sac_code`), `pos_sessions` (`reopened_by`, `reopened_at`, `reopen_reason`)
  - Backfilled legacy intra-state CGST/SGST splits, HSN/SAC codes, and Catering `SAC 996334` without deleting any records.
  - Added reporting indexes for date, branch, customer, FY/series, HSN/SAC.
- **Seed:** `database/seeds/008_gst_reports_seed.sql`
  - Permissions & role grants: `gst:view`, `gst:export`, `accounting:contra`, `pos:session_reopen`.

## 2. GST & Reports APIs (`/api/gst/*`)
- `GET /api/gst/dashboard`
- `GET /api/gst/gstr1` (`?format=csv` or `?format=json`)
- `GET /api/gst/gstr3b` (`?format=csv`) — real ITC from posted `purchase_invoice_items` + ledger reconciliation against `2100–2103` & `1301–1303`
- `GET /api/gst/hsn-summary` (`?format=csv`)
- `GET /api/gst/document-register` (`?format=csv`) — `TR`/`ST`/`SN`, Catering, Delivery Challans, numeric gap detection
- `GET /api/gst/analytics/branch-brand` (`?format=csv`)
- `GET /api/gst/analytics/branch-item` (`?format=csv`)
- `GET /api/gst/analytics/branch-payment-mode` (`?format=csv`)

## 3. Closed SOW Gaps (Modules 1–4)
- **Branch FY series (`TR/ST/SN`):** Wired into POS (`TR/26-27/0001`) and Catering (`TR-CAT/26-27/0001`).
- **CREDIT → `1100 AR`:** Walk-in credit blocked; credit sales debit `1100 AR` tagged with `customer_id`; AR collections post via `POST /api/accounting/customer-payments` (`Dr Cash/Bank / Cr 1100 AR`).
- **CGST/SGST/IGST Split:** Derived from company/branch state code vs place-of-supply / customer GSTIN via `utils/gst.js`; posted to `2101`/`2102`/`2103` sub-ledgers.
- **80mm & A4 Printing:** Toggle in POS invoice modal with GSTIN, FSSAI, HSN/SAC, tax breakup, and amount in words.
- **SAC `996334` Invoice & Printable Advance Receipt:** Catering bookings & final invoices preserve `SAC 996334`; `GET /api/catering/bookings/:id/payments/:paymentId/receipt` returns real recorded payment receipt data.
- **Contra Vouchers:** `GET/POST /api/accounting/contra-vouchers` (Cash ↔ Bank / Bank ↔ Bank, double-entry posted).
- **Day Book:** `GET /api/accounting/reports/day-book` (`?format=csv`).
- **Cash Book per Counter:** `GET /api/accounting/reports/cash-book` with `pos_counter_id`, `cashier_user_id`, opening/closing, and movement breakdown.
- **Customer Party Ledger:** `GET /api/accounting/reports/customer-ledger/:customerId` (`?format=csv`) reconciling with `1100 AR`.
- **Day-Close Denomination Count & Reopen:** Indian currency denominations (₹500–₹1 + coins) saved to `pos_sessions.denomination_json`, plus supervisor `POST /api/pos/sessions/:id/reopen` with audit reason.

> **Disclaimer:** Internally generated GSTR-1 and GSTR-3B reports are working drafts from recorded transactions and are NOT officially filed GST returns. Verify statutory GSTIN/FSSAI config and tax rates with the client's CA before going live.
