-- ============================================================================
-- Seed: 002_modules_2_3_4_seed.sql
-- Purpose : Idempotent seed for additional RBAC roles/permissions, payment
--           methods, walk-in + sample customers, suppliers, product catalog,
--           initial branch inventory, sample purchase invoice, and
--           Chart of Accounts + Bank Account for Modules 2, 3, and 4.
-- ============================================================================

-- 1. Additional extensible roles
INSERT INTO roles (role_name, display_name, description, is_system)
VALUES
    ('BRANCH_MANAGER',   'Branch Manager',   'Manages assigned branch POS exceptions, returns, sessions, and expenses.', TRUE),
    ('CATERING_STAFF',   'Catering Staff',   'Manages catering enquiries, quotations, bookings, and deliveries.', TRUE),
    ('ACCOUNTS_STAFF',   'Accounts Staff',   'Manages accounting entries, vouchers, expenses, receivables, payables, and reports.', TRUE),
    ('PRODUCTION_STAFF', 'Production Staff', 'Views catering production requirements and updates preparation progress.', TRUE)
ON CONFLICT (role_name) DO NOTHING;

-- 2. Module 2, 3, and 4 Permissions
INSERT INTO permissions (permission_name, module_name, description)
VALUES
    -- POS Billing
    ('pos:session_open',       'pos',        'Open a POS counter session'),
    ('pos:session_close',      'pos',        'Close own POS counter session'),
    ('pos:session_review',     'pos',        'Review and approve closed POS sessions'),
    ('pos:bill_cancel',        'pos',        'Cancel completed POS bills'),
    ('pos:return_process',     'pos',        'Approve and process sales returns'),
    ('pos:bill_reprint',       'pos',        'Reprint completed bills'),
    ('pos:discount_override',  'pos',        'Apply bill-level discounts'),
    ('pos:view_all_branches',  'pos',        'View POS bills and sessions across all branches'),
    -- Customers
    ('customers:view',         'customers',  'Search and view customer master records'),
    ('customers:create',       'customers',  'Create new customer records'),
    -- Catering
    ('catering:view',          'catering',   'View catering enquiries, quotations, and bookings'),
    ('catering:manage',        'catering',   'Create and update catering enquiries, quotations, and bookings'),
    ('catering:payments',      'catering',   'Record and view catering advance and balance payments'),
    ('catering:prepare',       'catering',   'Update catering preparation and production progress'),
    ('catering:dispatch',      'catering',   'Manage catering dispatch and delivery tracking'),
    ('catering:invoice',       'catering',   'Generate final catering invoices'),
    ('catering:reports',       'catering',   'View catering dashboards and reports'),
    -- Accounting
    ('accounting:view',        'accounting', 'View accounting dashboard, accounts, and journals'),
    ('accounting:accounts',    'accounting', 'Create and manage Chart of Accounts'),
    ('accounting:journals',    'accounting', 'Create, post, and reverse journal entries'),
    ('accounting:expenses',    'accounting', 'Create and submit expenses'),
    ('accounting:approve',     'accounting', 'Approve or reject submitted expenses'),
    ('accounting:vouchers',    'accounting', 'Create and view payment and receipt vouchers'),
    ('accounting:reconcile',   'accounting', 'Perform bank reconciliations'),
    ('accounting:reports',     'accounting', 'View financial reports')
ON CONFLICT (permission_name) DO NOTHING;

-- Assign ALL permissions to SUPER_ADMIN
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
CROSS JOIN permissions p
WHERE r.role_name = 'SUPER_ADMIN'
ON CONFLICT (role_id, permission_id) DO NOTHING;

-- POS_CASHIER additional permissions
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.permission_name IN (
    'pos:session_open', 'pos:session_close', 'pos:bill_reprint',
    'customers:view', 'customers:create'
)
WHERE r.role_name = 'POS_CASHIER'
ON CONFLICT (role_id, permission_id) DO NOTHING;

