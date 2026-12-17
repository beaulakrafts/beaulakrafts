// Records which policy version a customer agreed to at checkout, and when.
// Older orders have neither, because the question was not asked then.
exports.up = (pgm) => {
  pgm.sql(String.raw`
ALTER TABLE public.orders
  ADD COLUMN policy_version integer CHECK (policy_version > 0),
  ADD COLUMN policy_accepted_at timestamptz,
  ADD CONSTRAINT orders_policy_consent_check
    CHECK ((policy_version IS NULL) = (policy_accepted_at IS NULL));
GRANT INSERT (policy_version, policy_accepted_at) ON public.orders TO beaulakrafts_app;
  `);
};

exports.down = (pgm) => {
  pgm.sql(String.raw`
ALTER TABLE public.orders
  DROP CONSTRAINT orders_policy_consent_check,
  DROP COLUMN policy_accepted_at,
  DROP COLUMN policy_version;
  `);
};
