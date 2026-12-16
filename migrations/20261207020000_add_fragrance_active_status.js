// Adds active status for managed fragrance catalogue records.
exports.up = (pgm) => {
  pgm.sql(String.raw`
ALTER TABLE fragrances
  ADD COLUMN is_active boolean NOT NULL DEFAULT true;

CREATE INDEX fragrances_active_name_idx
  ON fragrances (is_active, lower(btrim(name)));
  `);
};

exports.down = (pgm) => {
  pgm.sql(String.raw`
DROP INDEX IF EXISTS fragrances_active_name_idx;

ALTER TABLE fragrances
  DROP COLUMN IF EXISTS is_active;
  `);
};
