# Shared Database Contract v2 (Freeze Before Starting Module 5–9)

This spec defines the exact schema changes (`database/migrations/007_sow_v2_foundation.sql` and subsequent module migrations) so **Inventory, Production, Barcode Labels, Stock Transfers, GST & Reports, and Modules 1–4 gap fixes** integrate cleanly without duplicate tables.

---

## 1. Locations & Branch/Counter Mapping (Test Data Baseline)
Add `Central Kitchen` and a virtual `IN_TRANSIT` location in `branches`:
- Expand `branches.branch_type` CHECK to `('SALES', 'PRODUCTION_KITCHEN', 'IN_TRANSIT')`.
- Add `invoice_prefix VARCHAR(10)` (`TR`, `ST`, `SN`, `CK`) and `gstin`, `fssai_no` columns on `company_profile` (single-row company settings table) + optional override on `branches`.
- Map the **6 POS counters** to `brands.id` (replace placeholder `brand_id = NULL` once confirmed with client):
  - Tilak Road (`TR`): Rasapoorna (Curry Point + Catering), Makarandan (Sweets)
  - Syamala Theatre (`ST`): Makarandan (Sweets), Bakes & Cakes (Bakery), Rasapoorna
  - Syamala Nagar (`SN`): Makarandan (Sweets + Savouries)

## 2. Tax Structure (CGST / SGST / IGST + HSN / SAC)
Add columns across `products`, `sales_invoices`, `sales_invoice_items`, `catering_quotations`, `catering_bookings`, `purchase_invoices`, and `purchase_invoice_items`:
- `products`: `hsn_sac_code VARCHAR(12)`, `item_type VARCHAR(25) DEFAULT 'FINISHED_GOOD'` (`RAW_MATERIAL`, `FINISHED_GOOD`, `PACKAGING`, `SERVICE`), `pack_size VARCHAR(40)`, `mrp NUMERIC(12,2)`, `reorder_level NUMERIC(12,3) DEFAULT 0`, `shelf_life_days INTEGER`, `fssai_no VARCHAR(30)`
- Invoices & Purchases: `supply_type VARCHAR(15) DEFAULT 'INTRA_STATE'` (`INTRA_STATE`, `INTER_STATE`), `place_of_supply VARCHAR(50) DEFAULT 'Andhra Pradesh'`, `cgst_amount NUMERIC(14,2) DEFAULT 0`, `sgst_amount NUMERIC(14,2) DEFAULT 0`, `igst_amount NUMERIC(14,2) DEFAULT 0`
- Line items: `hsn_sac_code VARCHAR(12)` (default `'996334'` for Catering final invoices), `cgst_percent`, `sgst_percent`, `igst_percent`, `cgst_amount`, `sgst_amount`, `igst_amount`
- Chart of Accounts sub-ledgers (additive — keep `1300`/`2100` for backwards compatibility):
  - `1301` Input CGST, `1302` Input SGST, `1303` Input IGST
  - `2101` Output CGST, `2102` Output SGST, `2103` Output IGST

## 3. Separate Branch Invoice Series
Replace global `INV-2026-0001` with branch-prefixed FY series using `invoice_sequences`:
- Format: `{BRANCH_CODE}/{FY}/{SEQ}` (e.g. `TR/26-27/0001`, `ST/26-27/0001`, `SN/26-27/0001`).
- Catering final invoices share the branch series (or `TR-C/26-27/0001` if auditor prefers separate sub-series; configurable via `sequence_key`).
- Track `document_type` (`TAX_INVOICE`, `CREDIT_NOTE`, `DELIVERY_CHALLAN`) for GSTR-1 **Documents Issued** summary.

## 4. Payment Method: `CREDIT`
- Seed `CREDIT` (`Customer Credit`, `is_digital = FALSE`) in `payment_methods`.
- In `accountingPoster.js`: `CREDIT` posts Debit to **`1100 Accounts Receivable`** (instead of `1010 Cash` / `1020 Bank`).
- Invoice stores `payment_status = 'UNPAID'` or `'PARTIALLY_PAID'` and appears immediately in Customer Outstanding & Party Ledger.

## 5. Batch-Level Inventory (`inventory_batches`)
Keep `branch_inventory` as the fast aggregate on-hand summary, updated atomically alongside `inventory_batches`:
- `inventory_batches`: `id`, `product_id`, `branch_id` (or `IN_TRANSIT` branch), `batch_number`, `barcode` (UNIQUE Code-128 value), `pack_size`, `mrp`, `unit_cost`, `mfg_date`, `best_before_date`, `quantity_on_hand`, `source_type` (`OPENING`, `PURCHASE`, `PRODUCTION`, `TRANSFER`), `source_id`
- Expand `stock_movements.movement_type` CHECK to include:
  - `OPENING`, `PRODUCTION_CONSUME`, `PRODUCTION_OUTPUT`, `TRANSFER_OUT`, `TRANSFER_IN`, `TRANSFER_SHORTAGE`, `TRANSFER_DAMAGE`, `WASTAGE`, `COUNT_CORRECTION`
- Add optional `batch_id` FK on `stock_movements`, `sales_invoice_items`, `stock_transfer_items`.

## 6. New Module Tables (Planned Migrations `008`–`011`)
- **`008_inventory_purchases.sql`**: `purchase_invoice_items` (linked to existing `purchase_invoices`), `stock_adjustments` (opening/wastage/count correction), `stock_adjustment_items`, low-stock/expiry view queries.
- **`009_production_recipes.sql`**: `recipes`, `recipe_items`, `production_batches`, `production_batch_inputs`.
- **`010_barcode_labels.sql`**: `barcode_label_templates`, `barcode_print_logs`.
- **`011_stock_transfers_vehicles.sql`**: `vehicles`, `drivers`, `stock_transfers`, `stock_transfer_items`, `vehicle_movement_logs`.

## 7. Users & Control Upgrades
- `pos_sessions`: add `denomination_json JSONB` (note/coin breakdown summing to `actual_cash`).
- `user_activity_logs`: add `entity_type`, `entity_id`, `prev_hash`, `row_hash` + PostgreSQL trigger raising exception on `UPDATE`/`DELETE` (tamper-proof append-only log).
- `journal_entry_lines`: add `pos_counter_id` (for Cash Book per counter) and `customer_id` / `supplier_id` (for Party Ledgers).

## 8. Accounting Auto-Posting Rules (New Events)
| Event | Debit | Credit |
|---|---|---|
| POS Credit Sale | `1100 Accounts Receivable` | `4010 POS Sales` + Output CGST/SGST/IGST |
| Purchase Invoice | `1200 Inventory` + Input CGST/SGST/IGST | `2010 Accounts Payable` |
| Production Batch | `1200 Inventory (FG)` | `1200 Inventory (RM)` (+ optional overhead accrual) |
| Wastage / Shortage / Damage | `5080 Wastage & Spoilage Expense` | `1200 Inventory` |
| Contra Voucher (Deposit) | `1020 Bank Account` | `1010 Cash in Hand` |
| Contra Voucher (Withdrawal) | `1010 Cash in Hand` | `1020 Bank Account` |
