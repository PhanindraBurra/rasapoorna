-- ============================================================================
-- Migration: 010_barcode_labels_module.sql
-- Module   : Module 4 – Barcode Labels (Code-128, A4 24/page & 50x25 mm roll)
-- Reuses   : products, brands, company_profile, inventory_batches, users
-- New      : barcode_records, barcode_print_logs
-- ============================================================================

-- 1. Extend products with barcode config metadata
ALTER TABLE products
    ADD COLUMN IF NOT EXISTS barcode_type   VARCHAR(20) NOT NULL DEFAULT 'CODE128',
    ADD COLUMN IF NOT EXISTS barcode_mode   VARCHAR(20) NOT NULL DEFAULT 'BATCH',
    ADD COLUMN IF NOT EXISTS barcode_status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE';

-- 2. Extend inventory_batches with recall / block control for POS & Transfers
ALTER TABLE inventory_batches
    ADD COLUMN IF NOT EXISTS is_blocked   BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS block_reason TEXT    NULL;

-- 3. Authoritative Barcode Registry (stable identity, history on regeneration)
CREATE TABLE IF NOT EXISTS barcode_records (
    id                 SERIAL PRIMARY KEY,
    barcode_value      VARCHAR(64) NOT NULL UNIQUE,
    barcode_type       VARCHAR(20) NOT NULL DEFAULT 'CODE128'
                       CHECK (barcode_type IN ('CODE128', 'EAN13')),
    scope_type         VARCHAR(15) NOT NULL DEFAULT 'BATCH'
                       CHECK (scope_type IN ('PRODUCT', 'BATCH')),
    product_id         INTEGER     NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    inventory_batch_id INTEGER     NULL REFERENCES inventory_batches(id) ON DELETE RESTRICT,
    status             VARCHAR(20) NOT NULL DEFAULT 'ACTIVE'
                       CHECK (status IN ('ACTIVE', 'SUPERSEDED', 'INACTIVE')),
    replaces_id        INTEGER     NULL REFERENCES barcode_records(id) ON DELETE SET NULL,
    regeneration_reason TEXT       NULL,
    print_count        INTEGER     NOT NULL DEFAULT 0 CHECK (print_count >= 0),
    last_printed_at    TIMESTAMPTZ NULL,
    generated_by       INTEGER     NULL REFERENCES users(id) ON DELETE SET NULL,
    generated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (
        (scope_type = 'BATCH' AND inventory_batch_id IS NOT NULL)
        OR (scope_type = 'PRODUCT' AND inventory_batch_id IS NULL)
    )
);

-- At most one ACTIVE barcode per batch (prevents concurrent duplicate generation!)
CREATE UNIQUE INDEX IF NOT EXISTS uq_barcode_active_batch
    ON barcode_records (inventory_batch_id)
    WHERE status = 'ACTIVE' AND scope_type = 'BATCH';

CREATE UNIQUE INDEX IF NOT EXISTS uq_barcode_active_product
    ON barcode_records (product_id)
    WHERE status = 'ACTIVE' AND scope_type = 'PRODUCT';

CREATE INDEX IF NOT EXISTS idx_barcode_records_product ON barcode_records(product_id);
CREATE INDEX IF NOT EXISTS idx_barcode_records_batch   ON barcode_records(inventory_batch_id);
CREATE INDEX IF NOT EXISTS idx_barcode_records_status  ON barcode_records(status);

-- 4. Honest Print Audit Trail (records PRINT_REQUESTED, never fakes printer ack)
CREATE TABLE IF NOT EXISTS barcode_print_logs (
    id                 BIGSERIAL PRIMARY KEY,
    barcode_id         INTEGER     NOT NULL REFERENCES barcode_records(id) ON DELETE RESTRICT,
    product_id         INTEGER     NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    inventory_batch_id INTEGER     NULL REFERENCES inventory_batches(id) ON DELETE SET NULL,
    print_layout       VARCHAR(25) NOT NULL
                       CHECK (print_layout IN ('A4_24', 'THERMAL_50X25')),
    copies             INTEGER     NOT NULL DEFAULT 1 CHECK (copies > 0),
    labels_count       INTEGER     NOT NULL DEFAULT 1 CHECK (labels_count > 0),
    start_position     INTEGER     NOT NULL DEFAULT 1 CHECK (start_position >= 1 AND start_position <= 24),
    status             VARCHAR(25) NOT NULL DEFAULT 'PRINT_REQUESTED'
                       CHECK (status IN ('PRINT_REQUESTED', 'REPRINT_REQUESTED')),
    remarks            TEXT        NULL,
    requested_by       INTEGER     NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    requested_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_barcode_print_logs_bc ON barcode_print_logs(barcode_id);
CREATE INDEX IF NOT EXISTS idx_barcode_print_logs_at ON barcode_print_logs(requested_at DESC);
