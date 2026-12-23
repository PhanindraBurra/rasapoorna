-- ============================================================================
-- Seed: 003_sow_v2_seed.sql
-- Purpose : Idempotent TEST DATA seed for SOW v2 foundation (replace statutory
--           GSTIN / FSSAI / addresses once real client master data arrives).
-- ============================================================================

-- 1. Single-row Company Profile (clearly flagged as TEST DATA)
INSERT INTO company_profile (
    id, legal_name, trade_name, gstin, fssai_no, pan_no,
    state_name, state_code, registered_address, phone, email,
    invoice_footer, is_test_data
)
VALUES (
    1,
    'Rasapoorna Foods Private Limited',
    'Rasapoorna Foods',
    '37TESTR0000A1Z5',
    '10126000000001',
    'TESTR0000A',
    'Andhra Pradesh',
    '37',
    'Tilak Road, Rajamahendravaram (Rajahmundry), Andhra Pradesh - 533101 (TEST DATA)',
    '9000000000',
    'accounts@rasapoorna.local',
    'Thank you for visiting Rasapoorna Foods! Goods once sold will not be taken back.',
    TRUE
)
ON CONFLICT (id) DO NOTHING;

-- 2. Set branch invoice prefixes (TR / ST / SN)
UPDATE branches SET invoice_prefix = 'TR' WHERE branch_code = 'TILAK_ROAD' AND invoice_prefix IS NULL;
UPDATE branches SET invoice_prefix = 'ST' WHERE branch_code = 'SYAMALA_THEATRE' AND invoice_prefix IS NULL;
UPDATE branches SET invoice_prefix = 'SN' WHERE branch_code = 'SYAMALA_NAGAR' AND invoice_prefix IS NULL;

-- 3. Add Central Kitchen (production unit) and virtual In-Transit location
INSERT INTO branches (branch_code, branch_name, branch_type, invoice_prefix, address, state_name, state_code)
VALUES
    ('CENTRAL_KITCHEN', 'Central Kitchen', 'PRODUCTION_KITCHEN', 'CK', 'Production Unit, Rajamahendravaram (TEST)', 'Andhra Pradesh', '37'),
    ('IN_TRANSIT',      'In Transit',      'IN_TRANSIT',         'IT', 'Virtual stock-in-transit location',          'Andhra Pradesh', '37')
ON CONFLICT (branch_code) DO NOTHING;

-- 4. Map the 6 existing POS counters to brands (tentative test mapping until client confirms)
UPDATE pos_counters SET brand_id = (SELECT id FROM brands WHERE brand_code = 'RASAPOORNA')
WHERE counter_code = 'TR-POS-1' AND brand_id IS NULL;
UPDATE pos_counters SET brand_id = (SELECT id FROM brands WHERE brand_code = 'MAKARANDAN')
WHERE counter_code = 'TR-POS-2' AND brand_id IS NULL;
UPDATE pos_counters SET brand_id = (SELECT id FROM brands WHERE brand_code = 'MAKARANDAN')
WHERE counter_code = 'ST-POS-1' AND brand_id IS NULL;
UPDATE pos_counters SET brand_id = (SELECT id FROM brands WHERE brand_code = 'BAKES_CAKES')
WHERE counter_code = 'ST-POS-2' AND brand_id IS NULL;
UPDATE pos_counters SET brand_id = (SELECT id FROM brands WHERE brand_code = 'MAKARANDAN')
WHERE counter_code = 'SN-POS-1' AND brand_id IS NULL;
UPDATE pos_counters SET brand_id = (SELECT id FROM brands WHERE brand_code = 'MAKARANDAN')
WHERE counter_code = 'SN-POS-2' AND brand_id IS NULL;

-- 5. Add CREDIT payment method
INSERT INTO payment_methods (method_code, method_name, is_digital)
VALUES ('CREDIT', 'Customer Credit', FALSE)
ON CONFLICT (method_code) DO NOTHING;

