-- ============================================================================
-- Migration: 007_sow_v2_foundation.sql
-- Purpose  : SOW v2 shared foundation across all 9 modules (additive &
--            backwards-compatible with Modules 1-4):
--              1. company_profile (single-row GSTIN / FSSAI / state config)
--              2. branches upgrades (PRODUCTION_KITCHEN, IN_TRANSIT, prefix)
--              3. products upgrades (HSN/SAC, item_type, pack_size, MRP, reorder, shelf life)
--              4. inventory_batches + stock_movements expansion
--              5. CGST / SGST / IGST & HSN/SAC columns on POS, Catering, Purchases
--              6. pos_sessions.denomination_json
--              7. journal_entry_lines counter/party ledger dimensions
--              8. Tamper-proof append-only user_activity_logs trigger & hash columns
-- ============================================================================

-- 1. Single-row Company Profile
CREATE TABLE IF NOT EXISTS company_profile (
    id                  INTEGER      PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    legal_name          VARCHAR(180) NOT NULL,
    trade_name          VARCHAR(180) NOT NULL,
    gstin               VARCHAR(20)  NULL,
    fssai_no            VARCHAR(30)  NULL,
    pan_no              VARCHAR(20)  NULL,
    state_name          VARCHAR(60)  NOT NULL DEFAULT 'Andhra Pradesh',
    state_code          VARCHAR(5)   NOT NULL DEFAULT '37',
    registered_address  TEXT         NULL,
    phone               VARCHAR(25)  NULL,
    email               VARCHAR(180) NULL,
    website             VARCHAR(180) NULL,
    bank_details        TEXT         NULL,
    invoice_footer      TEXT         NULL,
    is_test_data        BOOLEAN      NOT NULL DEFAULT TRUE,
    updated_at          TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- 2. Branches: allow IN_TRANSIT virtual location + invoice prefix & statutory fields
DO $$
DECLARE
    cname TEXT;
BEGIN
    SELECT con.conname INTO cname
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    WHERE rel.relname = 'branches'
      AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) LIKE '%branch_type%';

    IF cname IS NOT NULL THEN
        EXECUTE format('ALTER TABLE branches DROP CONSTRAINT %I', cname);
    END IF;
END;
$$;

ALTER TABLE branches
    ADD CONSTRAINT branches_branch_type_check
    CHECK (branch_type IN ('SALES', 'PRODUCTION_KITCHEN', 'IN_TRANSIT'));

ALTER TABLE branches
    ADD COLUMN IF NOT EXISTS invoice_prefix VARCHAR(10) NULL,
    ADD COLUMN IF NOT EXISTS gstin          VARCHAR(20) NULL,
    ADD COLUMN IF NOT EXISTS fssai_no       VARCHAR(30) NULL,
    ADD COLUMN IF NOT EXISTS state_name     VARCHAR(60) NOT NULL DEFAULT 'Andhra Pradesh',
    ADD COLUMN IF NOT EXISTS state_code     VARCHAR(5)  NOT NULL DEFAULT '37';

CREATE UNIQUE INDEX IF NOT EXISTS uq_branches_invoice_prefix
    ON branches (UPPER(invoice_prefix))
    WHERE invoice_prefix IS NOT NULL AND invoice_prefix <> '';

-- 3. Products: HSN/SAC, item_type, pack_size, MRP, reorder level, shelf life, FSSAI
ALTER TABLE products
    ADD COLUMN IF NOT EXISTS hsn_sac_code    VARCHAR(12)    NULL,
    ADD COLUMN IF NOT EXISTS item_type       VARCHAR(25)    NOT NULL DEFAULT 'FINISHED_GOOD',
    ADD COLUMN IF NOT EXISTS pack_size       VARCHAR(40)    NULL,
    ADD COLUMN IF NOT EXISTS mrp             NUMERIC(12, 2) NULL CHECK (mrp IS NULL OR mrp >= 0),
    ADD COLUMN IF NOT EXISTS reorder_level   NUMERIC(12, 3) NOT NULL DEFAULT 0 CHECK (reorder_level >= 0),
    ADD COLUMN IF NOT EXISTS shelf_life_days INTEGER        NULL CHECK (shelf_life_days IS NULL OR shelf_life_days > 0),
    ADD COLUMN IF NOT EXISTS fssai_no        VARCHAR(30)    NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'products_item_type_check'
    ) THEN
        ALTER TABLE products
            ADD CONSTRAINT products_item_type_check
            CHECK (item_type IN ('RAW_MATERIAL', 'FINISHED_GOOD', 'PACKAGING', 'SERVICE'));
    END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS idx_products_item_type ON products(item_type);