-- BRANCH_MANAGER
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.permission_name IN (
    'dashboard:view_pos', 'pos:billing', 'sales:view_branch', 'day_close:perform',
    'pos:session_open', 'pos:session_close', 'pos:session_review',
    'pos:bill_cancel', 'pos:return_process', 'pos:bill_reprint', 'pos:discount_override',
    'customers:view', 'customers:create',
    'catering:view', 'catering:manage', 'catering:payments', 'catering:dispatch',
    'accounting:view', 'accounting:expenses'
)
WHERE r.role_name = 'BRANCH_MANAGER'
ON CONFLICT (role_id, permission_id) DO NOTHING;

-- CATERING_STAFF
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.permission_name IN (
    'branch:access_all', 'customers:view', 'customers:create',
    'catering:view', 'catering:manage', 'catering:payments',
    'catering:prepare', 'catering:dispatch', 'catering:invoice', 'catering:reports'
)
WHERE r.role_name = 'CATERING_STAFF'
ON CONFLICT (role_id, permission_id) DO NOTHING;

-- ACCOUNTS_STAFF
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.permission_name IN (
    'branch:access_all', 'dashboard:view_overall', 'pos:view_all_branches', 'pos:bill_reprint',
    'customers:view', 'catering:view', 'catering:payments', 'catering:invoice', 'catering:reports',
    'accounting:view', 'accounting:accounts', 'accounting:journals',
    'accounting:expenses', 'accounting:approve', 'accounting:vouchers',
    'accounting:reconcile', 'accounting:reports'
)
WHERE r.role_name = 'ACCOUNTS_STAFF'
ON CONFLICT (role_id, permission_id) DO NOTHING;

-- PRODUCTION_STAFF
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.permission_name IN (
    'branch:access_all', 'catering:view', 'catering:prepare'
)
WHERE r.role_name = 'PRODUCTION_STAFF'
ON CONFLICT (role_id, permission_id) DO NOTHING;

-- 3. Payment Methods
INSERT INTO payment_methods (method_code, method_name, is_digital)
VALUES
    ('CASH',          'Cash',          FALSE),
    ('UPI',           'UPI',           TRUE),
    ('CARD',          'Card',          TRUE),
    ('BANK_TRANSFER', 'Bank Transfer', TRUE),
    ('OTHER',         'Other',         FALSE)
ON CONFLICT (method_code) DO NOTHING;

-- 4. Customers (Walk-in + sample registered customers)
INSERT INTO customers (customer_code, full_name, phone, email, billing_address, is_walk_in)
VALUES
    ('WALK-IN',  'Walk-in Customer',   NULL,         NULL,                       NULL,                           TRUE),
    ('CUST-001', 'Lakshmi Narayana',   '9848011223', 'lakshmi.n@example.com',    'Jubilee Hills, Rajahmundry',   FALSE),
    ('CUST-002', 'Padmavathi Devi',    '9848022334', 'padma.devi@example.com',   'Danavaipeta, Rajahmundry',     FALSE),
    ('CUST-003', 'Sri Venkateswara Events', '9848033445', 'events@svk.example.com', 'Tilak Road, Rajahmundry',   FALSE)
ON CONFLICT (customer_code) DO NOTHING;

-- 5. Suppliers (sample for payables integration)
INSERT INTO suppliers (supplier_code, supplier_name, phone, email, address, gstin)
VALUES
    ('SUP-001', 'Godavari Dairy & Ghee Co.', '9000111222', 'billing@godavaridairy.example.com', 'Dowleswaram, Rajahmundry', '37AABCG1234A1Z5'),
    ('SUP-002', 'Andhra Spices & Grains',    '9000333444', 'sales@andhraspices.example.com',    'Kakinada Road, AP',        '37AABCA5678B1Z2')
ON CONFLICT (supplier_code) DO NOTHING;

-- 6. Product Categories
INSERT INTO product_categories (category_code, category_name)
VALUES
    ('SWEETS',    'Traditional Sweets'),
    ('SAVOURIES', 'Hot Savouries'),
    ('BAKERY',    'Cakes & Bakery'),
    ('CATERING',  'Catering Trays')
ON CONFLICT (category_code) DO NOTHING;