-- 6. GST sub-ledgers + Wastage & Spoilage Expense account
INSERT INTO chart_of_accounts (account_code, account_name, category_id, parent_account_id, account_subtype, is_system, description)
SELECT v.code, v.name, ac.id, parent.id, v.subtype, TRUE, v.descr
FROM (
    VALUES
        ('1301', 'Input CGST',                  'ASSET',     '1300', 'TAX_INPUT',  'Central GST input tax credit on intra-state purchases'),
        ('1302', 'Input SGST',                  'ASSET',     '1300', 'TAX_INPUT',  'State GST input tax credit on intra-state purchases'),
        ('1303', 'Input IGST',                  'ASSET',     '1300', 'TAX_INPUT',  'Integrated GST input tax credit on inter-state purchases'),
        ('2101', 'Output CGST Payable',         'LIABILITY', '2100', 'TAX_OUTPUT', 'Central GST collected on intra-state sales'),
        ('2102', 'Output SGST Payable',         'LIABILITY', '2100', 'TAX_OUTPUT', 'State GST collected on intra-state sales'),
        ('2103', 'Output IGST Payable',         'LIABILITY', '2100', 'TAX_OUTPUT', 'Integrated GST collected on inter-state sales'),
        ('5080', 'Wastage & Spoilage Expense',  'EXPENSE',   NULL,   'EXPENSE',    'Stock wastage, damage, and transfer shortage write-offs')
) AS v(code, name, cat_code, parent_code, subtype, descr)
JOIN account_categories ac ON ac.category_code = v.cat_code
LEFT JOIN chart_of_accounts parent ON parent.account_code = v.parent_code
ON CONFLICT (account_code) DO NOTHING;

-- 7. Permissions for upcoming Modules 5-9 & Master Data
INSERT INTO permissions (permission_name, module_name, description)
VALUES
    ('masters:manage',     'masters',    'Manage company profile, branches, brands, counters, products, and vehicles'),
    ('inventory:view',     'inventory',  'View live stock, batches, expiry, and low-stock alerts'),
    ('inventory:manage',   'inventory',  'Record purchases, opening stock, wastage, and count corrections'),
    ('production:view',    'production', 'View recipes and production batches'),
    ('production:manage',  'production', 'Create/edit recipes and execute production batches'),
    ('barcodes:print',     'barcodes',   'Generate and print Code-128 barcode labels'),
    ('transfers:view',     'transfers',  'View stock transfers, challans, and vehicle logs'),
    ('transfers:dispatch', 'transfers',  'Dispatch stock from Central Kitchen to branches'),
    ('transfers:receive',  'transfers',  'Receive stock at branch and record shortages/damage'),
    ('gst:view',           'gst',        'View GSTR-1, GSTR-3B, HSN summary, and sales analytics'),
    ('gst:export',         'gst',        'Export GST and auditor CSV reports')
ON CONFLICT (permission_name) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
CROSS JOIN permissions p
WHERE r.role_name = 'SUPER_ADMIN'
ON CONFLICT (role_id, permission_id) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.permission_name IN (
    'inventory:view', 'production:view', 'production:manage', 'barcodes:print',
    'transfers:view', 'transfers:dispatch'
)
WHERE r.role_name = 'PRODUCTION_STAFF'
ON CONFLICT (role_id, permission_id) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.permission_name IN (
    'inventory:view', 'transfers:view', 'transfers:receive', 'barcodes:print'
)
WHERE r.role_name = 'BRANCH_MANAGER'
ON CONFLICT (role_id, permission_id) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.permission_name IN (
    'inventory:view', 'inventory:manage', 'gst:view', 'gst:export'
)
WHERE r.role_name = 'ACCOUNTS_STAFF'
ON CONFLICT (role_id, permission_id) DO NOTHING;

