-- ============================================================================
-- Migration: 006_accounting.sql
-- Module   : Module 4 – Accounting Management System
-- Tables   : account_categories, chart_of_accounts, bank_accounts,
--            journal_entries, journal_entry_lines, expenses, expense_approvals,
--            payment_vouchers, receipt_vouchers, bank_reconciliations,
--            bank_reconciliation_matches
-- ============================================================================

CREATE TABLE IF NOT EXISTS account_categories (
    id              SERIAL PRIMARY KEY,
    category_code   VARCHAR(20)  NOT NULL UNIQUE
                    CHECK (category_code IN ('ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE')),
    category_name   VARCHAR(80)  NOT NULL,
    normal_balance  VARCHAR(10)  NOT NULL CHECK (normal_balance IN ('DEBIT', 'CREDIT'))
);

CREATE TABLE IF NOT EXISTS chart_of_accounts (
    id                SERIAL PRIMARY KEY,
    account_code      VARCHAR(30)  NOT NULL UNIQUE,
    account_name      VARCHAR(150) NOT NULL,
    category_id       INTEGER      NOT NULL REFERENCES account_categories(id) ON DELETE RESTRICT,
    parent_account_id INTEGER      NULL REFERENCES chart_of_accounts(id) ON DELETE RESTRICT,
    account_subtype   VARCHAR(30)  NOT NULL DEFAULT 'OTHER'
                      CHECK (account_subtype IN (
                          'CASH', 'BANK', 'RECEIVABLE', 'PAYABLE', 'INVENTORY',
                          'TAX_OUTPUT', 'TAX_INPUT', 'SALES', 'CATERING_INCOME',
                          'COGS', 'EXPENSE', 'CAPITAL', 'RETAINED_EARNINGS', 'OTHER'
                      )),
    is_system         BOOLEAN      NOT NULL DEFAULT FALSE,
    is_active         BOOLEAN      NOT NULL DEFAULT TRUE,
    description       TEXT         NULL,
    created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_coa_category ON chart_of_accounts(category_id);
CREATE INDEX IF NOT EXISTS idx_coa_subtype  ON chart_of_accounts(account_subtype);

CREATE TABLE IF NOT EXISTS bank_accounts (
    id                    SERIAL PRIMARY KEY,
    account_id            INTEGER      NOT NULL UNIQUE REFERENCES chart_of_accounts(id) ON DELETE RESTRICT,
    bank_name             VARCHAR(120) NOT NULL,
    account_number_masked VARCHAR(40)  NOT NULL,
    ifsc_code             VARCHAR(20)  NULL,
    branch_name           VARCHAR(120) NULL,
    is_active             BOOLEAN      NOT NULL DEFAULT TRUE,
    created_at            TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at            TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- Double-Entry Journal Entries
CREATE TABLE IF NOT EXISTS journal_entries (
    id                SERIAL PRIMARY KEY,
    journal_number    VARCHAR(60)    NOT NULL UNIQUE,
    entry_date        DATE           NOT NULL,
    reference_number  VARCHAR(100)   NULL,
    description       TEXT           NOT NULL,
    source_type       VARCHAR(40)    NULL,
    source_id         INTEGER        NULL,
    branch_id         INTEGER        NULL REFERENCES branches(id) ON DELETE SET NULL,
    status            VARCHAR(20)    NOT NULL DEFAULT 'DRAFT'
                      CHECK (status IN ('DRAFT', 'POSTED', 'REVERSED')),
    reversed_entry_id INTEGER        NULL REFERENCES journal_entries(id) ON DELETE RESTRICT,
    reversal_reason   TEXT           NULL,
    total_debit       NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (total_debit >= 0),
    total_credit      NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (total_credit >= 0),
    posted_by         INTEGER        NULL REFERENCES users(id) ON DELETE SET NULL,
    posted_at         TIMESTAMPTZ    NULL,
    created_by        INTEGER        NULL REFERENCES users(id) ON DELETE SET NULL,
    created_at        TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ    NOT NULL DEFAULT NOW()
);

-- Prevent duplicate accounting entries for the same source transaction
CREATE UNIQUE INDEX IF NOT EXISTS uq_journal_source_active
    ON journal_entries (source_type, source_id)
    WHERE source_type IS NOT NULL AND source_id IS NOT NULL AND status <> 'REVERSED';

CREATE INDEX IF NOT EXISTS idx_journals_date   ON journal_entries(entry_date DESC);
CREATE INDEX IF NOT EXISTS idx_journals_status ON journal_entries(status);
CREATE INDEX IF NOT EXISTS idx_journals_branch ON journal_entries(branch_id);

-- Normalized Journal Entry Lines
CREATE TABLE IF NOT EXISTS journal_entry_lines (
    id               SERIAL PRIMARY KEY,
    journal_entry_id INTEGER        NOT NULL REFERENCES journal_entries(id) ON DELETE CASCADE,
    account_id       INTEGER        NOT NULL REFERENCES chart_of_accounts(id) ON DELETE RESTRICT,
    branch_id        INTEGER        NULL REFERENCES branches(id) ON DELETE SET NULL,
    debit_amount     NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (debit_amount >= 0),
    credit_amount    NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (credit_amount >= 0),
    line_description TEXT           NULL,
    CHECK (
        (debit_amount > 0 AND credit_amount = 0)
        OR (credit_amount > 0 AND debit_amount = 0)
    )
);
CREATE INDEX IF NOT EXISTS idx_jel_journal ON journal_entry_lines(journal_entry_id);
CREATE INDEX IF NOT EXISTS idx_jel_account ON journal_entry_lines(account_id);
CREATE INDEX IF NOT EXISTS idx_jel_branch  ON journal_entry_lines(branch_id);

-- Expense Management
CREATE TABLE IF NOT EXISTS expenses (
    id                 SERIAL PRIMARY KEY,
    expense_number     VARCHAR(60)    NOT NULL UNIQUE,
    expense_date       DATE           NOT NULL,
    account_id         INTEGER        NOT NULL REFERENCES chart_of_accounts(id) ON DELETE RESTRICT,
    payment_account_id INTEGER        NULL REFERENCES chart_of_accounts(id) ON DELETE RESTRICT,
    payment_method_id  INTEGER        NULL REFERENCES payment_methods(id) ON DELETE SET NULL,
    branch_id          INTEGER        NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
    supplier_id        INTEGER        NULL REFERENCES suppliers(id) ON DELETE SET NULL,
    amount             NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
    tax_amount         NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
    total_amount       NUMERIC(14, 2) NOT NULL CHECK (total_amount > 0),
    reference_number   VARCHAR(100)   NULL,
    description        TEXT           NOT NULL,
    attachment_url     TEXT           NULL,
    status             VARCHAR(20)    NOT NULL DEFAULT 'DRAFT'
                       CHECK (status IN ('DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED', 'PAID')),
    submitted_at       TIMESTAMPTZ    NULL,
    approved_by        INTEGER        NULL REFERENCES users(id) ON DELETE SET NULL,
    approved_at        TIMESTAMPTZ    NULL,
    rejection_reason   TEXT           NULL,
    journal_entry_id   INTEGER        NULL REFERENCES journal_entries(id) ON DELETE SET NULL,
    created_by         INTEGER        NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    created_at         TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    updated_at         TIMESTAMPTZ    NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_expenses_branch ON expenses(branch_id);
CREATE INDEX IF NOT EXISTS idx_expenses_status ON expenses(status);
CREATE INDEX IF NOT EXISTS idx_expenses_date   ON expenses(expense_date DESC);

CREATE TABLE IF NOT EXISTS expense_approvals (
    id          SERIAL PRIMARY KEY,
    expense_id  INTEGER     NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
    action      VARCHAR(20) NOT NULL CHECK (action IN ('SUBMITTED', 'APPROVED', 'REJECTED', 'PAID')),
    notes       TEXT        NULL,
    acted_by    INTEGER     NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Payment Vouchers
CREATE TABLE IF NOT EXISTS payment_vouchers (
    id                  SERIAL PRIMARY KEY,
    voucher_number      VARCHAR(60)    NOT NULL UNIQUE,
    voucher_date        DATE           NOT NULL,
    paid_to             VARCHAR(150)   NOT NULL,
    debit_account_id    INTEGER        NOT NULL REFERENCES chart_of_accounts(id) ON DELETE RESTRICT,
    credit_account_id   INTEGER        NOT NULL REFERENCES chart_of_accounts(id) ON DELETE RESTRICT,
    payment_method_id   INTEGER        NOT NULL REFERENCES payment_methods(id) ON DELETE RESTRICT,
    branch_id           INTEGER        NULL REFERENCES branches(id) ON DELETE SET NULL,
    amount              NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
    reference_number    VARCHAR(100)   NULL,
    description         TEXT           NULL,
    attachment_url      TEXT           NULL,
    supplier_id         INTEGER        NULL REFERENCES suppliers(id) ON DELETE SET NULL,
    purchase_invoice_id INTEGER        NULL REFERENCES purchase_invoices(id) ON DELETE SET NULL,
    expense_id          INTEGER        NULL REFERENCES expenses(id) ON DELETE SET NULL,
    journal_entry_id    INTEGER        NULL REFERENCES journal_entries(id) ON DELETE SET NULL,
    created_by          INTEGER        NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    created_at          TIMESTAMPTZ    NOT NULL DEFAULT NOW()
);

-- Receipt Vouchers
CREATE TABLE IF NOT EXISTS receipt_vouchers (
    id                SERIAL PRIMARY KEY,
    voucher_number    VARCHAR(60)    NOT NULL UNIQUE,
    voucher_date      DATE           NOT NULL,
    received_from     VARCHAR(150)   NOT NULL,
    debit_account_id  INTEGER        NOT NULL REFERENCES chart_of_accounts(id) ON DELETE RESTRICT,
    credit_account_id INTEGER        NOT NULL REFERENCES chart_of_accounts(id) ON DELETE RESTRICT,
    payment_method_id INTEGER        NOT NULL REFERENCES payment_methods(id) ON DELETE RESTRICT,
    branch_id         INTEGER        NULL REFERENCES branches(id) ON DELETE SET NULL,
    amount            NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
    reference_number  VARCHAR(100)   NULL,
    description       TEXT           NULL,
    customer_id       INTEGER        NULL REFERENCES customers(id) ON DELETE SET NULL,
    invoice_id        INTEGER        NULL REFERENCES sales_invoices(id) ON DELETE SET NULL,
    journal_entry_id  INTEGER        NULL REFERENCES journal_entries(id) ON DELETE SET NULL,
    created_by        INTEGER        NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    created_at        TIMESTAMPTZ    NOT NULL DEFAULT NOW()
);

-- Bank Reconciliations
CREATE TABLE IF NOT EXISTS bank_reconciliations (
    id                     SERIAL PRIMARY KEY,
    reconciliation_number  VARCHAR(60)    NOT NULL UNIQUE,
    bank_account_id        INTEGER        NOT NULL REFERENCES bank_accounts(id) ON DELETE RESTRICT,
    statement_start_date   DATE           NOT NULL,
    statement_end_date     DATE           NOT NULL,
    opening_balance        NUMERIC(14, 2) NOT NULL DEFAULT 0,
    closing_balance        NUMERIC(14, 2) NOT NULL DEFAULT 0,
    system_closing_balance NUMERIC(14, 2) NOT NULL DEFAULT 0,
    difference_amount      NUMERIC(14, 2) NOT NULL DEFAULT 0,
    status                 VARCHAR(20)    NOT NULL DEFAULT 'IN_PROGRESS'
                           CHECK (status IN ('IN_PROGRESS', 'RECONCILED')),
    notes                  TEXT           NULL,
    reconciled_by          INTEGER        NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    reconciled_at          TIMESTAMPTZ    NULL,
    created_at             TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    updated_at             TIMESTAMPTZ    NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS bank_reconciliation_matches (
    id                SERIAL PRIMARY KEY,
    reconciliation_id INTEGER        NOT NULL REFERENCES bank_reconciliations(id) ON DELETE CASCADE,
    journal_line_id   INTEGER        NOT NULL REFERENCES journal_entry_lines(id) ON DELETE RESTRICT,
    statement_date    DATE           NOT NULL,
    statement_amount  NUMERIC(14, 2) NOT NULL,
    matched_at        TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    UNIQUE (reconciliation_id, journal_line_id)
);

-- updated_at triggers
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_coa_updated_at') THEN
        CREATE TRIGGER trg_coa_updated_at BEFORE UPDATE ON chart_of_accounts FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_bank_accounts_updated_at') THEN
        CREATE TRIGGER trg_bank_accounts_updated_at BEFORE UPDATE ON bank_accounts FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_journals_updated_at') THEN
        CREATE TRIGGER trg_journals_updated_at BEFORE UPDATE ON journal_entries FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_expenses_updated_at') THEN
        CREATE TRIGGER trg_expenses_updated_at BEFORE UPDATE ON expenses FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_bank_reconciliations_updated_at') THEN
        CREATE TRIGGER trg_bank_reconciliations_updated_at BEFORE UPDATE ON bank_reconciliations FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    END IF;
END;
$$;