-- 7. Sample Products across all 3 brands
INSERT INTO products (product_code, barcode, product_name, category_id, brand_id, unit, selling_price, cost_price, tax_percent, track_inventory)
SELECT v.code, v.barcode, v.name, cat.id, br.id, v.unit, v.price, v.cost, v.tax, v.track
FROM (
    VALUES
        ('RP-SW-001', '890100100001', 'Pootharekulu Box (10 pcs)', 'SWEETS',    'RASAPOORNA',  'BOX', 320.00, 190.00,  5.00, TRUE),
        ('RP-SW-002', '890100100002', 'Mysore Pak (500g)',         'SWEETS',    'RASAPOORNA',  'BOX', 280.00, 165.00,  5.00, TRUE),
        ('RP-SW-003', '890100100003', 'Kaju Katli (250g)',         'SWEETS',    'RASAPOORNA',  'BOX', 340.00, 210.00,  5.00, TRUE),
        ('RP-SV-001', '890100100004', 'Andhra Mixture (500g)',     'SAVOURIES', 'RASAPOORNA',  'PKT', 180.00, 100.00, 12.00, TRUE),
        ('MK-SW-001', '890100200001', 'Makarandan Ghee Laddu',     'SWEETS',    'MAKARANDAN',  'KG',  540.00, 340.00,  5.00, TRUE),
        ('MK-SW-002', '890100200002', 'Makarandan Badam Halwa',    'SWEETS',    'MAKARANDAN',  'KG',  780.00, 480.00,  5.00, TRUE),
        ('MK-CT-001', '890100200003', 'Festive Sweet Hamper (2kg)','CATERING',  'MAKARANDAN',  'BOX', 1450.00, 920.00, 5.00, FALSE),
        ('BC-BK-001', '890100300001', 'Black Forest Cake (1kg)',   'BAKERY',    'BAKES_CAKES', 'PCS', 650.00, 370.00, 18.00, TRUE),
        ('BC-BK-002', '890100300002', 'Veg Puff (Pack of 4)',      'BAKERY',    'BAKES_CAKES', 'PKT', 120.00,  65.00,  5.00, TRUE),
        ('BC-BK-003', '890100300003', 'Pineapple Pastry',          'BAKERY',    'BAKES_CAKES', 'PCS',  75.00,  40.00,  5.00, TRUE)
) AS v(code, barcode, name, cat_code, brand_code, unit, price, cost, tax, track)
JOIN product_categories cat ON cat.category_code = v.cat_code
JOIN brands br ON br.brand_code = v.brand_code
ON CONFLICT (product_code) DO NOTHING;

-- 8. Seed initial stock in every sales branch for inventory-tracked products
INSERT INTO branch_inventory (branch_id, product_id, quantity_on_hand)
SELECT b.id, p.id, 100.000
FROM branches b
CROSS JOIN products p
WHERE b.branch_type = 'SALES' AND p.track_inventory = TRUE
ON CONFLICT (branch_id, product_id) DO NOTHING;

-- 9. Sample Purchase Invoice (for Accounting Supplier Payables integration check)
INSERT INTO purchase_invoices (invoice_number, supplier_id, branch_id, invoice_date, due_date, subtotal, tax_amount, total_amount, paid_amount, payment_status, notes)
SELECT 'PINV-2026-0001', s.id, b.id, CURRENT_DATE - INTERVAL '5 days', CURRENT_DATE + INTERVAL '25 days', 10000.00, 500.00, 10500.00, 0.00, 'UNPAID', 'Opening ghee & dairy supply (sample)'
FROM suppliers s, branches b
WHERE s.supplier_code = 'SUP-001' AND b.branch_code = 'TILAK_ROAD'
ON CONFLICT (invoice_number) DO NOTHING;

-- 10. Account Categories
INSERT INTO account_categories (category_code, category_name, normal_balance)
VALUES
    ('ASSET',     'Assets',      'DEBIT'),
    ('LIABILITY', 'Liabilities', 'CREDIT'),
    ('EQUITY',    'Equity',      'CREDIT'),
    ('INCOME',    'Income',      'CREDIT'),
    ('EXPENSE',   'Expenses',    'DEBIT')
