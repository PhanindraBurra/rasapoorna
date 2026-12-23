-- ============================================================================
-- Seed: 005_production_recipes_seed.sql
-- Purpose : Idempotent seed for Production roles/permissions, optional RM/FG
--           inventory sub-ledgers, and 2 realistic test recipes.
-- ============================================================================

-- 1. Optional Inventory Sub-Accounts for RM -> FG Valuation Transfer
INSERT INTO chart_of_accounts (account_code, account_name, category_id, parent_account_id, account_subtype, is_system, description)
SELECT v.code, v.name, ac.id, p.id, v.subtype, TRUE, v.descr
FROM (
    VALUES
        ('1201', 'Finished Goods Inventory',      'ASSET',   '1200', 'INVENTORY', 'Central Kitchen & branch finished goods valuation'),
        ('1202', 'Raw Material Inventory',        'ASSET',   '1200', 'INVENTORY', 'Raw materials held for production'),
        ('5095', 'Production Overhead Applied',   'EXPENSE', NULL,   'EXPENSE',   'Offset account when labour/overhead are capitalised into batch cost')
) AS v(code, name, cat_code, parent_code, subtype, descr)
JOIN account_categories ac ON ac.category_code = v.cat_code
LEFT JOIN chart_of_accounts p ON p.account_code = v.parent_code
ON CONFLICT (account_code) DO NOTHING;

-- 2. Production Manager Role & Permissions
INSERT INTO roles (role_name, display_name, description, is_system)
VALUES ('PRODUCTION_MANAGER', 'Production Manager', 'Manages recipes, approves production orders, executes batches, and views costing reports.', TRUE)
ON CONFLICT (role_name) DO NOTHING;

INSERT INTO permissions (permission_name, module_name, description)
VALUES
    ('production:approve', 'production', 'Approve, reject, cancel, or reverse production orders and batches'),
    ('production:costing', 'production', 'View recipe and batch costing reports')
ON CONFLICT (permission_name) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r CROSS JOIN permissions p
WHERE r.role_name = 'SUPER_ADMIN'
ON CONFLICT (role_id, permission_id) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.permission_name IN (
    'branch:access_all', 'inventory:view', 'production:view', 'production:manage',
    'production:approve', 'production:costing', 'barcodes:print', 'transfers:view', 'transfers:dispatch'
) WHERE r.role_name = 'PRODUCTION_MANAGER'
ON CONFLICT (role_id, permission_id) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.permission_name IN (
    'production:view', 'production:costing'
) WHERE r.role_name = 'ACCOUNTS_STAFF'
ON CONFLICT (role_id, permission_id) DO NOTHING;

-- 3. Two Test Recipes (using seeded finished goods & Central Kitchen raw materials)
INSERT INTO recipes (
    recipe_code, recipe_name, finished_product_id, brand_id, version_number,
    description, standard_batch_yield, yield_unit, expected_wastage_percent,
    preparation_instructions, preparation_time_mins, estimated_labour_cost, estimated_overhead_cost,
    status, is_active
)
SELECT
    'RCP-LADDU-01', 'Makarandan Ghee Laddu (Standard 10 KG)', p.id, p.brand_id, 1,
    'Traditional besan & cow ghee laddu with roasted cashews (TEST RECIPE).',
    10.000, 'KG', 2.00,
    'Roast besan in pure cow ghee until aromatic, fold in sugar syrup and roasted cashews, shape warm into laddus.',
    90, 250.00, 150.00, 'ACTIVE', TRUE
FROM products p WHERE p.product_code = 'MK-SW-001'
ON CONFLICT (recipe_code, version_number) DO NOTHING;

INSERT INTO recipe_ingredients (recipe_id, raw_material_id, required_qty, unit, conversion_factor, expected_wastage_percent, sequence_no, notes)
SELECT r.id, rm.id, v.qty, v.unit, v.conv, v.wst, v.seq, v.note
FROM recipes r
CROSS JOIN (
    VALUES
        ('RM-GHEE-01', 2.500, 'KG', 1.000000, 1.00, 1, 'Pure cow ghee for roasting'),
        ('RM-BESN-01', 4.000, 'KG', 1.000000, 2.00, 2, 'Sieved gram flour'),
        ('RM-SUGR-01', 3.500, 'KG', 1.000000, 0.50, 3, 'Fine powdered sugar'),
        ('RM-KAJU-01', 500.000, 'G', 0.001000, 1.00, 4, 'Roasted cashew pieces (demonstrates G -> KG conversion)')
) AS v(rm_code, qty, unit, conv, wst, seq, note)
JOIN products rm ON rm.product_code = v.rm_code
WHERE r.recipe_code = 'RCP-LADDU-01' AND r.version_number = 1
ON CONFLICT (recipe_id, raw_material_id) DO NOTHING;

INSERT INTO recipes (
    recipe_code, recipe_name, finished_product_id, brand_id, version_number,
    description, standard_batch_yield, yield_unit, expected_wastage_percent,
    preparation_instructions, preparation_time_mins, estimated_labour_cost, estimated_overhead_cost,
    status, is_active
)
SELECT
    'RCP-MYSORE-01', 'Mysore Pak (20 Boxes x 500g)', p.id, p.brand_id, 1,
    'Soft ghee Mysore Pak packed in 500g boxes (TEST RECIPE).',
    20.000, 'BOX', 2.50,
    'Prepare sugar syrup, blend roasted besan with hot ghee continuously, set in trays and pack 500g per box.',
    120, 300.00, 200.00, 'ACTIVE', TRUE
FROM products p WHERE p.product_code = 'RP-SW-002'
ON CONFLICT (recipe_code, version_number) DO NOTHING;

INSERT INTO recipe_ingredients (recipe_id, raw_material_id, required_qty, unit, conversion_factor, expected_wastage_percent, sequence_no, notes)
SELECT r.id, rm.id, v.qty, v.unit, v.conv, v.wst, v.seq, v.note
FROM recipes r
CROSS JOIN (
    VALUES
        ('RM-GHEE-01', 4.000, 'KG', 1.000000, 1.50, 1, 'Hot ghee poured gradually'),
        ('RM-BESN-01', 3.000, 'KG', 1.000000, 1.00, 2, 'Fine sieved besan'),
        ('RM-SUGR-01', 3.500, 'KG', 1.000000, 0.50, 3, 'One-string sugar syrup')
) AS v(rm_code, qty, unit, conv, wst, seq, note)
JOIN products rm ON rm.product_code = v.rm_code
WHERE r.recipe_code = 'RCP-MYSORE-01' AND r.version_number = 1
ON CONFLICT (recipe_id, raw_material_id) DO NOTHING;
