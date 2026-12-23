-- ============================================================================
-- Seed: 007_stock_transfers_seed.sql
-- Purpose : Idempotent seed for Stock Transfer & Driver permissions + test drivers.
-- ============================================================================

INSERT INTO permissions (permission_name, module_name, description)
VALUES
    ('transfers:create', 'transfers', 'Create, edit, and prepare draft stock transfers'),
    ('transfers:cancel', 'transfers', 'Cancel or reverse dispatched stock transfers'),
    ('drivers:view',     'vehicles',  'View driver master and trip history'),
    ('drivers:manage',   'vehicles',  'Create, update, and activate/deactivate drivers')
ON CONFLICT (permission_name) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r CROSS JOIN permissions p
WHERE r.role_name = 'SUPER_ADMIN'
ON CONFLICT (role_id, permission_id) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.permission_name IN (
    'transfers:view', 'transfers:create', 'transfers:dispatch', 'transfers:cancel',
    'drivers:view', 'drivers:manage', 'vehicles:view', 'vehicles:manage'
) WHERE r.role_name IN ('INVENTORY_MANAGER', 'PRODUCTION_MANAGER')
ON CONFLICT (role_id, permission_id) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.permission_name IN (
    'transfers:view', 'transfers:create', 'transfers:dispatch', 'drivers:view'
) WHERE r.role_name = 'PRODUCTION_STAFF'
ON CONFLICT (role_id, permission_id) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.permission_name IN (
    'transfers:view', 'transfers:receive', 'drivers:view'
) WHERE r.role_name = 'BRANCH_MANAGER'
ON CONFLICT (role_id, permission_id) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.permission_name IN (
    'transfers:view', 'drivers:view', 'vehicles:view'
) WHERE r.role_name = 'ACCOUNTS_STAFF'
ON CONFLICT (role_id, permission_id) DO NOTHING;

-- Test Drivers (clearly sample data until client provides real driver roster)
INSERT INTO drivers (driver_name, mobile_number, license_number, license_expiry_date, notes)
SELECT v.name, v.phone, v.lic, v.exp, v.note
FROM (
    VALUES
        ('Ramesh Babu',  '9848099001', 'AP3920200011122', CURRENT_DATE + 365, 'Primary delivery van driver (TEST DATA)'),
        ('Suresh Kumar', '9848099002', 'AP3920210033344', CURRENT_DATE + 540, 'Backup mini-auto driver (TEST DATA)')
) AS v(name, phone, lic, exp, note)
WHERE NOT EXISTS (SELECT 1 FROM drivers d WHERE UPPER(d.license_number) = UPPER(v.lic));
