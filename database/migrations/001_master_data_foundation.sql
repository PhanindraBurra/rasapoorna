-- ============================================================================
-- Migration: 001_master_data_foundation.sql
-- Purpose : Minimal Master Data foundation tables required by Module 1
--           (branches, brands, pos_counters) for foreign-key integrity.
--
-- COORDINATION NOTE:
-- The workspace was initialized from scratch. If integrating with the
-- Master Data module developer's existing schema, align table/column names
-- BEFORE running this migration to avoid duplicate tables.
-- ============================================================================

CREATE TABLE IF NOT EXISTS branches (
    id              SERIAL PRIMARY KEY,
    branch_code     VARCHAR(30)  NOT NULL UNIQUE,
    branch_name     VARCHAR(120) NOT NULL UNIQUE,
    branch_type     VARCHAR(30)  NOT NULL DEFAULT 'SALES'
                    CHECK (branch_type IN ('SALES', 'PRODUCTION_KITCHEN')),
    address         TEXT,
    phone           VARCHAR(20),
    is_active       BOOLEAN      NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS brands (
    id              SERIAL PRIMARY KEY,
    brand_code      VARCHAR(30)  NOT NULL UNIQUE,
    brand_name      VARCHAR(120) NOT NULL UNIQUE,
    is_active       BOOLEAN      NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS pos_counters (
    id              SERIAL PRIMARY KEY,
    counter_code    VARCHAR(30)  NOT NULL UNIQUE,
    counter_name    VARCHAR(100) NOT NULL,
    branch_id       INTEGER      NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
    brand_id        INTEGER      NULL REFERENCES brands(id) ON DELETE SET NULL,
    is_active       BOOLEAN      NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    UNIQUE (branch_id, counter_name)
);

CREATE INDEX IF NOT EXISTS idx_pos_counters_branch_id ON pos_counters(branch_id);
CREATE INDEX IF NOT EXISTS idx_pos_counters_brand_id  ON pos_counters(brand_id);
CREATE INDEX IF NOT EXISTS idx_branches_active        ON branches(is_active);
CREATE INDEX IF NOT EXISTS idx_pos_counters_active    ON pos_counters(is_active);
