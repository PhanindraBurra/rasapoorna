# Module 5: Stock Transfers & Vehicles — Documentation & Integration Contracts

## 1. Migration `011_stock_transfers_and_vehicles.sql` & Seed `007`
- **Extended existing tables (zero duplication):** `vehicles` (`capacity_unit`, `insurance_expiry_date`, `fitness_expiry_date`, `permit_expiry_date`, `created_by`).
- **New tables:** `drivers`, `stock_transfers`, `stock_transfer_items`, `stock_transfer_events`.
- **Reuses:** `branches` (`CENTRAL_KITCHEN`, `IN_TRANSIT`, `TILAK_ROAD`, `SYAMALA_THEATRE`, `SYAMALA_NAGAR`), `inventory_batches`, `barcode_records`, `branch_inventory`, `stock_movements`, `stockEngine.js`, `activityLogger.js`.

## 2. Real In-Transit Quantity Model
- **Dispatch (`Source → IN_TRANSIT`):** Atomically deducts source batch via `TRANSFER_OUT`, adds matching batch to `IN_TRANSIT` via `TRANSFER_IN`, generates branch-prefixed FY challan (`CK-DC/26-27/0001`), snapshots vehicle/driver & `odometer_start_km`. Destination branch stock is **unchanged** until receipt.
- **Branch Receipt (Full or Partial):**
  - `accepted_quantity`: `IN_TRANSIT → Destination Branch` (`TRANSFER_OUT` / `TRANSFER_IN`)
  - `damaged_quantity`: `IN_TRANSIT → TRANSFER_DAMAGE` write-off *(never enters saleable branch stock)*
  - `shortage_quantity`: `IN_TRANSIT → TRANSFER_SHORTAGE` write-off
  - `remaining_in_transit = dispatched_quantity - accepted_quantity - damaged_quantity - shortage_quantity` *(stays safely in `IN_TRANSIT` on partial receipts)*
- **No Fake Accounting:** Internal stock transfers move location without creating sales/purchase invoices or revenue entries.

## 3. Backend APIs
- **Vehicles (`/api/vehicles`):** `GET /`, `GET /:id` (w/ trip history), `POST /`, `PUT /:id`, `PATCH /:id/status`
- **Drivers (`/api/drivers`):** `GET /`, `GET /:id` (w/ trip history), `POST /`, `PUT /:id`, `PATCH /:id/status`
- **Stock Transfers (`/api/stock-transfers`):** `GET /dashboard`, `GET /`, `POST /`, `GET /:id`, `POST /:id/prepare`, `POST /:id/dispatch`, `POST /:id/receive`, `POST /:id/cancel`, `GET /:id/challan`, `POST /:id/challan/reprint`, `GET /:id/events`
- **Reports (`/api/reports`):** `GET /vehicle-movements` (supports `?format=csv`), `GET /stock-transfers`
