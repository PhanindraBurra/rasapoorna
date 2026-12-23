# Module 4: Barcode Labels — Documentation & Integration Contracts

## 1. Migration `010_barcode_labels_module.sql` & Seed `006`
- **New tables:** `barcode_records` (unique active barcode per batch/product, full supersession history on regeneration), `barcode_print_logs` (honest `PRINT_REQUESTED` / `REPRINT_REQUESTED` audit trail).
- **Extended tables:** `products` (`barcode_type`, `barcode_mode`, `barcode_status`), `inventory_batches` (`is_blocked`, `block_reason`).
- **Seed `006`:** Permissions `barcodes:view` & `barcodes:regenerate`, role grants, and idempotent backfill of existing `inventory_batches.barcode` strings into `barcode_records`.

## 2. Backend APIs (`/api/barcodes`)
- `GET /dashboard`, `GET /batches`, `GET /print-history`, `GET /`
- `GET /lookup/:barcode?branch_id=&for_pos=true` (shared by POS, Barcode UI & Stock Transfers)
- `POST /generate`, `POST /bulk-generate`, `POST /print-request`
- `GET /:id`, `GET /:id/label-data`, `POST /:id/reprint`, `POST /:id/regenerate`, `GET /:id/print-history`
- **POS Integration:** Existing `GET /api/pos/products/barcode/:barcode` delegates directly to `lookupBarcode(..., { branchId, forPos: true })` — backwards-compatible with product-level barcodes while blocking expired/blocked batches and strictly isolating branch stock (Central Kitchen qty NEVER leaks into POS branches).

## 3. Print Layouts & Code-128 Rendering
- Uses **`jsbarcode`** (`CODE128` inline SVG, crisp vector output, quiet zones, high contrast).
- **A4 Sheet (`A4_24`):** 3 × 8 grid = **24 labels per page** with configurable starting slot (`1–24`) for partially used sticker sheets.
- **Thermal Roll (`THERMAL_50X25`):** Exact `50 mm × 25 mm` print unit with dynamic `@page { size: 50mm 25mm; margin: 0; }`.
- Every batch label displays: **Brand, Item, Pack Size, MRP, Batch #, Mfg Date, Best-Before Date, FSSAI No., and Code-128 SVG**. Missing required fields are blocked with clear validation errors.
