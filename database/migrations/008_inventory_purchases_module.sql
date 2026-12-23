-- ============================================================================
-- Migration: 008_inventory_purchases_module.sql
-- Module   : Module 6 – Inventory & Purchases (extends 003 & 007 without
--            duplicating any existing tables or losing any existing records)
-- Tables   : units_of_measure, vehicles, purchase_invoice_items,
--            purchase_receipts, purchase_receipt_items,
--            opening_stock_documents, opening_stock_items,
--            stock_adjustments, stock_adjustment_items
-- Altered  : products, suppliers, company_profile, branch_inventory,
--            stock_movements, purchase_invoices
-- ============================================================================

-- 1. Units of Measure & Safe Conversion Rules
CREATE TABLE IF NOT EXISTS units_of_measure (
    id                SERIAL PRIMARY KEY,
    uom_code          VARCHAR(20)    NOT NULL UNIQUE,
    uom_name          VARCHAR(60)    NOT NULL,
    base_uom_code     VARCHAR(20)    NULL,
    conversion_factor NUMERIC(14, 6) NOT NULL DEFAULT 1 CHECK (conversion_factor > 0),
    allows_decimal    BOOLEAN        NOT NULL DEFAULT TRUE,
    is_active         BOOLEAN        NOT NULL DEFAULT TRUE,
    created_at        TIMESTAMPTZ    NOT NULL DEFAULT NOW()
);

-- 2. Extend Products (Item Master)
ALTER TABLE products
    ADD COLUMN IF NOT EXISTS min_stock               NUMERIC(12, 3) NOT NULL DEFAULT 0 CHECK (min_stock >= 0),
    ADD COLUMN IF NOT EXISTS max_stock               NUMERIC(12, 3) NULL CHECK (max_stock IS NULL OR max_stock >= 0),
    ADD COLUMN IF NOT EXISTS batch_tracking_enabled  BOOLEAN        NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS expiry_tracking_enabled BOOLEAN        NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS uom_code                VARCHAR(20)    NULL REFERENCES units_of_measure(uom_code) ON DELETE SET NULL;

