# Team Ownership & Git Workflow Plan

## Current Repository Reality
Your friend has already completed **4 of the 9 SOW modules** (plus foundation tables and 25 passing integration tests):
- **Completed (with minor SOW gaps):** Users & Control, POS Billing, Catering Orders, Accounting
- **Not Started (5 modules):** Inventory & Purchases, Production & Recipes, Barcode Labels, Stock Transfers & Vehicles, GST & Reports

## Recommended Git Branching
- `main` — always deployable & passing `npm test`
- Feature branches per task:
  - `feat/shared-schema-v2` — Migration `007` + shared seeds (do this FIRST, merge before anyone starts new modules)
  - `feat/inventory-purchases`
  - `feat/production-recipes`
  - `feat/barcode-labels`
  - `feat/stock-transfers-vehicles`
  - `feat/gaps-modules-1-4` — `TR/ST/SN` series, CGST/SGST/IGST, `CREDIT`, 80mm/A4 print, SAC `996334`, Contra voucher, Party ledger, Day Book, Cash denomination count, tamper-proof audit trigger
  - `feat/gst-reports`
  - `chore/deploy-backup`

## Rules to Prevent Conflicts
1. **Sequential migrations only:** Reserve numbers before creating files (`007_...`, `008_...`, `009_...`).
2. **Never commit `.env`, `node_modules/`, or `dist/`** (already protected by `.gitignore`).
3. **One shared ledger poster:** Every new module that affects money or stock MUST call `accountingPoster.js` and write to `stock_movements` inside `withTransaction`.
4. **Always run `cd backend && npm test` and `cd frontend && npm run build`** before merging to `main`.

## Suggested Work Split (2 Developers)
- **Developer A (You — New Operational Modules):** `007` shared schema → Inventory & Purchases → Production & Recipes → Barcode Labels → Stock Transfers & Vehicles
- **Developer B (Friend — Compliance & Enhancements):** Gaps in Modules 1–4 (`TR/ST/SN`, CGST/SGST/IGST, `CREDIT`, 80mm/A4 prints, SAC `996334`, Advance receipt print, Contra/Party Ledger/Day Book, Cash Denomination, Audit Trigger) → GST & Reports (GSTR-1, GSTR-3B, HSN, CSV export)

*(Can adjust split once aligned; both integrate on `main` via PR.)*
