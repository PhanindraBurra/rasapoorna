# Module 6: Inventory & Purchases — Documentation & Integration Contracts

## 1. Migration `008_inventory_purchases_module.sql` & Seed `004`
Extends existing tables from Migrations `001`–`007` with **zero duplicate tables** and **zero data loss**:
- **New tables:** `units_of_measure`, `vehicles`, `purchase_invoice_items`, `purchase_receipts`, `purchase_receipt_items`, `opening_stock_documents`, `opening_stock_items`, `stock_adjustments`, `stock_adjustment_items`.
- **Extended tables:** `products` (`min_stock`, `max_stock`, `batch_tracking_enabled`, `expiry_tracking_enabled`, `uom_code`), `suppliers` (contact, city/state/pin, PAN, opening balance, payment terms, bank details), `company_profile` (pin, logo, currency, timezone, prefix format), `branch_inventory` (`reserved_quantity`, per-location `reorder_level`, non-negative check), `stock_movements` (source/dest branch, unit, reason), `purchase_invoices` (workflow status, ITC eligibility, GST split, idempotency key, journal FK).
- **Seed `004`:** UOMs (`KG`, `G`, `LTR`, `ML`, `PCS`, `DOZEN`, `PKT`, `BOX`), `3030 Opening Balance Equity`, roles (`INVENTORY_MANAGER`, `PURCHASE_MANAGER`, `PURCHASE_STAFF`), granular permissions, and 2 test vehicles.

## 2. Backend Endpoints
- **Items:** `GET/POST /api/items`, `GET/PUT /api/items/:id`, `PATCH /api/items/:id/status`, `GET /api/items/:id/batches`
- **Suppliers:** `GET/POST /api/suppliers`, `GET/PUT /api/suppliers/:id`, `GET /api/suppliers/:id/purchases`, `GET /api/suppliers/:id/ledger` *(bank details masked for unauthorized roles)*
- **Company Profile:** `GET/PUT /api/company-profile`
- **Vehicles (shared w/ Stock Transfers):** `GET/POST /api/vehicles`, `PUT /api/vehicles/:id`, `PATCH /api/vehicles/:id/status`
- **Inventory:** `GET /api/inventory/locations`, `/uoms`, `/summary`, `/balances`, `/location/:locationId`, `/movements` (supports `?format=csv`), `/low-stock`, `/expiry-alerts`
- **Opening Stock:** `GET/POST /api/inventory/opening-stock`, `POST /api/inventory/opening-stock/:id/post`
- **Wastage & Stock Counts / Adjustments:** `GET/POST /api/inventory/wastage`, `/stock-counts`, `/adjustments` + `POST .../:id/approve`
- **Purchases:** `GET/POST /api/purchases`, `GET/PUT /api/purchases/:id`, `POST /api/purchases/:id/approve`, `/receive`, `/post`, `/cancel`, `GET /api/purchases/:id/journal`, `GET /api/purchases/reports/summary`

## 3. Central Stock Engine & Accounting Integration Contracts
All future modules (**Production & Recipes**, **Barcode Labels**, **Stock Transfers & Vehicles**) MUST call:
- `backend/src/modules/inventory/stockEngine.js`:
  - `ensureBatch(client, ...)` — finds/creates `inventory_batches` row
  - `applyStockMovement(client, ...)` — row-locks `branch_inventory` & `inventory_batches`, blocks negative balances, writes immutable `stock_movements`
  - `getFefoBatches(client, { branchId, productId })` — non-expired FEFO batch suggestions
- `backend/src/utils/accountingPoster.js`:
  - `postPurchaseJournal` (Dr `1200` Inventory + eligible `1301/1302/1303` Input GST / Cr `2010` AP; ineligible/pending ITC capitalizes into Inventory cost)
  - `postOpeningStockJournal` (Dr `1200` / Cr `3030`)
  - `postStockAdjustmentJournal` (Wastage: Dr `5080` / Cr `1200`; Surplus: Dr `1200` / Cr `5080`)

## 4. Transaction Strategy
- Every purchase approval, goods receipt, accounting post, cancellation, opening stock posting, wastage, and stock count executes inside a single PostgreSQL `withTransaction(...)` block.
- Duplicate protection uses `idempotency_key` on `purchase_invoices` / `purchase_receipts` and `uq_journal_source_active` on `journal_entries`.

## 5. Run & Verify
```bash
cd backend && npm run migrate && npm run seed && npm test
cd frontend && npm run build
```
