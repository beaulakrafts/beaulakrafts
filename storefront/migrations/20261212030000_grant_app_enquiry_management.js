// Lets the application role read bulk enquiries and change their status only.
exports.up = (pgm) => {
  pgm.sql(String.raw`
GRANT SELECT ON public.bulk_enquiries, public.bulk_enquiry_items
  TO beaulakrafts_app;
GRANT UPDATE (status, updated_at, closed_at)
  ON public.bulk_enquiries TO beaulakrafts_app;
  `);
};

exports.down = (pgm) => {
  pgm.sql(String.raw`
REVOKE UPDATE (status, updated_at, closed_at)
  ON public.bulk_enquiries FROM beaulakrafts_app;
REVOKE SELECT ON public.bulk_enquiries, public.bulk_enquiry_items
  FROM beaulakrafts_app;
  `);
};
