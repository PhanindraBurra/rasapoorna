-- ============================================================================
-- Migration: 009_production_recipes_module.sql
-- Module   : Module 3 – Production & Recipes
-- Reuses   : products, brands, branches, units_of_measure, inventory_batches,
--            branch_inventory, stock_movements, journal_entries, users
-- New      : recipes, recipe_ingredients, production_orders,
--            production_batches, production_batch_consumptions
-- ============================================================================

-- 0. Configurable production accounting policy on company_profile
ALTER TABLE company_profile
    ADD COLUMN IF NOT EXISTS production_journal_enabled      BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS production_capitalise_overheads BOOLEAN NOT NULL DEFAULT FALSE;

-- 1. Versioned Recipes Master
CREATE TABLE IF NOT EXISTS recipes (
    id                       SERIAL PRIMARY KEY,
    recipe_code              VARCHAR(40)    NOT NULL,
    recipe_name              VARCHAR(160)   NOT NULL,
    finished_product_id      INTEGER        NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    brand_id                 INTEGER        NULL REFERENCES brands(id) ON DELETE SET NULL,
    version_number           INTEGER        NOT NULL DEFAULT 1 CHECK (version_number > 0),
    parent_recipe_id         INTEGER        NULL REFERENCES recipes(id) ON DELETE SET NULL,
    description              TEXT           NULL,
    standard_batch_yield     NUMERIC(12, 3) NOT NULL CHECK (standard_batch_yield > 0),
    yield_unit               VARCHAR(20)    NOT NULL REFERENCES units_of_measure(uom_code) ON DELETE RESTRICT,
    expected_wastage_percent NUMERIC(5, 2)  NOT NULL DEFAULT 0 CHECK (expected_wastage_percent >= 0 AND expected_wastage_percent < 100),
    preparation_instructions TEXT           NULL,
    preparation_time_mins    INTEGER        NULL CHECK (preparation_time_mins IS NULL OR preparation_time_mins >= 0),
    estimated_labour_cost    NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (estimated_labour_cost >= 0),
    estimated_overhead_cost  NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (estimated_overhead_cost >= 0),
    status                   VARCHAR(20)    NOT NULL DEFAULT 'ACTIVE'
                             CHECK (status IN ('DRAFT', 'ACTIVE', 'ARCHIVED')),
    is_active                BOOLEAN        NOT NULL DEFAULT TRUE,
    created_by               INTEGER        NULL REFERENCES users(id) ON DELETE SET NULL,
    updated_by               INTEGER        NULL REFERENCES users(id) ON DELETE SET NULL,
    created_at               TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    updated_at               TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    UNIQUE (recipe_code, version_number)
);
CREATE INDEX IF NOT EXISTS idx_recipes_finished_prod ON recipes(finished_product_id);
CREATE INDEX IF NOT EXISTS idx_recipes_active        ON recipes(is_active, status);

-- 2. Recipe Ingredients (Bill of Materials)
CREATE TABLE IF NOT EXISTS recipe_ingredients (
    id                       SERIAL PRIMARY KEY,
    recipe_id                INTEGER        NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
    raw_material_id          INTEGER        NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    required_qty             NUMERIC(12, 3) NOT NULL CHECK (required_qty > 0),
    unit                     VARCHAR(20)    NOT NULL REFERENCES units_of_measure(uom_code) ON DELETE RESTRICT,
    conversion_factor        NUMERIC(14, 6) NOT NULL DEFAULT 1 CHECK (conversion_factor > 0),
    expected_wastage_percent NUMERIC(5, 2)  NOT NULL DEFAULT 0 CHECK (expected_wastage_percent >= 0 AND expected_wastage_percent < 100),
    sequence_no              INTEGER        NOT NULL DEFAULT 1,
    notes                    TEXT           NULL,
    UNIQUE (recipe_id, raw_material_id)
);
CREATE INDEX IF NOT EXISTS idx_recipe_ing_recipe ON recipe_ingredients(recipe_id);
CREATE INDEX IF NOT EXISTS idx_recipe_ing_rm     ON recipe_ingredients(raw_material_id);

