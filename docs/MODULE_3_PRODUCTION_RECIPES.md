# Module 3: Production & Recipes — Documentation & Integration Contracts

## 1. Migration `009_production_recipes_module.sql` & Seed `005`
- **New tables:** `recipes`, `recipe_ingredients`, `production_orders`, `production_batches`, `production_batch_consumptions`.
- **Reused tables (zero duplication):** `products`, `brands`, `branches`, `units_of_measure`, `inventory_batches` (via `production_batches.inventory_batch_id`), `branch_inventory`, `stock_movements`, `journal_entries`, `user_activity_logs`.
- **Configurable accounting policy (`company_profile`):**
  - `production_journal_enabled` (default `TRUE`) — controls RM→FG valuation transfer posting (`1201`/`1202`).
  - `production_capitalise_overheads` (default `FALSE`) — if enabled, capitalises labour & overhead against `5095 Production Overhead Applied`.
  - *(Confirm exact valuation & overhead treatment with the client's accountant before go-live.)*
- **Seed `005`:** `PRODUCTION_MANAGER` role, `production:approve` & `production:costing` permissions, CoA sub-accounts (`1201`, `1202`, `5095`), and 2 test recipes (`RCP-LADDU-01`, `RCP-MYSORE-01`).

## 2. Backend APIs
- **Recipes (`/api/recipes`):** `GET /`, `GET /:id`, `GET /:id/versions`, `POST /`, `PUT /:id`, `POST /:id/versions`, `PATCH /:id/status`
- **Production Orders (`/api/production/orders`):** `GET /`, `POST /`, `GET /:id`, `POST /:id/approve`, `POST /:id/start`, `POST /:id/complete`, `POST /:id/cancel`
- **Batches (`/api/production/batches`):** `GET /`, `GET /:id`, `POST /:id/reverse`
- **Reports (`/api/production/reports`):** `/summary`, `/costing`, `/wastage`

## 3. Key Guarantees
- **Recipe scaling & unit conversions:** `uomHelper.js` converts compatible units (`G ↔ KG`, `ML ↔ LTR`, `DOZEN ↔ PCS`) and blocks incompatible conversions (`KG → PCS`).
- **Full batch traceability:** Every `production_batch_consumptions` row stores `source_batch_id` → linked to `production_batches.inventory_batch_id`.
- **Atomic stock updates:** Raw material deduction (`PRODUCTION_CONSUME`) and finished goods output (`PRODUCTION_OUTPUT`, accepted qty ONLY) execute inside a single `withTransaction` via central `stockEngine.js`.
- **POS isolation:** Completing a batch at Central Kitchen NEVER increases sales branch stock (must go through **Stock Transfers**).
- **Barcode readiness:** Each completed batch generates a unique `inventory_batches.barcode` with `mfg_date`, `best_before_date`, `pack_size`, `mrp`, and `brand_name` ready for **Barcode Labels (Module 4)**.
