-- ============================================================================
-- Migration: 004_pos_billing.sql
-- Module   : Module 2 – POS Billing System
-- Tables   : pos_sessions, sales_invoices (shared w/ Catering),
--            sales_invoice_items, sales_payments, held_bills,
--            sales_returns, sales_return_items, bill_reprint_logs
-- ============================================================================

-- POS Counter Sessions (Day Opening / Day Closing)
CREATE TABLE IF NOT EXISTS pos_sessions (
    id                      SERIAL PRIMARY KEY,
    session_number          VARCHAR(50)    NOT NULL UNIQUE,
    branch_id               INTEGER        NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
    pos_counter_id          INTEGER        NOT NULL REFERENCES pos_counters(id) ON DELETE RESTRICT,
    cashier_user_id         INTEGER        NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    status                  VARCHAR(20)    NOT NULL DEFAULT 'OPEN'
                            CHECK (status IN ('OPEN', 'CLOSED', 'REVIEWED')),
    opening_cash            NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (opening_cash >= 0),
    opened_at               TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    expected_cash           NUMERIC(12, 2) NULL,
    actual_cash             NUMERIC(12, 2) NULL CHECK (actual_cash IS NULL OR actual_cash >= 0),
    cash_difference         NUMERIC(12, 2) NULL,
    total_cash_sales        NUMERIC(14, 2) NOT NULL DEFAULT 0,
    total_upi_sales         NUMERIC(14, 2) NOT NULL DEFAULT 0,
    total_card_sales        NUMERIC(14, 2) NOT NULL DEFAULT 0,
    total_other_sales       NUMERIC(14, 2) NOT NULL DEFAULT 0,
    total_refunds           NUMERIC(14, 2) NOT NULL DEFAULT 0,
    total_cancelled_amount  NUMERIC(14, 2) NOT NULL DEFAULT 0,
    completed_bill_count    INTEGER        NOT NULL DEFAULT 0,
    closing_notes           TEXT           NULL,
    closed_by               INTEGER        NULL REFERENCES users(id) ON DELETE SET NULL,
    closed_at               TIMESTAMPTZ    NULL,
    reviewed_by             INTEGER        NULL REFERENCES users(id) ON DELETE SET NULL,
    reviewed_at             TIMESTAMPTZ    NULL,
    created_at              TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ    NOT NULL DEFAULT NOW()
);

-- Enforce at DB level: at most one OPEN session per POS counter
CREATE UNIQUE INDEX IF NOT EXISTS uq_pos_sessions_open_counter
    ON pos_sessions (pos_counter_id)
    WHERE status = 'OPEN';

CREATE INDEX IF NOT EXISTS idx_pos_sessions_branch  ON pos_sessions(branch_id);
CREATE INDEX IF NOT EXISTS idx_pos_sessions_cashier ON pos_sessions(cashier_user_id);
CREATE INDEX IF NOT EXISTS idx_pos_sessions_status  ON pos_sessions(status);

