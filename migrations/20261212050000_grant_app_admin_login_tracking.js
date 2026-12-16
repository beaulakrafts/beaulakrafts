// Lets the application role record an admin's last sign-in time and nothing else.
exports.up = (pgm) => {
  pgm.sql(String.raw`
GRANT UPDATE (last_login_at) ON public.admin_users TO beaulakrafts_app;
  `);
};

exports.down = (pgm) => {
  pgm.sql(String.raw`
REVOKE UPDATE (last_login_at) ON public.admin_users FROM beaulakrafts_app;
  `);
};