CREATE INDEX IF NOT EXISTS idx_products_hsn_sac   ON products(hsn_sac_code);

-- 4. Batch-Level Inventory
CREATE TABLE IF NOT EXISTS inventory_batches (
    id                SERIAL PRIMARY KEY,
    branch_id         INTEGER        NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
    product_id        INTEGER        NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    batch_number      VARCHAR(60)    NOT NULL,
    barcode           VARCHAR(64)    NULL UNIQUE,
    pack_size         VARCHAR(40)    NULL,
    mrp               NUMERIC(12, 2) NULL CHECK (mrp IS NULL OR mrp >= 0),
    unit_cost         NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
    mfg_date          DATE           NULL,
    best_before_date  DATE           NULL,
    quantity_on_hand  NUMERIC(12, 3) NOT NULL DEFAULT 0 CHECK (quantity_on_hand >= 0),
    source_type       VARCHAR(25)    NOT NULL DEFAULT 'OPENING'
                      CHECK (source_type IN ('OPENING', 'PURCHASE', 'PRODUCTION', 'TRANSFER', 'ADJUSTMENT')),
    source_id         INTEGER        NULL,
    is_active         BOOLEAN        NOT NULL DEFAULT TRUE,
    created_at        TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    UNIQUE (branch_id, product_id, batch_number)
);

CREATE INDEX IF NOT EXISTS idx_inv_batches_branch_prod ON inventory_batches(branch_id, product_id);
CREATE INDEX IF NOT EXISTS idx_inv_batches_expiry      ON inventory_batches(best_before_date);
CREATE INDEX IF NOT EXISTS idx_inv_batches_barcode     ON inventory_batches(barcode);

-- Expand stock_movements movement_type + link optional batch_id
DO $$
DECLARE
    cname TEXT;
BEGIN
    SELECT con.conname INTO cname
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    WHERE rel.relname = 'stock_movements'
      AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) LIKE '%movement_type%';

    IF cname IS NOT NULL THEN
        EXECUTE format('ALTER TABLE stock_movements DROP CONSTRAINT %I', cname);
    END IF;
END;
$$;

ALTER TABLE stock_movements
    ADD CONSTRAINT stock_movements_movement_type_check
    CHECK (movement_type IN (
        'SALE', 'RETURN', 'CANCEL_RESTORE', 'CATERING', 'PURCHASE', 'ADJUSTMENT',
        'OPENING', 'PRODUCTION_CONSUME', 'PRODUCTION_OUTPUT',
        'TRANSFER_OUT', 'TRANSFER_IN', 'TRANSFER_SHORTAGE', 'TRANSFER_DAMAGE',
        'WASTAGE', 'COUNT_CORRECTION'
    ));

ALTER TABLE stock_movements
    ADD COLUMN IF NOT EXISTS batch_id INTEGER NULL REFERENCES inventory_batches(id) ON DELETE SET NULL;

-- Replace table-level UNIQUE with batch-aware unique index (backwards-compatible when batch_id IS NULL)
DO $$
DECLARE
    cname TEXT;
BEGIN
    SELECT con.conname INTO cname
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    WHERE rel.relname = 'stock_movements'
      AND con.contype = 'u'
      AND pg_get_constraintdef(con.oid) LIKE '%reference_type%';

    IF cname IS NOT NULL THEN
        EXECUTE format('ALTER TABLE stock_movements DROP CONSTRAINT %I', cname);
    END IF;
END;
$$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_stock_movements_ref_batch
    ON stock_movements (reference_type, reference_id, product_id, movement_type, COALESCE(batch_id, 0));