-- 3. Production Orders
CREATE TABLE IF NOT EXISTS production_orders (
    id                  SERIAL PRIMARY KEY,
    order_number        VARCHAR(60)    NOT NULL UNIQUE,
    production_date     DATE           NOT NULL DEFAULT CURRENT_DATE,
    planned_start_time  TIMESTAMPTZ    NULL,
    planned_end_time    TIMESTAMPTZ    NULL,
    finished_product_id INTEGER        NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    recipe_id           INTEGER        NOT NULL REFERENCES recipes(id) ON DELETE RESTRICT,
    recipe_version      INTEGER        NOT NULL,
    planned_qty         NUMERIC(12, 3) NOT NULL CHECK (planned_qty > 0),
    planned_yield       NUMERIC(12, 3) NOT NULL CHECK (planned_yield > 0),
    branch_id           INTEGER        NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
    priority            VARCHAR(15)    NOT NULL DEFAULT 'NORMAL'
                        CHECK (priority IN ('LOW', 'NORMAL', 'HIGH', 'URGENT')),
    status              VARCHAR(25)    NOT NULL DEFAULT 'DRAFT'
                        CHECK (status IN (
                            'DRAFT', 'PENDING_APPROVAL', 'APPROVED',
                            'IN_PROGRESS', 'COMPLETED', 'PARTIALLY_COMPLETED', 'CANCELLED'
                        )),
    remarks             TEXT           NULL,
    created_by          INTEGER        NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    approved_by         INTEGER        NULL REFERENCES users(id) ON DELETE SET NULL,
    approved_at         TIMESTAMPTZ    NULL,
    approval_remarks    TEXT           NULL,
    started_by          INTEGER        NULL REFERENCES users(id) ON DELETE SET NULL,
    started_at          TIMESTAMPTZ    NULL,
    cancelled_by        INTEGER        NULL REFERENCES users(id) ON DELETE SET NULL,
    cancelled_at        TIMESTAMPTZ    NULL,
    cancel_reason       TEXT           NULL,
    created_at          TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ    NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_prod_orders_status ON production_orders(status);
CREATE INDEX IF NOT EXISTS idx_prod_orders_date   ON production_orders(production_date DESC);
CREATE INDEX IF NOT EXISTS idx_prod_orders_branch ON production_orders(branch_id);

-- 4. Production Batches (links directly to inventory_batches — NO duplicate stock table!)
CREATE TABLE IF NOT EXISTS production_batches (
    id                    SERIAL PRIMARY KEY,
    batch_number          VARCHAR(60)    NOT NULL UNIQUE,
    production_order_id   INTEGER        NOT NULL REFERENCES production_orders(id) ON DELETE RESTRICT,
    finished_product_id   INTEGER        NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    recipe_id             INTEGER        NOT NULL REFERENCES recipes(id) ON DELETE RESTRICT,
    recipe_version        INTEGER        NOT NULL,
    branch_id             INTEGER        NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
    inventory_batch_id    INTEGER        NULL REFERENCES inventory_batches(id) ON DELETE SET NULL,
    mfg_date              DATE           NOT NULL,
    best_before_date      DATE           NULL,
    expiry_date           DATE           NULL,
    planned_qty           NUMERIC(12, 3) NOT NULL CHECK (planned_qty > 0),
    actual_qty            NUMERIC(12, 3) NOT NULL CHECK (actual_qty >= 0),
    accepted_qty          NUMERIC(12, 3) NOT NULL CHECK (accepted_qty >= 0),
    rejected_qty          NUMERIC(12, 3) NOT NULL DEFAULT 0 CHECK (rejected_qty >= 0),
    unit                  VARCHAR(20)    NOT NULL,
    planned_material_cost NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (planned_material_cost >= 0),
    actual_material_cost  NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (actual_material_cost >= 0),
    labour_cost           NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (labour_cost >= 0),
    overhead_cost         NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (overhead_cost >= 0),
    total_cost            NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (total_cost >= 0),
    cost_per_unit         NUMERIC(14, 4) NOT NULL DEFAULT 0 CHECK (cost_per_unit >= 0),
    rejection_reason      TEXT           NULL,
    remarks               TEXT           NULL,
    status                VARCHAR(20)    NOT NULL DEFAULT 'COMPLETED'
                          CHECK (status IN ('COMPLETED', 'REVERSED')),
    idempotency_key       VARCHAR(100)   NULL UNIQUE,
    journal_entry_id      INTEGER        NULL REFERENCES journal_entries(id) ON DELETE SET NULL,
    created_by            INTEGER        NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    completed_by          INTEGER        NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    completed_at          TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    reversed_by           INTEGER        NULL REFERENCES users(id) ON DELETE SET NULL,
    reversed_at           TIMESTAMPTZ    NULL,
    reversal_reason       TEXT           NULL,
    CHECK (best_before_date IS NULL OR best_before_date >= mfg_date),
    CHECK (expiry_date IS NULL OR expiry_date >= mfg_date)
);
CREATE INDEX IF NOT EXISTS idx_prod_batches_order  ON production_batches(production_order_id);
CREATE INDEX IF NOT EXISTS idx_prod_batches_prod   ON production_batches(finished_product_id);
CREATE INDEX IF NOT EXISTS idx_prod_batches_mfg    ON production_batches(mfg_date DESC);
CREATE INDEX IF NOT EXISTS idx_prod_batches_invbat ON production_batches(inventory_batch_id);

-- 5. Production Material Consumption (Raw Material Batch -> Finished Good Batch Traceability)
CREATE TABLE IF NOT EXISTS production_batch_consumptions (
    id                  SERIAL PRIMARY KEY,
    production_batch_id INTEGER        NOT NULL REFERENCES production_batches(id) ON DELETE CASCADE,
    raw_material_id     INTEGER        NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    source_branch_id    INTEGER        NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
    source_batch_id     INTEGER        NULL REFERENCES inventory_batches(id) ON DELETE SET NULL,
    planned_qty         NUMERIC(12, 3) NOT NULL DEFAULT 0 CHECK (planned_qty >= 0),
    actual_qty          NUMERIC(12, 3) NOT NULL CHECK (actual_qty >= 0),
    wastage_qty         NUMERIC(12, 3) NOT NULL DEFAULT 0 CHECK (wastage_qty >= 0),
    unit                VARCHAR(20)    NOT NULL,
    stock_unit          VARCHAR(20)    NOT NULL,
    stock_deducted_qty  NUMERIC(12, 3) NOT NULL CHECK (stock_deducted_qty >= 0),
    unit_cost           NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
    total_cost          NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (total_cost >= 0),
    remarks             TEXT           NULL,
    recorded_by         INTEGER        NULL REFERENCES users(id) ON DELETE SET NULL,
    consumed_at         TIMESTAMPTZ    NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_prod_cons_batch  ON production_batch_consumptions(production_batch_id);
CREATE INDEX IF NOT EXISTS idx_prod_cons_rm     ON production_batch_consumptions(raw_material_id);
CREATE INDEX IF NOT EXISTS idx_prod_cons_srcbat ON production_batch_consumptions(source_batch_id);

-- Triggers for updated_at
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_recipes_updated_at') THEN
        CREATE TRIGGER trg_recipes_updated_at
            BEFORE UPDATE ON recipes FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_production_orders_updated_at') THEN
        CREATE TRIGGER trg_production_orders_updated_at
            BEFORE UPDATE ON production_orders FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    END IF;
END;
$$;