-- 3. Extend Suppliers Master
ALTER TABLE suppliers
    ADD COLUMN IF NOT EXISTS contact_person  VARCHAR(120)   NULL,
    ADD COLUMN IF NOT EXISTS city            VARCHAR(80)    NULL,
    ADD COLUMN IF NOT EXISTS state_name      VARCHAR(60)    NOT NULL DEFAULT 'Andhra Pradesh',
    ADD COLUMN IF NOT EXISTS state_code      VARCHAR(5)     NOT NULL DEFAULT '37',
    ADD COLUMN IF NOT EXISTS pin_code        VARCHAR(12)    NULL,
    ADD COLUMN IF NOT EXISTS pan_no          VARCHAR(20)    NULL,
    ADD COLUMN IF NOT EXISTS opening_balance NUMERIC(14, 2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS payment_terms   VARCHAR(80)    NULL,
    ADD COLUMN IF NOT EXISTS bank_name       VARCHAR(120)   NULL,
    ADD COLUMN IF NOT EXISTS bank_account_no VARCHAR(40)    NULL,
    ADD COLUMN IF NOT EXISTS bank_ifsc       VARCHAR(20)    NULL,
    ADD COLUMN IF NOT EXISTS notes           TEXT           NULL;

-- 4. Extend Company Profile
ALTER TABLE company_profile
    ADD COLUMN IF NOT EXISTS pin_code              VARCHAR(12)  NULL,
    ADD COLUMN IF NOT EXISTS logo_url              TEXT         NULL,
    ADD COLUMN IF NOT EXISTS default_currency      VARCHAR(10)  NOT NULL DEFAULT 'INR',
    ADD COLUMN IF NOT EXISTS timezone              VARCHAR(60)  NOT NULL DEFAULT 'Asia/Kolkata',
    ADD COLUMN IF NOT EXISTS invoice_prefix_format VARCHAR(60)  NOT NULL DEFAULT '{PREFIX}/{FY}/{SEQ}';

-- 5. Shared Vehicle Master (reused by Stock Transfers module)
CREATE TABLE IF NOT EXISTS vehicles (
    id              SERIAL PRIMARY KEY,
    registration_no VARCHAR(30)  NOT NULL UNIQUE,
    vehicle_type    VARCHAR(40)  NOT NULL DEFAULT 'VAN',
    description     VARCHAR(160) NULL,
    driver_name     VARCHAR(120) NULL,
    driver_phone    VARCHAR(25)  NULL,
    capacity        VARCHAR(60)  NULL,
    notes           TEXT         NULL,
    is_active       BOOLEAN      NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_vehicles_active ON vehicles(is_active);

-- 6. Extend Branch Inventory (location-level reorder override + reserved qty + non-negative check)
ALTER TABLE branch_inventory
    ADD COLUMN IF NOT EXISTS reserved_quantity NUMERIC(12, 3) NOT NULL DEFAULT 0 CHECK (reserved_quantity >= 0),
    ADD COLUMN IF NOT EXISTS reorder_level     NUMERIC(12, 3) NULL CHECK (reorder_level IS NULL OR reorder_level >= 0);

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'branch_inventory_qty_non_negative') THEN
        ALTER TABLE branch_inventory
            ADD CONSTRAINT branch_inventory_qty_non_negative CHECK (quantity_on_hand >= 0) NOT VALID;
    END IF;
END;
$$;

-- 7. Extend Stock Movements (source/destination locations, unit, reason)
ALTER TABLE stock_movements
    ADD COLUMN IF NOT EXISTS source_branch_id      INTEGER     NULL REFERENCES branches(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS destination_branch_id INTEGER     NULL REFERENCES branches(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS unit                  VARCHAR(20) NULL,
    ADD COLUMN IF NOT EXISTS reason                TEXT        NULL;

CREATE INDEX IF NOT EXISTS idx_stock_movements_created_at ON stock_movements(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_stock_movements_branch_prod ON stock_movements(branch_id, product_id);

-- 8. Extend Purchase Invoices (workflow statuses, GST/ITC, idempotency, journal ref)
ALTER TABLE purchase_invoices
    ADD COLUMN IF NOT EXISTS purchase_date     DATE           NULL,
    ADD COLUMN IF NOT EXISTS supplier_gstin    VARCHAR(20)    NULL,
    ADD COLUMN IF NOT EXISTS discount_amount   NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
    ADD COLUMN IF NOT EXISTS taxable_amount    NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (taxable_amount >= 0),
    ADD COLUMN IF NOT EXISTS other_charges     NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (other_charges >= 0),
    ADD COLUMN IF NOT EXISTS round_off         NUMERIC(12, 2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS itc_eligibility   VARCHAR(25)    NOT NULL DEFAULT 'ELIGIBLE',
    ADD COLUMN IF NOT EXISTS status            VARCHAR(25)    NOT NULL DEFAULT 'POSTED',
    ADD COLUMN IF NOT EXISTS idempotency_key   VARCHAR(100)   NULL,
    ADD COLUMN IF NOT EXISTS journal_entry_id  INTEGER        NULL REFERENCES journal_entries(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS approved_by       INTEGER        NULL REFERENCES users(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS approved_at       TIMESTAMPTZ    NULL,
    ADD COLUMN IF NOT EXISTS received_at       TIMESTAMPTZ    NULL,
    ADD COLUMN IF NOT EXISTS posted_at         TIMESTAMPTZ    NULL,
    ADD COLUMN IF NOT EXISTS cancelled_by      INTEGER        NULL REFERENCES users(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS cancelled_at      TIMESTAMPTZ    NULL,
    ADD COLUMN IF NOT EXISTS cancel_reason     TEXT           NULL,
    ADD COLUMN IF NOT EXISTS posting_error     TEXT           NULL;

-- Ensure existing rows preserve taxable_amount & purchase_date, while new rows default to DRAFT
UPDATE purchase_invoices SET purchase_date = invoice_date WHERE purchase_date IS NULL;
UPDATE purchase_invoices SET taxable_amount = subtotal - discount_amount WHERE taxable_amount = 0 AND subtotal > 0;
ALTER TABLE purchase_invoices ALTER COLUMN status SET DEFAULT 'DRAFT';

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_invoices_status_check') THEN
        ALTER TABLE purchase_invoices
            ADD CONSTRAINT purchase_invoices_status_check
            CHECK (status IN ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'POSTED', 'CANCELLED'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_invoices_itc_check') THEN
        ALTER TABLE purchase_invoices
            ADD CONSTRAINT purchase_invoices_itc_check
            CHECK (itc_eligibility IN ('ELIGIBLE', 'INELIGIBLE', 'PARTIALLY_ELIGIBLE', 'PENDING_REVIEW'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_invoices_supply_type_check') THEN
        ALTER TABLE purchase_invoices
            ADD CONSTRAINT purchase_invoices_supply_type_check
            CHECK (supply_type IN ('INTRA_STATE', 'INTER_STATE'));
    END IF;
END;
$$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_purchase_invoices_idempotency
    ON purchase_invoices (idempotency_key)
    WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_purchase_invoices_workflow ON purchase_invoices(status);
CREATE INDEX IF NOT EXISTS idx_purchase_invoices_branch   ON purchase_invoices(branch_id);
CREATE INDEX IF NOT EXISTS idx_purchase_invoices_date     ON purchase_invoices(invoice_date DESC);

-- 9. Purchase Invoice Line Items
CREATE TABLE IF NOT EXISTS purchase_invoice_items (
    id                  SERIAL PRIMARY KEY,
    purchase_invoice_id INTEGER        NOT NULL REFERENCES purchase_invoices(id) ON DELETE CASCADE,
    product_id          INTEGER        NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    batch_id            INTEGER        NULL REFERENCES inventory_batches(id) ON DELETE SET NULL,
    batch_number        VARCHAR(60)    NULL,
    mfg_date            DATE           NULL,
    best_before_date    DATE           NULL,
    pack_size           VARCHAR(40)    NULL,
    mrp                 NUMERIC(12, 2) NULL CHECK (mrp IS NULL OR mrp >= 0),
    ordered_qty         NUMERIC(12, 3) NOT NULL CHECK (ordered_qty > 0),
    received_qty        NUMERIC(12, 3) NOT NULL DEFAULT 0 CHECK (received_qty >= 0),
    unit                VARCHAR(20)    NOT NULL DEFAULT 'KG',
    unit_price          NUMERIC(12, 2) NOT NULL CHECK (unit_price >= 0),
    discount_amount     NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
    taxable_amount      NUMERIC(14, 2) NOT NULL CHECK (taxable_amount >= 0),
    hsn_sac_code        VARCHAR(12)    NULL,
    gst_percent         NUMERIC(5, 2)  NOT NULL DEFAULT 0 CHECK (gst_percent >= 0 AND gst_percent <= 100),
    cgst_percent        NUMERIC(5, 2)  NOT NULL DEFAULT 0,
    sgst_percent        NUMERIC(5, 2)  NOT NULL DEFAULT 0,
    igst_percent        NUMERIC(5, 2)  NOT NULL DEFAULT 0,
    cgst_amount         NUMERIC(12, 2) NOT NULL DEFAULT 0,
    sgst_amount         NUMERIC(12, 2) NOT NULL DEFAULT 0,
    igst_amount         NUMERIC(12, 2) NOT NULL DEFAULT 0,
    itc_eligibility     VARCHAR(25)    NOT NULL DEFAULT 'ELIGIBLE'
                        CHECK (itc_eligibility IN ('ELIGIBLE', 'INELIGIBLE', 'PARTIALLY_ELIGIBLE', 'PENDING_REVIEW')),
    eligible_itc_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (eligible_itc_amount >= 0),
    line_total          NUMERIC(14, 2) NOT NULL CHECK (line_total >= 0),
    created_at          TIMESTAMPTZ    NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_pi_items_invoice ON purchase_invoice_items(purchase_invoice_id);
CREATE INDEX IF NOT EXISTS idx_pi_items_product ON purchase_invoice_items(product_id);

-- 10. Purchase Goods Receipts (supports partial receipts & prevents duplicate receipt)
CREATE TABLE IF NOT EXISTS purchase_receipts (
    id                  SERIAL PRIMARY KEY,
    receipt_number      VARCHAR(60)  NOT NULL UNIQUE,
    purchase_invoice_id INTEGER      NOT NULL REFERENCES purchase_invoices(id) ON DELETE RESTRICT,
    branch_id           INTEGER      NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
    receipt_date        DATE         NOT NULL DEFAULT CURRENT_DATE,
    notes               TEXT         NULL,
    idempotency_key     VARCHAR(100) NULL UNIQUE,
    received_by         INTEGER      NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    created_at          TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS purchase_receipt_items (
    id                  SERIAL PRIMARY KEY,
    receipt_id          INTEGER        NOT NULL REFERENCES purchase_receipts(id) ON DELETE CASCADE,
    purchase_item_id    INTEGER        NOT NULL REFERENCES purchase_invoice_items(id) ON DELETE RESTRICT,
    product_id          INTEGER        NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    batch_id            INTEGER        NULL REFERENCES inventory_batches(id) ON DELETE SET NULL,
    received_qty        NUMERIC(12, 3) NOT NULL CHECK (received_qty > 0),
    unit_cost           NUMERIC(12, 2) NOT NULL CHECK (unit_cost >= 0)
);

-- 11. Opening Stock Documents
CREATE TABLE IF NOT EXISTS opening_stock_documents (
    id               SERIAL PRIMARY KEY,
    document_number  VARCHAR(60)    NOT NULL UNIQUE,
    branch_id        INTEGER        NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
    opening_date     DATE           NOT NULL DEFAULT CURRENT_DATE,
    status           VARCHAR(20)    NOT NULL DEFAULT 'DRAFT'
                     CHECK (status IN ('DRAFT', 'POSTED', 'CANCELLED')),
    total_value      NUMERIC(14, 2) NOT NULL DEFAULT 0,
    notes            TEXT           NULL,
    journal_entry_id INTEGER        NULL REFERENCES journal_entries(id) ON DELETE SET NULL,
    created_by       INTEGER        NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    posted_by        INTEGER        NULL REFERENCES users(id) ON DELETE SET NULL,
    posted_at        TIMESTAMPTZ    NULL,
    created_at       TIMESTAMPTZ    NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS opening_stock_items (
    id               SERIAL PRIMARY KEY,
    document_id      INTEGER        NOT NULL REFERENCES opening_stock_documents(id) ON DELETE CASCADE,
    product_id       INTEGER        NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    batch_id         INTEGER        NULL REFERENCES inventory_batches(id) ON DELETE SET NULL,
    batch_number     VARCHAR(60)    NOT NULL,
    mfg_date         DATE           NULL,
    best_before_date DATE           NULL,
    quantity         NUMERIC(12, 3) NOT NULL CHECK (quantity > 0),
    unit_cost        NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
    mrp              NUMERIC(12, 2) NULL CHECK (mrp IS NULL OR mrp >= 0),
    line_value       NUMERIC(14, 2) NOT NULL DEFAULT 0
);

-- 12. Stock Adjustments (Wastage, Spoilage, Damaged, Stock Count Correction)
CREATE TABLE IF NOT EXISTS stock_adjustments (
    id                SERIAL PRIMARY KEY,
    adjustment_number VARCHAR(60)    NOT NULL UNIQUE,
    branch_id         INTEGER        NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
    adjustment_type   VARCHAR(30)    NOT NULL
                      CHECK (adjustment_type IN ('WASTAGE', 'SPOILAGE', 'DAMAGED', 'EXPIRED', 'STOCK_COUNT', 'CORRECTION')),
    adjustment_date   DATE           NOT NULL DEFAULT CURRENT_DATE,
    reason            TEXT           NOT NULL,
    status            VARCHAR(20)    NOT NULL DEFAULT 'DRAFT'
                      CHECK (status IN ('DRAFT', 'APPROVED', 'REJECTED', 'POSTED')),
    total_cost_impact NUMERIC(14, 2) NOT NULL DEFAULT 0,
    journal_entry_id  INTEGER        NULL REFERENCES journal_entries(id) ON DELETE SET NULL,
    created_by        INTEGER        NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    approved_by       INTEGER        NULL REFERENCES users(id) ON DELETE SET NULL,
    approved_at       TIMESTAMPTZ    NULL,
    posted_at         TIMESTAMPTZ    NULL,
    created_at        TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ    NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_stock_adj_branch ON stock_adjustments(branch_id);
CREATE INDEX IF NOT EXISTS idx_stock_adj_type   ON stock_adjustments(adjustment_type);
CREATE INDEX IF NOT EXISTS idx_stock_adj_status ON stock_adjustments(status);

CREATE TABLE IF NOT EXISTS stock_adjustment_items (
    id              SERIAL PRIMARY KEY,
    adjustment_id   INTEGER        NOT NULL REFERENCES stock_adjustments(id) ON DELETE CASCADE,
    product_id      INTEGER        NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    batch_id        INTEGER        NULL REFERENCES inventory_batches(id) ON DELETE SET NULL,
    system_qty      NUMERIC(12, 3) NOT NULL DEFAULT 0,
    physical_qty    NUMERIC(12, 3) NOT NULL CHECK (physical_qty >= 0),
    difference_qty  NUMERIC(12, 3) NOT NULL,
    unit_cost       NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
    cost_impact     NUMERIC(14, 2) NOT NULL DEFAULT 0,
    item_reason     TEXT           NULL
);

-- Triggers for updated_at
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_vehicles_updated_at') THEN
        CREATE TRIGGER trg_vehicles_updated_at
            BEFORE UPDATE ON vehicles FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_stock_adjustments_updated_at') THEN
        CREATE TRIGGER trg_stock_adjustments_updated_at
            BEFORE UPDATE ON stock_adjustments FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    END IF;
END;
$$;
