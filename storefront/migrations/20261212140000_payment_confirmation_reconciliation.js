exports.up = (pgm) => {
  pgm.sql(String.raw`
CREATE TABLE public.guest_payment_confirmation_access (
  order_id uuid PRIMARY KEY REFERENCES public.orders(id) ON DELETE RESTRICT,
  token_hash text NOT NULL CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (expires_at > created_at)
);
GRANT SELECT (order_id, token_hash, expires_at) ON public.guest_payment_confirmation_access TO beaulakrafts_app;
GRANT INSERT (order_id, token_hash, expires_at) ON public.guest_payment_confirmation_access TO beaulakrafts_app;

CREATE TABLE public.payment_reconciliation_checks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
  payment_attempt_id uuid NOT NULL REFERENCES public.payment_attempts(id) ON DELETE RESTRICT,
  admin_user_id uuid NOT NULL REFERENCES public.admin_users(id) ON DELETE RESTRICT,
  provider_order_id text,
  outcome text NOT NULL CHECK (outcome IN ('unresolved', 'captured')),
  checked_at timestamptz NOT NULL DEFAULT now()
);
GRANT INSERT (order_id, payment_attempt_id, admin_user_id, provider_order_id, outcome)
  ON public.payment_reconciliation_checks TO beaulakrafts_app;
  `);
};

exports.down = (pgm) => {
  pgm.sql(String.raw`
LOCK TABLE public.guest_payment_confirmation_access, public.payment_reconciliation_checks IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.guest_payment_confirmation_access)
     OR EXISTS (SELECT 1 FROM public.payment_reconciliation_checks) THEN
    RAISE EXCEPTION 'Cannot remove payment confirmation or reconciliation records';
  END IF;
END;
$$;
DROP TABLE public.payment_reconciliation_checks, public.guest_payment_confirmation_access;
  `);
};
