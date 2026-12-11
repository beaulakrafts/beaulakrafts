// Adds the store settings table and the settings permissions.
exports.up = (pgm) => {
  pgm.sql(String.raw`
CREATE TABLE store_settings (
  setting_key text PRIMARY KEY
    CHECK (setting_key IN ('store', 'storefront')),
  value jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(value) = 'object'),
  updated_by uuid REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Records only the rows this migration actually inserts, so that rollback
-- never removes permissions or role links that existed beforehand.
CREATE TABLE store_settings_migration_created (
  permission_id uuid NOT NULL,
  role_id uuid,
  UNIQUE (permission_id, role_id)
);

WITH inserted AS (
  INSERT INTO admin_permissions (permission_key, description) VALUES
    ('settings.view', 'View store settings'),
    ('settings.manage', 'Change store settings')
  ON CONFLICT (permission_key) DO NOTHING
  RETURNING id
)
INSERT INTO store_settings_migration_created (permission_id, role_id)
SELECT id, NULL FROM inserted;

WITH inserted AS (
  INSERT INTO admin_role_permissions (role_id, permission_id)
  SELECT r.id, p.id
  FROM admin_roles AS r
  CROSS JOIN admin_permissions AS p
  WHERE r.role_key = 'owner'
    AND p.permission_key IN ('settings.view', 'settings.manage')
  ON CONFLICT DO NOTHING
  RETURNING role_id, permission_id
)
INSERT INTO store_settings_migration_created (permission_id, role_id)
SELECT permission_id, role_id FROM inserted;
  `);
};

exports.down = (pgm) => {
  pgm.sql(String.raw`
DELETE FROM admin_role_permissions AS rp
USING store_settings_migration_created AS c
WHERE c.role_id IS NOT NULL
  AND rp.role_id = c.role_id
  AND rp.permission_id = c.permission_id;

-- Permissions are removed only if this migration created them and nothing
-- else references them any more.
DELETE FROM admin_permissions AS p
USING store_settings_migration_created AS c
WHERE c.role_id IS NULL
  AND p.id = c.permission_id
  AND NOT EXISTS (
    SELECT 1 FROM admin_role_permissions AS rp WHERE rp.permission_id = p.id
  );

DROP TABLE store_settings_migration_created;
DROP TABLE IF EXISTS store_settings;
  `);
};
