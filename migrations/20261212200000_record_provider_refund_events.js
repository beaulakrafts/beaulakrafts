exports.up = (pgm) => {
  pgm.sql(String.raw`
CREATE TABLE public.provider_refund_events (
  webhook_event_id uuid PRIMARY KEY REFERENCES public.payment_webhook_events(id) ON DELETE RESTRICT,
  payment_attempt_id uuid NOT NULL REFERENCES public.payment_attempts(id) ON DELETE RESTRICT,
  provider_refund_id text NOT NULL CHECK (provider_refund_id ~ '^rfnd_[A-Za-z0-9]+$'),
  provider_payment_id text NOT NULL CHECK (provider_payment_id ~ '^pay_[A-Za-z0-9]+$'),
  amount_paise bigint NOT NULL CHECK (amount_paise > 0),
  currency text NOT NULL,
  provider_status text NOT NULL CHECK (provider_status IN ('pending', 'processed', 'failed')),
  payment_captured boolean NOT NULL,
  request_matched boolean NOT NULL,
  details_match boolean NOT NULL,
  contradicts_history boolean NOT NULL,
  requires_review boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX provider_refund_events_attempt_idx ON public.provider_refund_events (payment_attempt_id);
CREATE INDEX provider_refund_events_refund_idx ON public.provider_refund_events (provider_refund_id);
GRANT SELECT ON public.provider_refund_events TO beaulakrafts_app;
GRANT INSERT (webhook_event_id, payment_attempt_id, provider_refund_id, provider_payment_id,
              amount_paise, currency, provider_status, payment_captured, request_matched,
              details_match, contradicts_history, requires_review)
  ON public.provider_refund_events TO beaulakrafts_app;
  `);
};

exports.down = (pgm) => {
  pgm.sql(String.raw`
LOCK TABLE public.provider_refund_events IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.provider_refund_events) THEN
    RAISE EXCEPTION 'Cannot remove provider refund history';
  END IF;
END;
$$;
DROP TABLE public.provider_refund_events;
  `);
};
