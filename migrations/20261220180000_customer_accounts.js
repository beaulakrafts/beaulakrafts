// Optional customer accounts: saved details, emailed sign-in codes and signed-in devices.
// Orders are not linked here: an account sees the orders placed with its email.
exports.up = (pgm) => {
  pgm.sql(String.raw`
CREATE TABLE public.customer_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE CHECK (email = lower(btrim(email)) AND email <> ''),
  name text,
  phone_e164 text,
  address_line_1 text,
  address_line_2 text,
  city text,
  state_or_union_territory text,
  postal_code text CHECK (postal_code ~ '^[1-9][0-9]{5}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_login_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.customer_login_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL,
  code_hash text NOT NULL,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);
CREATE INDEX customer_login_codes_email_idx
  ON public.customer_login_codes (email, created_at DESC);
CREATE INDEX customer_login_codes_created_idx
  ON public.customer_login_codes (created_at);

CREATE TABLE public.customer_sessions (
  token_hash text PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES public.customer_accounts(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX customer_sessions_account_idx ON public.customer_sessions (account_id);
CREATE INDEX customer_sessions_expires_idx ON public.customer_sessions (expires_at);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.customer_accounts TO beaulakrafts_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.customer_login_codes TO beaulakrafts_app;
GRANT SELECT, INSERT, DELETE ON public.customer_sessions TO beaulakrafts_app;
  `);
};

exports.down = (pgm) => {
  pgm.sql(String.raw`
DROP TABLE public.customer_sessions;
DROP TABLE public.customer_login_codes;
DROP TABLE public.customer_accounts;
  `);
};
