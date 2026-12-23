-- ============================================================================
-- Seed: 004_inventory_purchases_seed.sql
-- Purpose : Idempotent seed for Units of Measure, sample Vehicles, additional
--           Inventory/Purchase roles & permissions, and Opening Balance Equity.
-- ============================================================================

-- 1. Units of Measure (with safe conversion factors)
INSERT INTO units_of_measure (uom_code, uom_name, base_uom_code, conversion_factor, allows_decimal)
VALUES
    ('KG',    'Kilogram',   'KG',  1.000000,    TRUE),
    ('G',     'Gram',       'KG',  0.001000,    TRUE),
    ('LTR',   'Litre',      'LTR', 1.000000,    TRUE),
    ('ML',    'Millilitre', 'LTR', 0.001000,    TRUE),
    ('PCS',   'Piece',      'PCS', 1.000000,    FALSE),
    ('DOZEN', 'Dozen',      'PCS', 12.000000,   FALSE),
    ('PKT',   'Packet',     'PKT', 1.000000,    FALSE),
    ('BOX',   'Box',        'BOX', 1.000000,    FALSE)
ON CONFLICT (uom_code) DO NOTHING;

-- Backfill uom_code on existing products safely
UPDATE products SET uom_code = unit
WHERE uom_code IS NULL AND unit IN ('KG','G','LTR','ML','PCS','DOZEN','PKT','BOX');

-- Enable expiry tracking on perishable finished goods
UPDATE products SET expiry_tracking_enabled = TRUE
WHERE shelf_life_days IS NOT NULL AND expiry_tracking_enabled = FALSE;

-- 2. Opening Balance Equity account (for Opening Stock posting)
INSERT INTO chart_of_accounts (account_code, account_name, category_id, account_subtype, is_system, description)
SELECT '3030', 'Opening Balance Equity', ac.id, 'CAPITAL', TRUE, 'Balancing equity account for opening stock entries'
FROM account_categories ac
WHERE ac.category_code = 'EQUITY'
ON CONFLICT (account_code) DO NOTHING;

-- 3. Additional fine-grained Inventory & Purchase permissions & roles
INSERT INTO roles (role_name, display_name, description, is_system)
VALUES
    ('INVENTORY_MANAGER', 'Inventory Manager', 'Manages items, opening stock, wastage, adjustments, stock counts, and inventory reports.', TRUE),
    ('PURCHASE_MANAGER',  'Purchase Manager',  'Manages suppliers, purchase creation, approvals, and goods receipts.', TRUE),
    ('PURCHASE_STAFF',    'Purchase Staff',    'Creates draft purchases and views permitted suppliers and purchase history.', TRUE)
ON CONFLICT (role_name) DO NOTHING;

INSERT INTO permissions (permission_name, module_name, description)
VALUES
    ('purchases:view',     'purchases', 'View purchase invoices, receipts, and summaries'),
    ('purchases:create',   'purchases', 'Create and edit draft purchase invoices'),
    ('purchases:approve',  'purchases', 'Approve, receive, post, and cancel purchases'),
    ('suppliers:view',     'suppliers', 'View suppliers and purchase/payment history'),
    ('suppliers:manage',   'suppliers', 'Create and update supplier records'),
    ('inventory:adjust',   'inventory', 'Create and approve opening stock, wastage, and count adjustments'),
    ('vehicles:view',      'vehicles',  'View vehicle master'),
    ('vehicles:manage',    'vehicles',  'Create and edit vehicle master')
ON CONFLICT (permission_name) DO NOTHING;

-- SUPER_ADMIN gets every permission
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r CROSS JOIN permissions p
WHERE r.role_name = 'SUPER_ADMIN'
ON CONFLICT (role_id, permission_id) DO NOTHING;

-- INVENTORY_MANAGER
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.permission_name IN (
    'branch:access_all', 'inventory:view', 'inventory:manage', 'inventory:adjust',
    'masters:manage', 'purchases:view', 'suppliers:view', 'vehicles:view', 'vehicles:manage', 'barcodes:print'
) WHERE r.role_name = 'INVENTORY_MANAGER'
ON CONFLICT (role_id, permission_id) DO NOTHING;

-- PURCHASE_MANAGER
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.permission_name IN (
    'branch:access_all', 'inventory:view', 'purchases:view', 'purchases:create', 'purchases:approve',
    'suppliers:view', 'suppliers:manage', 'vehicles:view'
) WHERE r.role_name = 'PURCHASE_MANAGER'
ON CONFLICT (role_id, permission_id) DO NOTHING;

-- PURCHASE_STAFF
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.permission_name IN (
    'branch:access_all', 'inventory:view', 'purchases:view', 'purchases:create', 'suppliers:view'
) WHERE r.role_name = 'PURCHASE_STAFF'
ON CONFLICT (role_id, permission_id) DO NOTHING;

-- ACCOUNTS_STAFF & BRANCH_MANAGER additive grants
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.permission_name IN (
    'purchases:view', 'suppliers:view', 'vehicles:view'
) WHERE r.role_name = 'ACCOUNTS_STAFF'
ON CONFLICT (role_id, permission_id) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.permission_name IN (
    'vehicles:view'
) WHERE r.role_name = 'BRANCH_MANAGER'
ON CONFLICT (role_id, permission_id) DO NOTHING;

-- 4. Sample Vehicles (TEST DATA for stock dispatch)
INSERT INTO vehicles (registration_no, vehicle_type, description, driver_name, driver_phone, capacity, notes)
VALUES
    ('AP39TR1001', 'DELIVERY_VAN', 'Insulated Sweets Dispatch Van #1', 'Ramesh Babu',  '9848099001', '600 kg', 'Test vehicle for Central Kitchen dispatch'),
    ('AP39TR1002', 'THREE_WHEELER','Mini Goods Auto #2',               'Suresh Kumar', '9848099002', '300 kg', 'Short-distance Syamala branch trips')
ON CONFLICT (registration_no) DO NOTHING;

-- 5. Backfill sample supplier details (only where blank)
UPDATE suppliers SET contact_person = 'Narayana Rao', city = 'Rajahmundry', pin_code = '533125', payment_terms = 'Net 30'
WHERE supplier_code = 'SUP-001' AND contact_person IS NULL;
UPDATE suppliers SET contact_person = 'Venkat Reddy', city = 'Kakinada',    pin_code = '533001', payment_terms = 'Net 15'
WHERE supplier_code = 'SUP-002' AND contact_person IS NULL;

-- 6. Sync PURCHASE_INV sequence past any pre-seeded PINV-YYYY-NNNN invoices
INSERT INTO invoice_sequences (sequence_key, prefix, current_value, updated_at)
SELECT
    'PURCHASE_INV:' || EXTRACT(YEAR FROM CURRENT_DATE)::int,
    'PINV-' || EXTRACT(YEAR FROM CURRENT_DATE)::int || '-',
    COALESCE((
        SELECT MAX(substring(invoice_number FROM '([0-9]+)$')::bigint)
        FROM purchase_invoices
        WHERE invoice_number ~ ('^PINV-' || EXTRACT(YEAR FROM CURRENT_DATE)::int || '-[0-9]+$')
    ), 0),
    NOW()
ON CONFLICT (sequence_key) DO UPDATE SET
    current_value = GREATEST(invoice_sequences.current_value, EXCLUDED.current_value),
    updated_at = NOW();