ON CONFLICT (category_code) DO NOTHING;

-- 11. Default Chart of Accounts
INSERT INTO chart_of_accounts (account_code, account_name, category_id, account_subtype, is_system, description)
SELECT v.code, v.name, ac.id, v.subtype, v.is_sys, v.descr
FROM (
    VALUES
        -- Assets
        ('1010', 'Cash in Hand',             'ASSET',     'CASH',              TRUE,  'Primary cash drawer / vault ledger'),
        ('1020', 'Bank Account - Main',      'ASSET',     'BANK',              TRUE,  'Primary business current bank account'),
        ('1100', 'Accounts Receivable',      'ASSET',     'RECEIVABLE',        TRUE,  'Customer credit and catering receivables'),
        ('1200', 'Inventory Asset',          'ASSET',     'INVENTORY',         TRUE,  'Merchandise and raw material inventory'),
        ('1300', 'GST Input Tax Credit',     'ASSET',     'TAX_INPUT',         TRUE,  'Input tax credit from purchases'),
        -- Liabilities
        ('2010', 'Accounts Payable',         'LIABILITY', 'PAYABLE',           TRUE,  'Supplier purchase payables'),
        ('2100', 'GST Output Tax Payable',   'LIABILITY', 'TAX_OUTPUT',        TRUE,  'Output GST collected on sales'),
        ('2200', 'Customer Advances',        'LIABILITY', 'OTHER',             TRUE,  'Catering advance deposits prior to final invoice'),
        ('2300', 'Loans & Borrowings',       'LIABILITY', 'OTHER',             FALSE, 'Business loans and borrowings'),
        -- Equity
        ('3010', 'Owner''s Capital',         'EQUITY',    'CAPITAL',           TRUE,  'Initial and additional owner equity'),
        ('3020', 'Retained Earnings',        'EQUITY',    'RETAINED_EARNINGS', TRUE,  'Accumulated business profits'),
        -- Income
        ('4010', 'POS Sales Income',         'INCOME',    'SALES',             TRUE,  'Revenue from retail POS billing counters'),
        ('4020', 'Catering Income',          'INCOME',    'CATERING_INCOME',   TRUE,  'Revenue from catering orders and events'),
        ('4090', 'Other Income',             'INCOME',    'OTHER',             FALSE, 'Miscellaneous operating income'),
        -- Expenses
        ('5010', 'Purchase Expenses',        'EXPENSE',   'COGS',              TRUE,  'Direct raw materials and goods purchased'),
        ('5020', 'Salaries & Wages',         'EXPENSE',   'EXPENSE',           FALSE, 'Staff salaries and wages'),
        ('5030', 'Rent Expense',             'EXPENSE',   'EXPENSE',           FALSE, 'Branch and kitchen rental expense'),
        ('5040', 'Electricity & Utilities',  'EXPENSE',   'EXPENSE',           FALSE, 'Power, water, and utility bills'),
        ('5050', 'Transportation & Delivery','EXPENSE',   'EXPENSE',           FALSE, 'Logistics, fuel, and delivery expenses'),
        ('5060', 'Repairs & Maintenance',    'EXPENSE',   'EXPENSE',           FALSE, 'Equipment and branch maintenance'),
        ('5090', 'Other Operating Expenses', 'EXPENSE',   'EXPENSE',           FALSE, 'Miscellaneous operating expenses')
) AS v(code, name, cat_code, subtype, is_sys, descr)
JOIN account_categories ac ON ac.category_code = v.cat_code
ON CONFLICT (account_code) DO NOTHING;

-- 12. Default Bank Account record linked to 1020
INSERT INTO bank_accounts (account_id, bank_name, account_number_masked, ifsc_code, branch_name)
SELECT id, 'HDFC Bank (Primary Current)', 'XXXX-XXXX-4821', 'HDFC0001234', 'Rajahmundry Main'
FROM chart_of_accounts
WHERE account_code = '1020'
ON CONFLICT (account_id) DO NOTHING;
