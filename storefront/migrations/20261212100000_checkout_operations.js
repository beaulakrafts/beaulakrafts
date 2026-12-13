// Persistent rate-limit buckets and retry visibility for checkout operations.
exports.up = (pgm) => {
  pgm.sql(String.raw`
CREATE TABLE public.checkout_rate_limits (
  scope text NOT NULL,
  subject_hash text NOT NULL,
  window_started_at timestamptz NOT NULL,
  hits integer NOT NULL CHECK (hits > 0),
  PRIMARY KEY (scope, subject_hash)
);
CREATE INDEX checkout_rate_limits_window_idx
  ON public.checkout_rate_limits (window_started_at);

CREATE TABLE public.checkout_expiry_failures (
  reservation_id uuid PRIMARY KEY REFERENCES public.inventory_reservations(id) ON DELETE RESTRICT,
  attempts integer NOT NULL CHECK (attempts > 0),
  last_failed_at timestamptz NOT NULL,
  next_retry_at timestamptz NOT NULL,
  error_code text NOT NULL
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.checkout_rate_limits TO beaulakrafts_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.checkout_expiry_failures TO beaulakrafts_app;
  `);
};

exports.down = (pgm) => {
  pgm.sql(String.raw`
DROP TABLE public.checkout_expiry_failures;
DROP TABLE public.checkout_rate_limits;
  `);
};
