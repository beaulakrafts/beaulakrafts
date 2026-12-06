// Enables btree_gist for bulk-tier exclusion constraints.
exports.up = (pgm) => {
  pgm.sql(String.raw`
CREATE EXTENSION IF NOT EXISTS btree_gist;


  `);
};

exports.down = () => {
  // Keep the extension because it may predate this migration or have other users.
};
