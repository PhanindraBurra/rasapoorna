-- ============================================================================
-- Seed: 001_initial_data.sql
-- Purpose : Idempotent seed for Rasapoorna Foods master data foundation
--           and initial RBAC roles & permissions.
--
-- SECURITY NOTE:
-- This seed intentionally does NOT create any Super Admin password or POS PIN.
-- Use `npm run bootstrap:admin` inside backend/ to create the initial Super Admin.
-- ============================================================================

-- 1. Branches (3 Sales Branches)
INSERT INTO branches (branch_code, branch_name, branch_type)
VALUES
    ('TILAK_ROAD',      'Tilak Road',       'SALES'),
    ('SYAMALA_THEATRE', 'Syamala Theatre',  'SALES'),
    ('SYAMALA_NAGAR',   'Syamala Nagar',    'SALES')
ON CONFLICT (branch_code) DO NOTHING;

-- 2. Brands (3 Brands)
INSERT INTO brands (brand_code, brand_name)
VALUES
    ('RASAPOORNA',  'Rasapoorna'),
    ('MAKARANDAN',  'Makarandan'),
    ('BAKES_CAKES', 'Bakes & Cakes')
ON CONFLICT (brand_code) DO NOTHING;

-- 3. POS Billing Counters (6 Counters distributed across the 3 sales branches)
--    Placeholder mapping (2 per branch); coordinate final counter names/brand links
--    with the Master Data module developer.
INSERT INTO pos_counters (counter_code, counter_name, branch_id)
SELECT v.counter_code, v.counter_name, b.id
FROM (
    VALUES
        ('TR-POS-1', 'Counter 1', 'TILAK_ROAD'),
        ('TR-POS-2', 'Counter 2', 'TILAK_ROAD'),
        ('ST-POS-1', 'Counter 1', 'SYAMALA_THEATRE'),
        ('ST-POS-2', 'Counter 2', 'SYAMALA_THEATRE'),
        ('SN-POS-1', 'Counter 1', 'SYAMALA_NAGAR'),
        ('SN-POS-2', 'Counter 2', 'SYAMALA_NAGAR')
) AS v(counter_code, counter_name, branch_code)
JOIN branches b ON b.branch_code = v.branch_code
ON CONFLICT (counter_code) DO NOTHING;

-- 4. Roles (Initial Roles)
INSERT INTO roles (role_name, display_name, description, is_system)
VALUES
    ('SUPER_ADMIN', 'Super Admin', 'Full access to all branches, users, roles, dashboard, and business modules.', TRUE),
    ('POS_CASHIER', 'POS Cashier', 'Access limited to assigned branch and POS billing counter.', TRUE)
ON CONFLICT (role_name) DO NOTHING;

-- 5. Permissions
INSERT INTO permissions (permission_name, module_name, description)
VALUES
    -- Branch & Dashboard
    ('branch:access_all',      'branches',   'Access data and operations across all branches'),
    ('dashboard:view_overall', 'dashboard',  'View overall multi-branch business dashboard'),
    ('dashboard:view_pos',     'dashboard',  'View assigned POS counter dashboard'),
    -- Users & Roles
    ('users:view',             'users',      'View user accounts and activity logs'),
    ('users:create',           'users',      'Create new user accounts'),
    ('users:update',           'users',      'Edit user profiles and assignments'),
    ('users:manage_status',    'users',      'Activate or deactivate user accounts'),
    ('users:reset_pin',        'users',      'Reset POS user PINs'),
    ('users:reset_password',   'users',      'Reset administrator passwords'),
    ('roles:manage',           'roles',      'Manage user roles and role assignments'),
    -- Future Module Permissions (placeholders ready for integration)
    ('pos:billing',            'pos',        'Use POS billing on assigned counter'),
    ('sales:view_branch',      'sales',      'View permitted branch sales information'),
    ('day_close:perform',      'pos',        'Perform permitted day-closing operations'),
    ('modules:access_all',     'platform',   'Access all permitted business modules')
ON CONFLICT (permission_name) DO NOTHING;

-- 6. Role -> Permission Mappings
-- Super Admin gets all permissions
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
CROSS JOIN permissions p
WHERE r.role_name = 'SUPER_ADMIN'
ON CONFLICT (role_id, permission_id) DO NOTHING;

-- POS Cashier gets only counter/branch scoped POS permissions
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.permission_name IN (
    'dashboard:view_pos',
    'pos:billing',
    'sales:view_branch',
    'day_close:perform'
)
WHERE r.role_name = 'POS_CASHIER'
ON CONFLICT (role_id, permission_id) DO NOTHING;