-- Shared Sales Invoices (POS Bills + Catering Final Invoices)
CREATE TABLE IF NOT EXISTS sales_invoices (
    id                  SERIAL PRIMARY KEY,
    invoice_number      VARCHAR(60)    NOT NULL UNIQUE,
    source_type         VARCHAR(20)    NOT NULL DEFAULT 'POS'
                        CHECK (source_type IN ('POS', 'CATERING')),
    source_id           INTEGER        NULL,
    pos_session_id      INTEGER        NULL REFERENCES pos_sessions(id) ON DELETE RESTRICT,
    branch_id           INTEGER        NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
    pos_counter_id      INTEGER        NULL REFERENCES pos_counters(id) ON DELETE RESTRICT,
    cashier_user_id     INTEGER        NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    customer_id         INTEGER        NULL REFERENCES customers(id) ON DELETE SET NULL,
    idempotency_key     VARCHAR(100)   NULL UNIQUE,
    subtotal            NUMERIC(14, 2) NOT NULL CHECK (subtotal >= 0),
    discount_amount     NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
    taxable_amount      NUMERIC(14, 2) NOT NULL CHECK (taxable_amount >= 0),
    tax_amount          NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
    extra_charges       NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (extra_charges >= 0),
    grand_total         NUMERIC(14, 2) NOT NULL CHECK (grand_total >= 0),
    paid_amount         NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
    change_amount       NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (change_amount >= 0),
    payment_status      VARCHAR(25)    NOT NULL DEFAULT 'PAID'
                        CHECK (payment_status IN ('UNPAID', 'PARTIALLY_PAID', 'PAID', 'PARTIALLY_REFUNDED', 'REFUNDED')),
    status              VARCHAR(20)    NOT NULL DEFAULT 'COMPLETED'
                        CHECK (status IN ('COMPLETED', 'CANCELLED')),
    cancel_reason       TEXT           NULL,
    cancelled_by        INTEGER        NULL REFERENCES users(id) ON DELETE SET NULL,
    cancelled_at        TIMESTAMPTZ    NULL,
    reprint_count       INTEGER        NOT NULL DEFAULT 0,
    notes               TEXT           NULL,
    billed_at           TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    created_at          TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ    NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_sales_inv_branch    ON sales_invoices(branch_id);
CREATE INDEX IF NOT EXISTS idx_sales_inv_counter   ON sales_invoices(pos_counter_id);
CREATE INDEX IF NOT EXISTS idx_sales_inv_session   ON sales_invoices(pos_session_id);
CREATE INDEX IF NOT EXISTS idx_sales_inv_customer  ON sales_invoices(customer_id);
CREATE INDEX IF NOT EXISTS idx_sales_inv_billed_at ON sales_invoices(billed_at DESC);
CREATE INDEX IF NOT EXISTS idx_sales_inv_status    ON sales_invoices(status);
CREATE INDEX IF NOT EXISTS idx_sales_inv_source    ON sales_invoices(source_type, source_id);

-- Sales Invoice Items
CREATE TABLE IF NOT EXISTS sales_invoice_items (
    id                  SERIAL PRIMARY KEY,
    invoice_id          INTEGER        NOT NULL REFERENCES sales_invoices(id) ON DELETE CASCADE,
    product_id          INTEGER        NULL REFERENCES products(id) ON DELETE SET NULL,
    product_name        VARCHAR(180)   NOT NULL,
    product_code        VARCHAR(60)    NULL,
    unit                VARCHAR(20)    NOT NULL DEFAULT 'PCS',
    quantity            NUMERIC(12, 3) NOT NULL CHECK (quantity > 0),
    unit_price          NUMERIC(12, 2) NOT NULL CHECK (unit_price >= 0),
    discount_percent    NUMERIC(5, 2)  NOT NULL DEFAULT 0 CHECK (discount_percent >= 0 AND discount_percent <= 100),
    discount_amount     NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
    taxable_amount      NUMERIC(14, 2) NOT NULL CHECK (taxable_amount >= 0),
    tax_percent         NUMERIC(5, 2)  NOT NULL DEFAULT 0 CHECK (tax_percent >= 0 AND tax_percent <= 100),
    tax_amount          NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
    line_total          NUMERIC(14, 2) NOT NULL CHECK (line_total >= 0),
    created_at          TIMESTAMPTZ    NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_sales_inv_items_invoice ON sales_invoice_items(invoice_id);

-- Sales Payments (supports single & split payments)
CREATE TABLE IF NOT EXISTS sales_payments (
    id                  SERIAL PRIMARY KEY,
    payment_reference   VARCHAR(60)    NOT NULL UNIQUE,
    invoice_id          INTEGER        NOT NULL REFERENCES sales_invoices(id) ON DELETE RESTRICT,
    payment_method_id   INTEGER        NOT NULL REFERENCES payment_methods(id) ON DELETE RESTRICT,
    payment_method_code VARCHAR(30)    NOT NULL,
    amount              NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
    reference_number    VARCHAR(100)   NULL,
    status              VARCHAR(20)    NOT NULL DEFAULT 'COMPLETED'
                        CHECK (status IN ('COMPLETED', 'REFUNDED', 'VOIDED')),
    payment_date        TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    received_by         INTEGER        NULL REFERENCES users(id) ON DELETE SET NULL,
    notes               TEXT           NULL,
    created_at          TIMESTAMPTZ    NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_sales_payments_invoice ON sales_payments(invoice_id);
CREATE INDEX IF NOT EXISTS idx_sales_payments_method  ON sales_payments(payment_method_code);

-- Held Bills
CREATE TABLE IF NOT EXISTS held_bills (
    id                   SERIAL PRIMARY KEY,
    hold_reference       VARCHAR(60)    NOT NULL UNIQUE,
    branch_id            INTEGER        NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
    pos_counter_id       INTEGER        NOT NULL REFERENCES pos_counters(id) ON DELETE RESTRICT,
    cashier_user_id      INTEGER        NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    customer_id          INTEGER        NULL REFERENCES customers(id) ON DELETE SET NULL,
    items_json           JSONB          NOT NULL,
    cart_discount_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (cart_discount_amount >= 0),
    notes                TEXT           NULL,
    status               VARCHAR(20)    NOT NULL DEFAULT 'HELD'
                         CHECK (status IN ('HELD', 'RESUMED', 'CANCELLED')),
    created_at           TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    updated_at           TIMESTAMPTZ    NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_held_bills_branch_counter ON held_bills(branch_id, pos_counter_id, status);

-- Sales Returns
CREATE TABLE IF NOT EXISTS sales_returns (
    id                          SERIAL PRIMARY KEY,
    return_number               VARCHAR(60)    NOT NULL UNIQUE,
    original_invoice_id         INTEGER        NOT NULL REFERENCES sales_invoices(id) ON DELETE RESTRICT,
    branch_id                   INTEGER        NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
    pos_counter_id              INTEGER        NULL REFERENCES pos_counters(id) ON DELETE RESTRICT,
    pos_session_id              INTEGER        NULL REFERENCES pos_sessions(id) ON DELETE SET NULL,
    reason                      TEXT           NOT NULL,
    refund_payment_method_id    INTEGER        NOT NULL REFERENCES payment_methods(id) ON DELETE RESTRICT,
    refund_payment_method_code  VARCHAR(30)    NOT NULL,
    refund_reference            VARCHAR(100)   NULL,
    subtotal                    NUMERIC(14, 2) NOT NULL CHECK (subtotal >= 0),
    tax_amount                  NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
    refund_amount               NUMERIC(14, 2) NOT NULL CHECK (refund_amount >= 0),
    restock_inventory           BOOLEAN        NOT NULL DEFAULT TRUE,
    status                      VARCHAR(20)    NOT NULL DEFAULT 'COMPLETED'
                                CHECK (status IN ('COMPLETED')),
    approved_by                 INTEGER        NULL REFERENCES users(id) ON DELETE SET NULL,
    processed_by                INTEGER        NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    returned_at                 TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    created_at                  TIMESTAMPTZ    NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_sales_returns_invoice ON sales_returns(original_invoice_id);
CREATE INDEX IF NOT EXISTS idx_sales_returns_branch  ON sales_returns(branch_id);

-- Sales Return Line Items
CREATE TABLE IF NOT EXISTS sales_return_items (
    id                  SERIAL PRIMARY KEY,
    return_id           INTEGER        NOT NULL REFERENCES sales_returns(id) ON DELETE CASCADE,
    invoice_item_id     INTEGER        NOT NULL REFERENCES sales_invoice_items(id) ON DELETE RESTRICT,
    product_id          INTEGER        NULL REFERENCES products(id) ON DELETE SET NULL,
    product_name        VARCHAR(180)   NOT NULL,
    quantity_returned   NUMERIC(12, 3) NOT NULL CHECK (quantity_returned > 0),
    unit_price          NUMERIC(12, 2) NOT NULL CHECK (unit_price >= 0),
    discount_amount     NUMERIC(12, 2) NOT NULL DEFAULT 0,
    tax_percent         NUMERIC(5, 2)  NOT NULL DEFAULT 0,
    tax_amount          NUMERIC(12, 2) NOT NULL DEFAULT 0,
    line_refund_amount  NUMERIC(14, 2) NOT NULL CHECK (line_refund_amount >= 0)
);
CREATE INDEX IF NOT EXISTS idx_sales_return_items_inv_item ON sales_return_items(invoice_item_id);

-- Reprint Audit Log
CREATE TABLE IF NOT EXISTS bill_reprint_logs (
    id              SERIAL PRIMARY KEY,
    invoice_id      INTEGER     NOT NULL REFERENCES sales_invoices(id) ON DELETE CASCADE,
    reprinted_by    INTEGER     NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    reason          TEXT        NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- updated_at triggers
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_pos_sessions_updated_at') THEN
        CREATE TRIGGER trg_pos_sessions_updated_at BEFORE UPDATE ON pos_sessions FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_sales_invoices_updated_at') THEN
        CREATE TRIGGER trg_sales_invoices_updated_at BEFORE UPDATE ON sales_invoices FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_held_bills_updated_at') THEN
        CREATE TRIGGER trg_held_bills_updated_at BEFORE UPDATE ON held_bills FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    END IF;
END;
$$;
