-- ============================================================================
-- Seed: 008_gst_reports_seed.sql
-- Purpose : Idempotent permissions & grants for GST & Reports, Contra Vouchers,
--           AR Customer Collections, and POS session reopening.
-- ============================================================================

INSERT INTO permissions (permission_name, module_name, description)
VALUES
    ('gst:view',           'gst',        'View GST dashboard, GSTR-1, GSTR-3B, HSN/SAC, Document Register, and Analytics'),
    ('gst:export',         'gst',        'Export GST and analytics CSV / JSON reports'),
    ('accounting:contra',  'accounting', 'Create and post Contra Vouchers (Cash <-> Bank)'),
    ('pos:session_reopen', 'pos',        'Reopen a closed POS day session with audit reason')
ON CONFLICT (permission_name) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.permission_name IN ('gst:view', 'gst:export', 'accounting:contra', 'pos:session_reopen')
WHERE r.role_name = 'SUPER_ADMIN'
ON CONFLICT (role_id, permission_id) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.permission_name IN ('gst:view', 'gst:export', 'accounting:contra')
WHERE r.role_name = 'ACCOUNTS_STAFF'
ON CONFLICT (role_id, permission_id) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.permission_name IN ('gst:view', 'pos:session_reopen')
WHERE r.role_name = 'BRANCH_MANAGER'
ON CONFLICT (role_id, permission_id) DO NOTHING;
