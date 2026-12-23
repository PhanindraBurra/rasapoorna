-- ============================================================================
-- Seed: 006_barcode_labels_seed.sql
-- Purpose : Idempotent seed registering existing batch barcodes into
--           barcode_records (preserving identity) + barcode permissions.
-- ============================================================================

INSERT INTO permissions (permission_name, module_name, description)
VALUES
    ('barcodes:view',       'barcodes', 'View barcode registry, label previews, and print history'),
    ('barcodes:regenerate', 'barcodes', 'Supersede and regenerate an existing barcode identifier')
ON CONFLICT (permission_name) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r CROSS JOIN permissions p
WHERE r.role_name = 'SUPER_ADMIN'
ON CONFLICT (role_id, permission_id) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.permission_name IN ('barcodes:view', 'barcodes:print')
WHERE r.role_name IN ('INVENTORY_MANAGER', 'PRODUCTION_MANAGER', 'PURCHASE_MANAGER', 'BRANCH_MANAGER')
ON CONFLICT (role_id, permission_id) DO NOTHING;

-- Backfill existing inventory_batches that already carry a barcode string
INSERT INTO barcode_records (barcode_value, barcode_type, scope_type, product_id, inventory_batch_id, status)
SELECT ib.barcode, 'CODE128', 'BATCH', ib.product_id, ib.id, 'ACTIVE'
FROM inventory_batches ib
WHERE ib.barcode IS NOT NULL
  AND ib.barcode <> ''
  AND NOT EXISTS (
      SELECT 1 FROM barcode_records br
      WHERE br.barcode_value = ib.barcode
         OR (br.inventory_batch_id = ib.id AND br.scope_type = 'BATCH' AND br.status = 'ACTIVE')
  )
ON CONFLICT (barcode_value) DO NOTHING;