CREATE INDEX IF NOT EXISTS idx_stock_movements_batch_id ON stock_movements(batch_id);

-- 5. GST Split (CGST / SGST / IGST) & HSN/SAC across Sales, Catering, Purchases
ALTER TABLE sales_invoices
    ADD COLUMN IF NOT EXISTS document_type   VARCHAR(25)    NOT NULL DEFAULT 'TAX_INVOICE',
    ADD COLUMN IF NOT EXISTS supply_type     VARCHAR(15)    NOT NULL DEFAULT 'INTRA_STATE',
    ADD COLUMN IF NOT EXISTS place_of_supply VARCHAR(60)    NOT NULL DEFAULT 'Andhra Pradesh',
    ADD COLUMN IF NOT EXISTS cgst_amount     NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (cgst_amount >= 0),
    ADD COLUMN IF NOT EXISTS sgst_amount     NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (sgst_amount >= 0),
    ADD COLUMN IF NOT EXISTS igst_amount     NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (igst_amount >= 0);

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sales_invoices_document_type_check') THEN
        ALTER TABLE sales_invoices
            ADD CONSTRAINT sales_invoices_document_type_check
            CHECK (document_type IN ('TAX_INVOICE', 'CREDIT_NOTE', 'DEBIT_NOTE', 'DELIVERY_CHALLAN'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sales_invoices_supply_type_check') THEN
        ALTER TABLE sales_invoices
            ADD CONSTRAINT sales_invoices_supply_type_check
            CHECK (supply_type IN ('INTRA_STATE', 'INTER_STATE'));
    END IF;
END;
$$;

ALTER TABLE sales_invoice_items
    ADD COLUMN IF NOT EXISTS hsn_sac_code VARCHAR(12)    NULL,
    ADD COLUMN IF NOT EXISTS batch_id     INTEGER        NULL REFERENCES inventory_batches(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS cgst_percent NUMERIC(5, 2)  NOT NULL DEFAULT 0 CHECK (cgst_percent >= 0 AND cgst_percent <= 100),
    ADD COLUMN IF NOT EXISTS sgst_percent NUMERIC(5, 2)  NOT NULL DEFAULT 0 CHECK (sgst_percent >= 0 AND sgst_percent <= 100),
    ADD COLUMN IF NOT EXISTS igst_percent NUMERIC(5, 2)  NOT NULL DEFAULT 0 CHECK (igst_percent >= 0 AND igst_percent <= 100),
    ADD COLUMN IF NOT EXISTS cgst_amount  NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (cgst_amount >= 0),
    ADD COLUMN IF NOT EXISTS sgst_amount  NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (sgst_amount >= 0),
    ADD COLUMN IF NOT EXISTS igst_amount  NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (igst_amount >= 0);

ALTER TABLE catering_quotations
    ADD COLUMN IF NOT EXISTS sac_code        VARCHAR(12)    NOT NULL DEFAULT '996334',
    ADD COLUMN IF NOT EXISTS supply_type     VARCHAR(15)    NOT NULL DEFAULT 'INTRA_STATE',
    ADD COLUMN IF NOT EXISTS place_of_supply VARCHAR(60)    NOT NULL DEFAULT 'Andhra Pradesh',
    ADD COLUMN IF NOT EXISTS cgst_amount     NUMERIC(14, 2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS sgst_amount     NUMERIC(14, 2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS igst_amount     NUMERIC(14, 2) NOT NULL DEFAULT 0;

ALTER TABLE catering_bookings
    ADD COLUMN IF NOT EXISTS sac_code        VARCHAR(12)    NOT NULL DEFAULT '996334',
    ADD COLUMN IF NOT EXISTS supply_type     VARCHAR(15)    NOT NULL DEFAULT 'INTRA_STATE',
    ADD COLUMN IF NOT EXISTS place_of_supply VARCHAR(60)    NOT NULL DEFAULT 'Andhra Pradesh',
    ADD COLUMN IF NOT EXISTS cgst_amount     NUMERIC(14, 2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS sgst_amount     NUMERIC(14, 2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS igst_amount     NUMERIC(14, 2) NOT NULL DEFAULT 0;

ALTER TABLE purchase_invoices
    ADD COLUMN IF NOT EXISTS supplier_invoice_no VARCHAR(60)    NULL,
    ADD COLUMN IF NOT EXISTS supply_type         VARCHAR(15)    NOT NULL DEFAULT 'INTRA_STATE',
    ADD COLUMN IF NOT EXISTS place_of_supply     VARCHAR(60)    NOT NULL DEFAULT 'Andhra Pradesh',
    ADD COLUMN IF NOT EXISTS cgst_amount         NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (cgst_amount >= 0),
    ADD COLUMN IF NOT EXISTS sgst_amount         NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (sgst_amount >= 0),
    ADD COLUMN IF NOT EXISTS igst_amount         NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (igst_amount >= 0);

-- 6. Day Close Cash Denomination Count
ALTER TABLE pos_sessions
    ADD COLUMN IF NOT EXISTS denomination_json JSONB NULL;

-- 7. Counter & Party Ledger Dimensions on Journal Lines
ALTER TABLE journal_entry_lines
    ADD COLUMN IF NOT EXISTS pos_counter_id INTEGER NULL REFERENCES pos_counters(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS customer_id    INTEGER NULL REFERENCES customers(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS supplier_id    INTEGER NULL REFERENCES suppliers(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_jel_pos_counter ON journal_entry_lines(pos_counter_id);
CREATE INDEX IF NOT EXISTS idx_jel_customer    ON journal_entry_lines(customer_id);
CREATE INDEX IF NOT EXISTS idx_jel_supplier    ON journal_entry_lines(supplier_id);

-- 8. Tamper-Proof Append-Only Audit Trail
ALTER TABLE user_activity_logs
    ADD COLUMN IF NOT EXISTS entity_type VARCHAR(50) NULL,
    ADD COLUMN IF NOT EXISTS entity_id   INTEGER     NULL,
    ADD COLUMN IF NOT EXISTS prev_hash   CHAR(64)    NULL,
    ADD COLUMN IF NOT EXISTS row_hash    CHAR(64)    NULL;

CREATE INDEX IF NOT EXISTS idx_user_activity_entity ON user_activity_logs(entity_type, entity_id);

CREATE OR REPLACE FUNCTION prevent_audit_log_mutation()
RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Audit log records are tamper-proof and cannot be deleted.';
    END IF;

    IF TG_OP = 'UPDATE' THEN
        -- Allow PostgreSQL FK ON DELETE SET NULL on user_id / actor_user_id ONLY,
        -- while blocking every other modification to audit log history.
        IF (
            NEW.id = OLD.id
            AND NEW.activity_type = OLD.activity_type
            AND NEW.description = OLD.description
            AND NEW.ip_address IS NOT DISTINCT FROM OLD.ip_address
            AND NEW.created_at = OLD.created_at
            AND NEW.entity_type IS NOT DISTINCT FROM OLD.entity_type
            AND NEW.entity_id IS NOT DISTINCT FROM OLD.entity_id
            AND NEW.prev_hash IS NOT DISTINCT FROM OLD.prev_hash
            AND NEW.row_hash IS NOT DISTINCT FROM OLD.row_hash
            AND (NEW.user_id IS NOT DISTINCT FROM OLD.user_id OR NEW.user_id IS NULL)
            AND (NEW.actor_user_id IS NOT DISTINCT FROM OLD.actor_user_id OR NEW.actor_user_id IS NULL)
        ) THEN
            RETURN NEW;
        END IF;

        RAISE EXCEPTION 'Audit log records are tamper-proof and cannot be modified.';
    END IF;

    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_audit_log_immutable') THEN
        CREATE TRIGGER trg_audit_log_immutable
            BEFORE UPDATE OR DELETE ON user_activity_logs
            FOR EACH ROW EXECUTE FUNCTION prevent_audit_log_mutation();
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_company_profile_updated_at') THEN
        CREATE TRIGGER trg_company_profile_updated_at
            BEFORE UPDATE ON company_profile FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_inventory_batches_updated_at') THEN
        CREATE TRIGGER trg_inventory_batches_updated_at
            BEFORE UPDATE ON inventory_batches FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    END IF;
END;
$$;
