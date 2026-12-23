-- ============================================================================
-- Migration: 012_gst_reports_and_gap_closure.sql
-- Module   : GST & Reports + Modules 1-4 SOW Gap Closure
-- Adds     :
--   1. contra_vouchers (Cash <-> Bank / Bank <-> Bank double-entry transfers)
--   2. customer_payments (AR collections against CREDIT / unpaid invoices)
--   3. sales_returns CGST/SGST/IGST split & supply_type columns
--   4. pos_sessions reopening audit columns (reopened_by, reopened_at, reopen_reason)
--   5. sales_invoices.supply_state_code + customer_id/pos_counter_id indexes
--   6. Performance indexes for GST, Document Register, Day Book, Cash Book, Party Ledger
-- Preserves all existing records & tables (001-011 untouched).
-- ============================================================================

-- 1. Contra Vouchers (Cash <-> Bank, Bank <-> Bank)
CREATE TABLE IF NOT EXISTS contra_vouchers (
    id                SERIAL PRIMARY KEY,
    voucher_number    VARCHAR(60)    NOT NULL UNIQUE,
    voucher_date      DATE           NOT NULL DEFAULT CURRENT_DATE,
    from_account_id   INTEGER        NOT NULL REFERENCES chart_of_accounts(id) ON DELETE RESTRICT,
    to_account_id     INTEGER        NOT NULL REFERENCES chart_of_accounts(id) ON DELETE RESTRICT,
    branch_id         INTEGER        NULL REFERENCES branches(id) ON DELETE SET NULL,
    pos_counter_id    INTEGER        NULL REFERENCES pos_counters(id) ON DELETE SET NULL,
    amount            NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
    reference_number  VARCHAR(100)   NULL,
    narration         TEXT           NOT NULL,
    idempotency_key   VARCHAR(100)   NULL UNIQUE,
    status            VARCHAR(20)    NOT NULL DEFAULT 'POSTED'
                      CHECK (status IN ('POSTED', 'REVERSED')),
    journal_entry_id  INTEGER        NULL REFERENCES journal_entries(id) ON DELETE SET NULL,
    created_by        INTEGER        NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    created_at        TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    CHECK (from_account_id <> to_account_id)
);

CREATE INDEX IF NOT EXISTS idx_contra_date   ON contra_vouchers(voucher_date DESC);
CREATE INDEX IF NOT EXISTS idx_contra_branch ON contra_vouchers(branch_id);

