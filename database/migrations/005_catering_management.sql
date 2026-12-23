-- ============================================================================
-- Migration: 005_catering_management.sql
-- Module   : Module 3 – Catering Management System
-- Tables   : catering_enquiries, catering_enquiry_items, catering_enquiry_follow_ups,
--            catering_quotations, catering_quotation_items, catering_quotation_revisions,
--            catering_bookings, catering_booking_items, catering_payments,
--            catering_deliveries, catering_status_history
-- ============================================================================

-- Enquiries
CREATE TABLE IF NOT EXISTS catering_enquiries (
    id                   SERIAL PRIMARY KEY,
    enquiry_number       VARCHAR(60)  NOT NULL UNIQUE,
    customer_id          INTEGER      NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
    branch_id            INTEGER      NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
    brand_id             INTEGER      NULL REFERENCES brands(id) ON DELETE SET NULL,
    assigned_user_id     INTEGER      NULL REFERENCES users(id) ON DELETE SET NULL,
    event_type           VARCHAR(100) NOT NULL,
    event_date           DATE         NOT NULL,
    delivery_time        VARCHAR(40)  NULL,
    guest_count          INTEGER      NOT NULL DEFAULT 1 CHECK (guest_count > 0),
    event_location       TEXT         NULL,
    delivery_address     TEXT         NULL,
    contact_person       VARCHAR(120) NULL,
    special_instructions TEXT         NULL,
    enquiry_source       VARCHAR(60)  NULL,
    status               VARCHAR(30)  NOT NULL DEFAULT 'NEW'
                         CHECK (status IN ('NEW', 'CONTACTED', 'QUOTATION_PENDING', 'QUOTATION_SENT', 'CONFIRMED', 'LOST', 'CANCELLED')),
    created_by           INTEGER      NULL REFERENCES users(id) ON DELETE SET NULL,
    created_at           TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at           TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_cat_enq_customer ON catering_enquiries(customer_id);
CREATE INDEX IF NOT EXISTS idx_cat_enq_branch   ON catering_enquiries(branch_id);
CREATE INDEX IF NOT EXISTS idx_cat_enq_status   ON catering_enquiries(status);
CREATE INDEX IF NOT EXISTS idx_cat_enq_event_dt ON catering_enquiries(event_date);

CREATE TABLE IF NOT EXISTS catering_enquiry_items (
    id              SERIAL PRIMARY KEY,
    enquiry_id      INTEGER        NOT NULL REFERENCES catering_enquiries(id) ON DELETE CASCADE,
    product_id      INTEGER        NULL REFERENCES products(id) ON DELETE SET NULL,
    item_name       VARCHAR(180)   NOT NULL,
    quantity        NUMERIC(12, 3) NOT NULL CHECK (quantity > 0),
    unit            VARCHAR(20)    NOT NULL DEFAULT 'PCS',
    notes           TEXT           NULL
);

CREATE TABLE IF NOT EXISTS catering_enquiry_follow_ups (
    id                  SERIAL PRIMARY KEY,
    enquiry_id          INTEGER     NOT NULL REFERENCES catering_enquiries(id) ON DELETE CASCADE,
    follow_up_date      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    notes               TEXT        NOT NULL,
    next_follow_up_date DATE        NULL,
    created_by          INTEGER     NULL REFERENCES users(id) ON DELETE SET NULL,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Quotations (with versioned revision snapshots)
CREATE TABLE IF NOT EXISTS catering_quotations (
    id                   SERIAL PRIMARY KEY,
    quotation_number     VARCHAR(60)    NOT NULL UNIQUE,
    enquiry_id           INTEGER        NULL REFERENCES catering_enquiries(id) ON DELETE SET NULL,
    customer_id          INTEGER        NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
    branch_id            INTEGER        NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
    brand_id             INTEGER        NULL REFERENCES brands(id) ON DELETE SET NULL,
    event_type           VARCHAR(100)   NOT NULL,
    event_date           DATE           NOT NULL,
    delivery_time        VARCHAR(40)    NULL,
    guest_count          INTEGER        NOT NULL DEFAULT 1 CHECK (guest_count > 0),
    delivery_address     TEXT           NULL,
    validity_date        DATE           NULL,
    terms_and_conditions TEXT           NULL,
    subtotal             NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
    discount_amount      NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
    taxable_amount       NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (taxable_amount >= 0),
    tax_amount           NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
    delivery_charges     NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (delivery_charges >= 0),
    additional_charges   NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (additional_charges >= 0),
    grand_total          NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (grand_total >= 0),
    status               VARCHAR(25)    NOT NULL DEFAULT 'DRAFT'
                         CHECK (status IN ('DRAFT', 'SENT', 'APPROVED', 'REJECTED', 'CONVERTED', 'EXPIRED')),
    version_number       INTEGER        NOT NULL DEFAULT 1,
    sent_at              TIMESTAMPTZ    NULL,
    approval_date        TIMESTAMPTZ    NULL,
    approval_notes       TEXT           NULL,
    created_by           INTEGER        NULL REFERENCES users(id) ON DELETE SET NULL,
    created_at           TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    updated_at           TIMESTAMPTZ    NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_cat_quot_customer ON catering_quotations(customer_id);
CREATE INDEX IF NOT EXISTS idx_cat_quot_status   ON catering_quotations(status);

CREATE TABLE IF NOT EXISTS catering_quotation_items (
    id              SERIAL PRIMARY KEY,
    quotation_id    INTEGER        NOT NULL REFERENCES catering_quotations(id) ON DELETE CASCADE,
    product_id      INTEGER        NULL REFERENCES products(id) ON DELETE SET NULL,
    item_name       VARCHAR(180)   NOT NULL,
    item_code       VARCHAR(60)    NULL,
    unit            VARCHAR(20)    NOT NULL DEFAULT 'PCS',
    is_custom_item  BOOLEAN        NOT NULL DEFAULT FALSE,
    quantity        NUMERIC(12, 3) NOT NULL CHECK (quantity > 0),
    unit_price      NUMERIC(12, 2) NOT NULL CHECK (unit_price >= 0),
    discount_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
    tax_percent     NUMERIC(5, 2)  NOT NULL DEFAULT 0 CHECK (tax_percent >= 0 AND tax_percent <= 100),
    tax_amount      NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
    line_total      NUMERIC(14, 2) NOT NULL CHECK (line_total >= 0)
);

CREATE TABLE IF NOT EXISTS catering_quotation_revisions (
    id              SERIAL PRIMARY KEY,
    quotation_id    INTEGER     NOT NULL REFERENCES catering_quotations(id) ON DELETE CASCADE,
    version_number  INTEGER     NOT NULL,
    snapshot_json   JSONB       NOT NULL,
    change_summary  TEXT        NULL,
    created_by      INTEGER     NULL REFERENCES users(id) ON DELETE SET NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (quotation_id, version_number)
);

-- Bookings (links to shared sales_invoices.id for final invoice, preventing duplicates)
CREATE TABLE IF NOT EXISTS catering_bookings (
    id                    SERIAL PRIMARY KEY,
    booking_number        VARCHAR(60)    NOT NULL UNIQUE,
    quotation_id          INTEGER        NULL UNIQUE REFERENCES catering_quotations(id) ON DELETE SET NULL,
    enquiry_id            INTEGER        NULL REFERENCES catering_enquiries(id) ON DELETE SET NULL,
    customer_id           INTEGER        NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
    branch_id             INTEGER        NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
    brand_id              INTEGER        NULL REFERENCES brands(id) ON DELETE SET NULL,
    assigned_user_id      INTEGER        NULL REFERENCES users(id) ON DELETE SET NULL,
    final_invoice_id      INTEGER        NULL UNIQUE REFERENCES sales_invoices(id) ON DELETE SET NULL,
    event_type            VARCHAR(100)   NOT NULL,
    event_date            DATE           NOT NULL,
    delivery_time         VARCHAR(40)    NULL,
    guest_count           INTEGER        NOT NULL DEFAULT 1 CHECK (guest_count > 0),
    event_location        TEXT           NULL,
    delivery_address      TEXT           NULL,
    delivery_instructions TEXT           NULL,
    subtotal              NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
    discount_amount       NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
    tax_amount            NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
    delivery_charges      NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (delivery_charges >= 0),
    additional_charges    NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (additional_charges >= 0),
    total_amount          NUMERIC(14, 2) NOT NULL CHECK (total_amount >= 0),
    paid_amount           NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
    balance_amount        NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (balance_amount >= 0),
    payment_status        VARCHAR(25)    NOT NULL DEFAULT 'UNPAID'
                          CHECK (payment_status IN ('UNPAID', 'PARTIALLY_PAID', 'PAID', 'REFUNDED')),
    status                VARCHAR(30)    NOT NULL DEFAULT 'CONFIRMED'
                          CHECK (status IN (
                              'DRAFT', 'CONFIRMED', 'ADVANCE_PENDING',
                              'PREPARATION_PENDING', 'IN_PREPARATION',
                              'READY_FOR_DISPATCH', 'DISPATCHED',
                              'DELIVERED', 'COMPLETED', 'CANCELLED'
                          )),
    inventory_deducted    BOOLEAN        NOT NULL DEFAULT FALSE,
    cancellation_reason   TEXT           NULL,
    created_by            INTEGER        NULL REFERENCES users(id) ON DELETE SET NULL,
    created_at            TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    updated_at            TIMESTAMPTZ    NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_cat_book_customer ON catering_bookings(customer_id);
CREATE INDEX IF NOT EXISTS idx_cat_book_branch   ON catering_bookings(branch_id);
CREATE INDEX IF NOT EXISTS idx_cat_book_status   ON catering_bookings(status);
CREATE INDEX IF NOT EXISTS idx_cat_book_event_dt ON catering_bookings(event_date);

CREATE TABLE IF NOT EXISTS catering_booking_items (
    id                   SERIAL PRIMARY KEY,
    booking_id           INTEGER        NOT NULL REFERENCES catering_bookings(id) ON DELETE CASCADE,
    product_id           INTEGER        NULL REFERENCES products(id) ON DELETE SET NULL,
    item_name            VARCHAR(180)   NOT NULL,
    item_code            VARCHAR(60)    NULL,
    unit                 VARCHAR(20)    NOT NULL DEFAULT 'PCS',
    quantity             NUMERIC(12, 3) NOT NULL CHECK (quantity > 0),
    completed_quantity   NUMERIC(12, 3) NOT NULL DEFAULT 0 CHECK (completed_quantity >= 0),
    shortage_quantity    NUMERIC(12, 3) NOT NULL DEFAULT 0 CHECK (shortage_quantity >= 0),
    unit_price           NUMERIC(12, 2) NOT NULL CHECK (unit_price >= 0),
    discount_amount      NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
    tax_percent          NUMERIC(5, 2)  NOT NULL DEFAULT 0 CHECK (tax_percent >= 0 AND tax_percent <= 100),
    tax_amount           NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
    line_total           NUMERIC(14, 2) NOT NULL CHECK (line_total >= 0),
    preparation_status   VARCHAR(25)    NOT NULL DEFAULT 'PENDING'
                         CHECK (preparation_status IN ('PENDING', 'IN_PROGRESS', 'COMPLETED', 'SHORTAGE')),
    production_reference VARCHAR(60)    NULL,
    preparation_notes    TEXT           NULL
);
CREATE INDEX IF NOT EXISTS idx_cat_book_items_booking ON catering_booking_items(booking_id);

-- Catering Payments (advance, additional, final, refund)
CREATE TABLE IF NOT EXISTS catering_payments (
    id                  SERIAL PRIMARY KEY,
    payment_reference   VARCHAR(60)    NOT NULL UNIQUE,
    booking_id          INTEGER        NOT NULL REFERENCES catering_bookings(id) ON DELETE RESTRICT,
    payment_method_id   INTEGER        NOT NULL REFERENCES payment_methods(id) ON DELETE RESTRICT,
    payment_method_code VARCHAR(30)    NOT NULL,
    payment_type        VARCHAR(20)    NOT NULL DEFAULT 'ADVANCE'
                        CHECK (payment_type IN ('ADVANCE', 'ADDITIONAL', 'FINAL', 'REFUND')),
    amount              NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
    reference_number    VARCHAR(100)   NULL,
    payment_date        TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    received_by         INTEGER        NULL REFERENCES users(id) ON DELETE SET NULL,
    notes               TEXT           NULL,
    created_at          TIMESTAMPTZ    NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_cat_payments_booking ON catering_payments(booking_id);

-- Delivery & Dispatch Records
CREATE TABLE IF NOT EXISTS catering_deliveries (
    id                     SERIAL PRIMARY KEY,
    booking_id             INTEGER      NOT NULL UNIQUE REFERENCES catering_bookings(id) ON DELETE CASCADE,
    delivery_date          DATE         NOT NULL,
    dispatch_time          TIMESTAMPTZ  NULL,
    expected_delivery_time VARCHAR(40)  NULL,
    actual_delivery_time   TIMESTAMPTZ  NULL,
    delivery_address       TEXT         NULL,
    vehicle_number         VARCHAR(40)  NULL,
    vehicle_details        TEXT         NULL,
    driver_name            VARCHAR(120) NULL,
    driver_phone           VARCHAR(25)  NULL,
    dispatch_staff_id      INTEGER      NULL REFERENCES users(id) ON DELETE SET NULL,
    status                 VARCHAR(25)  NOT NULL DEFAULT 'PENDING'
                           CHECK (status IN ('PENDING', 'READY', 'DISPATCHED', 'DELIVERED', 'DELIVERY_ISSUE', 'CANCELLED')),
    remarks                TEXT         NULL,
    created_at             TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at             TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- Complete audit/status history across Catering entities
CREATE TABLE IF NOT EXISTS catering_status_history (
    id              BIGSERIAL PRIMARY KEY,
    entity_type     VARCHAR(25) NOT NULL CHECK (entity_type IN ('ENQUIRY', 'QUOTATION', 'BOOKING', 'DELIVERY')),
    entity_id       INTEGER     NOT NULL,
    from_status     VARCHAR(40) NULL,
    to_status       VARCHAR(40) NOT NULL,
    notes           TEXT        NULL,
    changed_by      INTEGER     NULL REFERENCES users(id) ON DELETE SET NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_cat_hist_entity ON catering_status_history(entity_type, entity_id);

-- updated_at triggers
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_catering_enquiries_updated_at') THEN
        CREATE TRIGGER trg_catering_enquiries_updated_at BEFORE UPDATE ON catering_enquiries FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_catering_quotations_updated_at') THEN
        CREATE TRIGGER trg_catering_quotations_updated_at BEFORE UPDATE ON catering_quotations FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_catering_bookings_updated_at') THEN
        CREATE TRIGGER trg_catering_bookings_updated_at BEFORE UPDATE ON catering_bookings FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_catering_deliveries_updated_at') THEN
        CREATE TRIGGER trg_catering_deliveries_updated_at BEFORE UPDATE ON catering_deliveries FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    END IF;
END;
$$;
