-- ============================================================================
-- Migration: 003_shared_master_and_inventory_foundation.sql
-- Purpose : Shared master-data & integration foundation for Modules 2, 3, 4:
--           customers, suppliers, product_categories, products,
--           branch_inventory, stock_movements, payment_methods,
--           purchase_invoices, supplier_payments, invoice_sequences.
--
-- COORDINATION NOTE:
-- These are single shared tables reused across POS, Catering, and Accounting
-- to prevent any duplicate customer, supplier, product, payment, or inventory
-- tables.
-- ============================================================================

-- Concurrency-safe atomic sequence table for invoice/voucher/reference numbers
CREATE TABLE IF NOT EXISTS invoice_sequences (
    sequence_key    VARCHAR(80) PRIMARY KEY,
    prefix          VARCHAR(30) NOT NULL,
    current_value   BIGINT      NOT NULL DEFAULT 0,
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Shared Payment Methods master
CREATE TABLE IF NOT EXISTS payment_methods (
    id              SERIAL PRIMARY KEY,
    method_code     VARCHAR(30)  NOT NULL UNIQUE,
    method_name     VARCHAR(80)  NOT NULL,
    is_digital      BOOLEAN      NOT NULL DEFAULT FALSE,
    is_active       BOOLEAN      NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- Shared Customers master (POS + Catering + Accounting)
CREATE TABLE IF NOT EXISTS customers (
    id              SERIAL PRIMARY KEY,
    customer_code   VARCHAR(40)  NOT NULL UNIQUE,
    full_name       VARCHAR(150) NOT NULL,
    phone           VARCHAR(25)  NULL,
    email           VARCHAR(180) NULL,
    billing_address TEXT         NULL,
    gstin           VARCHAR(20)  NULL,
    is_walk_in      BOOLEAN      NOT NULL DEFAULT FALSE,
    is_active       BOOLEAN      NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_customers_phone ON customers(phone);
CREATE INDEX IF NOT EXISTS idx_customers_name  ON customers(LOWER(full_name));

-- Shared Suppliers master (Inventory/Purchase + Accounting Payables)
CREATE TABLE IF NOT EXISTS suppliers (
    id              SERIAL PRIMARY KEY,
    supplier_code   VARCHAR(40)  NOT NULL UNIQUE,
    supplier_name   VARCHAR(150) NOT NULL,
    phone           VARCHAR(25)  NULL,
    email           VARCHAR(180) NULL,
    address         TEXT         NULL,
    gstin           VARCHAR(20)  NULL,
    is_active       BOOLEAN      NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- Product Categories
CREATE TABLE IF NOT EXISTS product_categories (
    id              SERIAL PRIMARY KEY,
    category_code   VARCHAR(40)  NOT NULL UNIQUE,
    category_name   VARCHAR(120) NOT NULL UNIQUE,
    is_active       BOOLEAN      NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- Shared Products master
CREATE TABLE IF NOT EXISTS products (
    id              SERIAL PRIMARY KEY,
    product_code    VARCHAR(50)    NOT NULL UNIQUE,
    barcode         VARCHAR(64)    NULL UNIQUE,
    product_name    VARCHAR(180)   NOT NULL,
    category_id     INTEGER        NULL REFERENCES product_categories(id) ON DELETE SET NULL,
    brand_id        INTEGER        NULL REFERENCES brands(id) ON DELETE SET NULL,
    unit            VARCHAR(20)    NOT NULL DEFAULT 'PCS',
    selling_price   NUMERIC(12, 2) NOT NULL CHECK (selling_price >= 0),
    cost_price      NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (cost_price >= 0),
    tax_percent     NUMERIC(5, 2)  NOT NULL DEFAULT 0 CHECK (tax_percent >= 0 AND tax_percent <= 100),
    image_url       TEXT           NULL,
    track_inventory BOOLEAN        NOT NULL DEFAULT TRUE,
    is_active       BOOLEAN        NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ    NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_products_category_id ON products(category_id);
CREATE INDEX IF NOT EXISTS idx_products_brand_id    ON products(brand_id);
CREATE INDEX IF NOT EXISTS idx_products_active      ON products(is_active);
CREATE INDEX IF NOT EXISTS idx_products_name_lower  ON products(LOWER(product_name));

-- Branch-level Inventory (single shared stock table for POS & Catering)
CREATE TABLE IF NOT EXISTS branch_inventory (
    id                SERIAL PRIMARY KEY,
    branch_id         INTEGER        NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
    product_id        INTEGER        NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    quantity_on_hand  NUMERIC(12, 3) NOT NULL DEFAULT 0,
    updated_at        TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    UNIQUE (branch_id, product_id)
);
CREATE INDEX IF NOT EXISTS idx_branch_inv_branch  ON branch_inventory(branch_id);
CREATE INDEX IF NOT EXISTS idx_branch_inv_product ON branch_inventory(product_id);

-- Stock movement ledger (prevents double deduction per reference)
CREATE TABLE IF NOT EXISTS stock_movements (
    id              BIGSERIAL PRIMARY KEY,
    branch_id       INTEGER        NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
    product_id      INTEGER        NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    movement_type   VARCHAR(30)    NOT NULL
                    CHECK (movement_type IN ('SALE', 'RETURN', 'CANCEL_RESTORE', 'CATERING', 'PURCHASE', 'ADJUSTMENT')),
    quantity_delta  NUMERIC(12, 3) NOT NULL,
    reference_type  VARCHAR(40)    NOT NULL,
    reference_id    INTEGER        NOT NULL,
    notes           TEXT           NULL,
    created_by      INTEGER        NULL REFERENCES users(id) ON DELETE SET NULL,
    created_at      TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    UNIQUE (reference_type, reference_id, product_id, movement_type)
);
CREATE INDEX IF NOT EXISTS idx_stock_movements_ref ON stock_movements(reference_type, reference_id);

-- Purchase Invoices (minimal shared contract for Accounting Supplier Payables)
CREATE TABLE IF NOT EXISTS purchase_invoices (
    id              SERIAL PRIMARY KEY,
    invoice_number  VARCHAR(60)    NOT NULL UNIQUE,
    supplier_id     INTEGER        NOT NULL REFERENCES suppliers(id) ON DELETE RESTRICT,
    branch_id       INTEGER        NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
    invoice_date    DATE           NOT NULL,
    due_date        DATE           NULL,
    subtotal        NUMERIC(14, 2) NOT NULL CHECK (subtotal >= 0),
    tax_amount      NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
    total_amount    NUMERIC(14, 2) NOT NULL CHECK (total_amount >= 0),
    paid_amount     NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
    payment_status  VARCHAR(25)    NOT NULL DEFAULT 'UNPAID'
                    CHECK (payment_status IN ('UNPAID', 'PARTIALLY_PAID', 'PAID')),
    notes           TEXT           NULL,
    created_by      INTEGER        NULL REFERENCES users(id) ON DELETE SET NULL,
    created_at      TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ    NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_purchase_inv_supplier ON purchase_invoices(supplier_id);
CREATE INDEX IF NOT EXISTS idx_purchase_inv_status   ON purchase_invoices(payment_status);

CREATE TABLE IF NOT EXISTS supplier_payments (
    id                  SERIAL PRIMARY KEY,
    payment_reference   VARCHAR(60)    NOT NULL UNIQUE,
    purchase_invoice_id INTEGER        NOT NULL REFERENCES purchase_invoices(id) ON DELETE RESTRICT,
    supplier_id         INTEGER        NOT NULL REFERENCES suppliers(id) ON DELETE RESTRICT,
    payment_method_id   INTEGER        NOT NULL REFERENCES payment_methods(id) ON DELETE RESTRICT,
    payment_method_code VARCHAR(30)    NOT NULL,
    amount              NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
    reference_number    VARCHAR(100)   NULL,
    payment_date        DATE           NOT NULL DEFAULT CURRENT_DATE,
    notes               TEXT           NULL,
    paid_by             INTEGER        NULL REFERENCES users(id) ON DELETE SET NULL,
    created_at          TIMESTAMPTZ    NOT NULL DEFAULT NOW()
);

-- updated_at triggers
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_customers_updated_at') THEN
        CREATE TRIGGER trg_customers_updated_at BEFORE UPDATE ON customers FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_suppliers_updated_at') THEN
        CREATE TRIGGER trg_suppliers_updated_at BEFORE UPDATE ON suppliers FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_product_categories_updated_at') THEN
        CREATE TRIGGER trg_product_categories_updated_at BEFORE UPDATE ON product_categories FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_products_updated_at') THEN
        CREATE TRIGGER trg_products_updated_at BEFORE UPDATE ON products FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_branch_inventory_updated_at') THEN
        CREATE TRIGGER trg_branch_inventory_updated_at BEFORE UPDATE ON branch_inventory FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_purchase_invoices_updated_at') THEN
        CREATE TRIGGER trg_purchase_invoices_updated_at BEFORE UPDATE ON purchase_invoices FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    END IF;
END;
$$;