-- 2. Customer AR Payments (subsequent collections for CREDIT / partially paid invoices)
CREATE TABLE IF NOT EXISTS customer_payments (
    id                  SERIAL PRIMARY KEY,
    payment_reference   VARCHAR(60)    NOT NULL UNIQUE,
    invoice_id          INTEGER        NOT NULL REFERENCES sales_invoices(id) ON DELETE RESTRICT,
    customer_id         INTEGER        NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
    branch_id           INTEGER        NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
    pos_counter_id      INTEGER        NULL REFERENCES pos_counters(id) ON DELETE SET NULL,
    payment_method_id   INTEGER        NOT NULL REFERENCES payment_methods(id) ON DELETE RESTRICT,
    payment_method_code VARCHAR(30)    NOT NULL,
    amount              NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
    reference_number    VARCHAR(100)   NULL,
    payment_date        DATE           NOT NULL DEFAULT CURRENT_DATE,
    notes               TEXT           NULL,
    idempotency_key     VARCHAR(100)   NULL UNIQUE,
    journal_entry_id    INTEGER        NULL REFERENCES journal_entries(id) ON DELETE SET NULL,
    received_by         INTEGER        NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    created_at          TIMESTAMPTZ    NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cust_pay_invoice  ON customer_payments(invoice_id);
CREATE INDEX IF NOT EXISTS idx_cust_pay_customer ON customer_payments(customer_id);
CREATE INDEX IF NOT EXISTS idx_cust_pay_date     ON customer_payments(payment_date DESC);

-- 3. Sales Returns CGST / SGST / IGST Split + Place of Supply
ALTER TABLE sales_returns
    ADD COLUMN IF NOT EXISTS supply_type     VARCHAR(15)    NOT NULL DEFAULT 'INTRA_STATE',
    ADD COLUMN IF NOT EXISTS place_of_supply VARCHAR(60)    NOT NULL DEFAULT 'Andhra Pradesh',
    ADD COLUMN IF NOT EXISTS cgst_amount     NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (cgst_amount >= 0),
    ADD COLUMN IF NOT EXISTS sgst_amount     NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (sgst_amount >= 0),
    ADD COLUMN IF NOT EXISTS igst_amount     NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (igst_amount >= 0);

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sales_returns_supply_type_check') THEN
        ALTER TABLE sales_returns
            ADD CONSTRAINT sales_returns_supply_type_check
            CHECK (supply_type IN ('INTRA_STATE', 'INTER_STATE'));
    END IF;
END;
$$;

-- 4. Sales Invoices GST / Series tracking helpers
ALTER TABLE sales_invoices
    ADD COLUMN IF NOT EXISTS place_of_supply_code VARCHAR(5)  NULL,
    ADD COLUMN IF NOT EXISTS series_prefix        VARCHAR(30) NULL,
    ADD COLUMN IF NOT EXISTS financial_year       VARCHAR(10) NULL,
    ADD COLUMN IF NOT EXISTS sac_code             VARCHAR(12) NULL;

-- Backfill legacy rows' CGST/SGST split cleanly ONLY where split columns are all 0 and tax_amount > 0
-- (Uses exact paise half-split matching intra-state default of existing Andhra Pradesh invoices)
UPDATE sales_invoices
SET cgst_amount = FLOOR((tax_amount * 100) / 2.0) / 100.0,
    sgst_amount = tax_amount - (FLOOR((tax_amount * 100) / 2.0) / 100.0),
    igst_amount = 0
WHERE tax_amount > 0
  AND cgst_amount = 0
  AND sgst_amount = 0
  AND igst_amount = 0
  AND supply_type = 'INTRA_STATE';

UPDATE sales_invoice_items sii
SET hsn_sac_code = COALESCE(sii.hsn_sac_code, p.hsn_sac_code),
    cgst_percent = CASE WHEN sii.cgst_percent = 0 AND sii.sgst_percent = 0 AND sii.igst_percent = 0 THEN ROUND(sii.tax_percent / 2.0, 2) ELSE sii.cgst_percent END,
    sgst_percent = CASE WHEN sii.cgst_percent = 0 AND sii.sgst_percent = 0 AND sii.igst_percent = 0 THEN ROUND(sii.tax_percent / 2.0, 2) ELSE sii.sgst_percent END,
    cgst_amount  = CASE WHEN sii.cgst_amount = 0 AND sii.sgst_amount = 0 AND sii.igst_amount = 0 AND sii.tax_amount > 0 THEN FLOOR((sii.tax_amount * 100) / 2.0) / 100.0 ELSE sii.cgst_amount END,
    sgst_amount  = CASE WHEN sii.cgst_amount = 0 AND sii.sgst_amount = 0 AND sii.igst_amount = 0 AND sii.tax_amount > 0 THEN sii.tax_amount - (FLOOR((sii.tax_amount * 100) / 2.0) / 100.0) ELSE sii.sgst_amount END
FROM products p
WHERE p.id = sii.product_id
  AND sii.hsn_sac_code IS NULL;

-- Backfill catering invoice SAC code 996334 where applicable
UPDATE sales_invoices
SET sac_code = '996334'
WHERE source_type = 'CATERING' AND sac_code IS NULL;

-- Backfill sales_returns CGST/SGST for legacy rows
UPDATE sales_returns
SET cgst_amount = FLOOR((tax_amount * 100) / 2.0) / 100.0,
    sgst_amount = tax_amount - (FLOOR((tax_amount * 100) / 2.0) / 100.0),
    igst_amount = 0
WHERE tax_amount > 0
  AND cgst_amount = 0
  AND sgst_amount = 0
  AND igst_amount = 0;

-- 5. POS Sessions reopening audit trail
ALTER TABLE pos_sessions
    ADD COLUMN IF NOT EXISTS reopened_by   INTEGER     NULL REFERENCES users(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS reopened_at   TIMESTAMPTZ NULL,
    ADD COLUMN IF NOT EXISTS reopen_reason TEXT        NULL;

-- 6. Reporting indexes
CREATE INDEX IF NOT EXISTS idx_sales_inv_billed_date ON sales_invoices (billed_at DESC);
CREATE INDEX IF NOT EXISTS idx_sales_inv_branch_date ON sales_invoices (branch_id, billed_at DESC);
CREATE INDEX IF NOT EXISTS idx_sales_inv_customer    ON sales_invoices (customer_id);
CREATE INDEX IF NOT EXISTS idx_sales_inv_fy_prefix   ON sales_invoices (financial_year, series_prefix);
CREATE INDEX IF NOT EXISTS idx_sales_items_hsn       ON sales_invoice_items (hsn_sac_code);
CREATE INDEX IF NOT EXISTS idx_sales_ret_date        ON sales_returns (returned_at DESC);
CREATE INDEX IF NOT EXISTS idx_catering_pay_date     ON catering_payments (payment_date DESC);

-- updated_at trigger for contra_vouchers
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_contra_vouchers_updated_at') THEN
        CREATE TRIGGER trg_contra_vouchers_updated_at
            BEFORE UPDATE ON contra_vouchers FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    END IF;
END;
$$;
