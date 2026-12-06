// Creates admin roles, categories, and media metadata.
exports.up = (pgm) => {
  pgm.sql(String.raw`
-- Admin identities and authorization
CREATE TABLE admin_users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL,
  display_name text NOT NULL,
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'disabled')),
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (btrim(email) <> ''),
  CHECK (btrim(display_name) <> '')
);
CREATE UNIQUE INDEX admin_users_email_ci_uq ON admin_users (lower(btrim(email)));

CREATE TABLE admin_identities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_user_id uuid NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  identity_provider text NOT NULL,
  provider_subject text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (identity_provider, provider_subject)
);
CREATE INDEX admin_identities_user_idx ON admin_identities (admin_user_id);

CREATE TABLE admin_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  role_key text NOT NULL UNIQUE,
  name text NOT NULL,
  description text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (btrim(role_key) <> ''),
  CHECK (btrim(name) <> '')
);

CREATE TABLE admin_permissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  permission_key text NOT NULL UNIQUE,
  description text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (btrim(permission_key) <> '')
);

CREATE TABLE admin_user_roles (
  admin_user_id uuid NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  role_id uuid NOT NULL REFERENCES admin_roles(id) ON DELETE RESTRICT,
  granted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (admin_user_id, role_id)
);
CREATE INDEX admin_user_roles_role_idx ON admin_user_roles (role_id);

CREATE TABLE admin_role_permissions (
  role_id uuid NOT NULL REFERENCES admin_roles(id) ON DELETE CASCADE,
  permission_id uuid NOT NULL REFERENCES admin_permissions(id) ON DELETE RESTRICT,
  PRIMARY KEY (role_id, permission_id)
);
CREATE INDEX admin_role_permissions_permission_idx
  ON admin_role_permissions (permission_id);

-- Categories and R2 object metadata
CREATE TABLE categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text NOT NULL,
  description text,
  is_active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (btrim(name) <> ''),
  CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$')
);
CREATE UNIQUE INDEX categories_name_ci_uq ON categories (lower(btrim(name)));
CREATE UNIQUE INDEX categories_slug_ci_uq ON categories (lower(slug));

CREATE TABLE media_assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  storage_provider text NOT NULL DEFAULT 'cloudflare_r2'
    CHECK (storage_provider = 'cloudflare_r2'),
  bucket_name text NOT NULL,
  object_key text NOT NULL,
  original_filename text,
  content_type text NOT NULL,
  byte_size bigint NOT NULL CHECK (byte_size > 0),
  checksum_sha256 text,
  uploaded_by uuid REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (storage_provider, bucket_name, object_key),
  CHECK (btrim(bucket_name) <> ''),
  CHECK (btrim(object_key) <> ''),
  CHECK (btrim(content_type) <> ''),
  CHECK (checksum_sha256 IS NULL OR checksum_sha256 ~ '^[0-9a-fA-F]{64}$')
);
CREATE INDEX media_assets_uploader_idx ON media_assets (uploaded_by);


  `);
};

exports.down = (pgm) => {
  pgm.sql(String.raw`
DROP TABLE IF EXISTS media_assets;
DROP TABLE IF EXISTS categories;
DROP TABLE IF EXISTS admin_role_permissions;
DROP TABLE IF EXISTS admin_user_roles;
DROP TABLE IF EXISTS admin_permissions;
DROP TABLE IF EXISTS admin_roles;
DROP TABLE IF EXISTS admin_identities;
DROP TABLE IF EXISTS admin_users;
  `);
};