-- 8. Backfill HSN/SAC, pack size, MRP, reorder level, shelf life on existing seeded products
UPDATE products SET hsn_sac_code = '21069099', pack_size = '10 pcs', mrp = 320.00, reorder_level = 15, shelf_life_days = 15 WHERE product_code = 'RP-SW-001' AND hsn_sac_code IS NULL;
UPDATE products SET hsn_sac_code = '21069099', pack_size = '500g',   mrp = 280.00, reorder_level = 15, shelf_life_days = 10 WHERE product_code = 'RP-SW-002' AND hsn_sac_code IS NULL;
UPDATE products SET hsn_sac_code = '21069099', pack_size = '250g',   mrp = 340.00, reorder_level = 12, shelf_life_days = 15 WHERE product_code = 'RP-SW-003' AND hsn_sac_code IS NULL;
UPDATE products SET hsn_sac_code = '21069099', pack_size = '500g',   mrp = 180.00, reorder_level = 20, shelf_life_days = 30 WHERE product_code = 'RP-SV-001' AND hsn_sac_code IS NULL;
UPDATE products SET hsn_sac_code = '21069099', pack_size = '1 kg',   mrp = 540.00, reorder_level = 10, shelf_life_days = 7  WHERE product_code = 'MK-SW-001' AND hsn_sac_code IS NULL;
UPDATE products SET hsn_sac_code = '21069099', pack_size = '1 kg',   mrp = 780.00, reorder_level = 8,  shelf_life_days = 7  WHERE product_code = 'MK-SW-002' AND hsn_sac_code IS NULL;
UPDATE products SET hsn_sac_code = '996334',   pack_size = '2 kg',   mrp = 1450.00, reorder_level = 0, shelf_life_days = 10 WHERE product_code = 'MK-CT-001' AND hsn_sac_code IS NULL;
UPDATE products SET hsn_sac_code = '19059010', pack_size = '1 kg',   mrp = 650.00, reorder_level = 5,  shelf_life_days = 3  WHERE product_code = 'BC-BK-001' AND hsn_sac_code IS NULL;
UPDATE products SET hsn_sac_code = '19059090', pack_size = '4 pcs',  mrp = 120.00, reorder_level = 15, shelf_life_days = 2  WHERE product_code = 'BC-BK-002' AND hsn_sac_code IS NULL;
UPDATE products SET hsn_sac_code = '19059010', pack_size = '1 pc',   mrp = 75.00,  reorder_level = 20, shelf_life_days = 2  WHERE product_code = 'BC-BK-003' AND hsn_sac_code IS NULL;

-- 9. Seed Raw Material category + test raw materials for Central Kitchen Production
INSERT INTO product_categories (category_code, category_name)
VALUES ('RAW_MATERIALS', 'Raw Materials')
ON CONFLICT (category_code) DO NOTHING;

INSERT INTO products (product_code, barcode, product_name, category_id, unit, selling_price, cost_price, tax_percent, hsn_sac_code, item_type, pack_size, reorder_level, track_inventory)
SELECT v.code, v.barcode, v.name, cat.id, v.unit, 0, v.cost, v.tax, v.hsn, 'RAW_MATERIAL', v.pack, v.reorder, TRUE
FROM (
    VALUES
        ('RM-GHEE-01', 'RM8900001001', 'Pure Cow Ghee',      'KG', 580.00, 12.00, '04059020', '1 kg',  20.0),
        ('RM-SUGR-01', 'RM8900001002', 'Refined Sugar',      'KG',  44.00,  5.00, '17019990', '1 kg',  50.0),
        ('RM-BESN-01', 'RM8900001003', 'Besan (Gram Flour)', 'KG',  92.00,  5.00, '11061000', '1 kg',  25.0),
        ('RM-KAJU-01', 'RM8900001004', 'Cashew Nuts (W320)', 'KG', 820.00,  5.00, '08013210', '1 kg',  10.0),
        ('RM-RICE-01', 'RM8900001005', 'Rice Flour',         'KG',  48.00,  5.00, '11029090', '1 kg',  30.0)
) AS v(code, barcode, name, unit, cost, tax, hsn, pack, reorder)
JOIN product_categories cat ON cat.category_code = 'RAW_MATERIALS'
ON CONFLICT (product_code) DO NOTHING;

-- Opening raw material stock in Central Kitchen (aggregate + batch)
INSERT INTO branch_inventory (branch_id, product_id, quantity_on_hand)
SELECT b.id, p.id, 100.000
FROM branches b
CROSS JOIN products p
WHERE b.branch_code = 'CENTRAL_KITCHEN' AND p.item_type = 'RAW_MATERIAL'
ON CONFLICT (branch_id, product_id) DO NOTHING;

INSERT INTO inventory_batches (branch_id, product_id, batch_number, barcode, pack_size, mrp, unit_cost, mfg_date, best_before_date, quantity_on_hand, source_type)
SELECT
    b.id,
    p.id,
    'OPEN-' || COALESCE(b.invoice_prefix, 'XX') || '-' || p.product_code,
    'OP' || COALESCE(b.invoice_prefix, 'XX') || LPAD(p.id::text, 4, '0'),
    p.pack_size,
    p.mrp,
    p.cost_price,
    CURRENT_DATE,
    CASE WHEN p.shelf_life_days IS NOT NULL THEN CURRENT_DATE + p.shelf_life_days ELSE CURRENT_DATE + 90 END,
    bi.quantity_on_hand,
    'OPENING'
FROM branch_inventory bi
JOIN branches b ON b.id = bi.branch_id
JOIN products p ON p.id = bi.product_id
WHERE bi.quantity_on_hand > 0
ON CONFLICT (branch_id, product_id, batch_number) DO NOTHING;
