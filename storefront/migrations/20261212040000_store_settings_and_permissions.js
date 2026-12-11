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

INSERT INTO admin_permissions (permission_key, description) VALUES
  ('settings.view', 'View store settings'),
  ('settings.manage', 'Change store settings')
ON CONFLICT (permission_key) DO NOTHING;

INSERT INTO admin_role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM admin_roles AS r
CROSS JOIN admin_permissions AS p
WHERE r.role_key = 'owner'
  AND p.permission_key IN ('settings.view', 'settings.manage')
ON CONFLICT DO NOTHING;
  `);
};

exports.down = (pgm) => {
  pgm.sql(String.raw`
DELETE FROM admin_role_permissions
WHERE permission_id IN (
  SELECT id FROM admin_permissions
  WHERE permission_key IN ('settings.view', 'settings.manage')
);
DELETE FROM admin_permissions
WHERE permission_key IN ('settings.view', 'settings.manage');
DROP TABLE IF EXISTS store_settings;
  `);
};
