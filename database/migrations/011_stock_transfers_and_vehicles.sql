-- ============================================================================
-- Migration: 011_stock_transfers_and_vehicles.sql
-- Module   : Module 5 – Stock Transfers & Vehicles (Central Kitchen -> In Transit -> Branch)
-- Reuses   : branches (incl. CENTRAL_KITCHEN & IN_TRANSIT), products,
--            inventory_batches, barcode_records, vehicles, branch_inventory,
--            stock_movements, units_of_measure, users
-- New      : drivers, stock_transfers, stock_transfer_items, stock_transfer_events
-- Altered  : vehicles
-- ============================================================================

-- 1. Extend existing vehicles master (from Migration 008) — NO duplicate table
ALTER TABLE vehicles
    ADD COLUMN IF NOT EXISTS capacity_unit         VARCHAR(20) NULL,
    ADD COLUMN IF NOT EXISTS insurance_expiry_date DATE        NULL,
    ADD COLUMN IF NOT EXISTS fitness_expiry_date   DATE        NULL,
    ADD COLUMN IF NOT EXISTS permit_expiry_date    DATE        NULL,
    ADD COLUMN IF NOT EXISTS created_by            INTEGER     NULL REFERENCES users(id) ON DELETE SET NULL;

-- 2. Driver Master (reusable across trips)
CREATE TABLE IF NOT EXISTS drivers (
    id                  SERIAL PRIMARY KEY,
    driver_name         VARCHAR(120) NOT NULL,
    mobile_number       VARCHAR(25)  NULL,
    license_number      VARCHAR(50)  NULL,
    license_expiry_date DATE         NULL,
    address             TEXT         NULL,
    notes               TEXT         NULL,
    is_active           BOOLEAN      NOT NULL DEFAULT TRUE,
    created_by          INTEGER      NULL REFERENCES users(id) ON DELETE SET NULL,
    created_at          TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_drivers_license_upper
    ON drivers (UPPER(license_number))
    WHERE license_number IS NOT NULL AND license_number <> '';
CREATE INDEX IF NOT EXISTS idx_drivers_active ON drivers(is_active);

-- 3. Stock Transfers Header
CREATE TABLE IF NOT EXISTS stock_transfers (
    id                       SERIAL PRIMARY KEY,
    transfer_number          VARCHAR(60)    NOT NULL UNIQUE,
    delivery_challan_number  VARCHAR(60)    NULL UNIQUE,
    source_branch_id         INTEGER        NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
    destination_branch_id    INTEGER        NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
    in_transit_branch_id     INTEGER        NULL REFERENCES branches(id) ON DELETE RESTRICT,
    vehicle_id               INTEGER        NULL REFERENCES vehicles(id) ON DELETE RESTRICT,
    driver_id                INTEGER        NULL REFERENCES drivers(id) ON DELETE RESTRICT,
    vehicle_reg_snapshot     VARCHAR(30)    NULL,
    driver_name_snapshot     VARCHAR(120)   NULL,
    driver_phone_snapshot    VARCHAR(25)    NULL,
    dispatch_date            DATE           NULL,
    departure_time           TIMESTAMPTZ    NULL,
    expected_arrival_time    TIMESTAMPTZ    NULL,
    actual_arrival_time      TIMESTAMPTZ    NULL,
    odometer_start_km        NUMERIC(10, 2) NULL CHECK (odometer_start_km IS NULL OR odometer_start_km >= 0),
    odometer_end_km          NUMERIC(10, 2) NULL CHECK (odometer_end_km IS NULL OR odometer_end_km >= 0),
    status                   VARCHAR(25)    NOT NULL DEFAULT 'DRAFT'
                             CHECK (status IN (
                                 'DRAFT', 'READY_FOR_DISPATCH', 'DISPATCHED',
                                 'IN_TRANSIT', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED'
                             )),
    challan_print_count      INTEGER        NOT NULL DEFAULT 0 CHECK (challan_print_count >= 0),
    remarks                  TEXT           NULL,
    receipt_remarks          TEXT           NULL,
    cancel_reason            TEXT           NULL,
    dispatch_idempotency_key VARCHAR(100)   NULL UNIQUE,
    prepared_by              INTEGER        NULL REFERENCES users(id) ON DELETE SET NULL,
    dispatched_by            INTEGER        NULL REFERENCES users(id) ON DELETE SET NULL,
    received_by              INTEGER        NULL REFERENCES users(id) ON DELETE SET NULL,
    cancelled_by             INTEGER        NULL REFERENCES users(id) ON DELETE SET NULL,
    cancelled_at             TIMESTAMPTZ    NULL,
    created_by               INTEGER        NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    created_at               TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    updated_at               TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    CHECK (source_branch_id <> destination_branch_id),
    CHECK (odometer_end_km IS NULL OR odometer_start_km IS NULL OR odometer_end_km >= odometer_start_km)
);

CREATE INDEX IF NOT EXISTS idx_stock_transfers_status ON stock_transfers(status);
CREATE INDEX IF NOT EXISTS idx_stock_transfers_src    ON stock_transfers(source_branch_id);
CREATE INDEX IF NOT EXISTS idx_stock_transfers_dest   ON stock_transfers(destination_branch_id);
CREATE INDEX IF NOT EXISTS idx_stock_transfers_veh    ON stock_transfers(vehicle_id);
CREATE INDEX IF NOT EXISTS idx_stock_transfers_drv    ON stock_transfers(driver_id);
CREATE INDEX IF NOT EXISTS idx_stock_transfers_date   ON stock_transfers(dispatch_date DESC, created_at DESC);

-- 4. Stock Transfer Items (Batch-level traceability)
-- Quantity model:
--   accounted = accepted_quantity + damaged_quantity + shortage_quantity <= dispatched_quantity
--   remaining_in_transit = dispatched_quantity - accounted
CREATE TABLE IF NOT EXISTS stock_transfer_items (
    id                  SERIAL PRIMARY KEY,
    transfer_id         INTEGER        NOT NULL REFERENCES stock_transfers(id) ON DELETE CASCADE,
    product_id          INTEGER        NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    inventory_batch_id  INTEGER        NOT NULL REFERENCES inventory_batches(id) ON DELETE RESTRICT,
    barcode_id          INTEGER        NULL REFERENCES barcode_records(id) ON DELETE SET NULL,
    batch_number        VARCHAR(60)    NOT NULL,
    barcode_value       VARCHAR(64)    NULL,
    unit                VARCHAR(20)    NOT NULL,
    dispatched_quantity NUMERIC(12, 3) NOT NULL CHECK (dispatched_quantity > 0),
    received_quantity   NUMERIC(12, 3) NOT NULL DEFAULT 0 CHECK (received_quantity >= 0),
    accepted_quantity   NUMERIC(12, 3) NOT NULL DEFAULT 0 CHECK (accepted_quantity >= 0),
    damaged_quantity    NUMERIC(12, 3) NOT NULL DEFAULT 0 CHECK (damaged_quantity >= 0),
    shortage_quantity   NUMERIC(12, 3) NOT NULL DEFAULT 0 CHECK (shortage_quantity >= 0),
    unit_cost           NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
    discrepancy_reason  VARCHAR(60)    NULL,
    remarks             TEXT           NULL,
    created_at          TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    UNIQUE (transfer_id, inventory_batch_id),
    CHECK (received_quantity = accepted_quantity + damaged_quantity),
    CHECK (accepted_quantity + damaged_quantity + shortage_quantity <= dispatched_quantity)
);
CREATE INDEX IF NOT EXISTS idx_st_items_transfer ON stock_transfer_items(transfer_id);
CREATE INDEX IF NOT EXISTS idx_st_items_batch    ON stock_transfer_items(inventory_batch_id);

-- 5. Immutable Stock Transfer Event History
CREATE TABLE IF NOT EXISTS stock_transfer_events (
    id             BIGSERIAL PRIMARY KEY,
    transfer_id    INTEGER     NOT NULL REFERENCES stock_transfers(id) ON DELETE CASCADE,
    event_type     VARCHAR(40) NOT NULL,
    from_status    VARCHAR(30) NULL,
    to_status      VARCHAR(30) NULL,
    details_json   JSONB       NULL,
    remarks        TEXT        NULL,
    acted_by       INTEGER     NULL REFERENCES users(id) ON DELETE SET NULL,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_st_events_transfer ON stock_transfer_events(transfer_id, created_at DESC);

-- Triggers for updated_at
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_drivers_updated_at') THEN
        CREATE TRIGGER trg_drivers_updated_at
            BEFORE UPDATE ON drivers FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_stock_transfers_updated_at') THEN
        CREATE TRIGGER trg_stock_transfers_updated_at
            BEFORE UPDATE ON stock_transfers FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_stock_transfer_items_updated_at') THEN
        CREATE TRIGGER trg_stock_transfer_items_updated_at
            BEFORE UPDATE ON stock_transfer_items FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    END IF;
END;
$$;
