// Records provider-order initiation before making an external request.
exports.up = (pgm) => {
  pgm.sql(String.raw`
CREATE TABLE public.razorpay_order_initiations (
  payment_attempt_id uuid PRIMARY KEY REFERENCES public.payment_attempts(id) ON DELETE RESTRICT,
  receipt text NOT NULL UNIQUE CHECK (receipt ~ '^[a-zA-Z0-9_-]{1,40}$'),
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.razorpay_order_initiations TO beaulakrafts_app;
GRANT INSERT (payment_attempt_id, receipt) ON public.razorpay_order_initiations TO beaulakrafts_app;
GRANT UPDATE (provider_order_id, provider_payment_id, checkout_signature_verified_at,
              captured_at, manual_review_reason)
  ON public.payment_attempts TO beaulakrafts_app;
GRANT SELECT (id, provider_event_id, payload) ON public.payment_webhook_events TO beaulakrafts_app;
GRANT INSERT (provider_event_id, event_type, payment_attempt_id, signature_verified_at,
              processing_status, payload, processed_at, failure_code)
  ON public.payment_webhook_events TO beaulakrafts_app;
GRANT INSERT (order_id, payment_attempt_id, reason) ON public.manual_payment_reviews TO beaulakrafts_app;
  `);
};

exports.down = (pgm) => {
  pgm.sql(String.raw`
LOCK TABLE public.razorpay_order_initiations, public.payment_webhook_events IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.razorpay_order_initiations)
     OR EXISTS (SELECT 1 FROM public.payment_webhook_events) THEN
    RAISE EXCEPTION 'Cannot remove Razorpay checkout while payment records exist';
  END IF;
END;
$$;
REVOKE INSERT (order_id, payment_attempt_id, reason) ON public.manual_payment_reviews FROM beaulakrafts_app;
REVOKE INSERT (provider_event_id, event_type, payment_attempt_id, signature_verified_at,
               processing_status, payload, processed_at, failure_code)
  ON public.payment_webhook_events FROM beaulakrafts_app;
REVOKE SELECT (id, provider_event_id, payload) ON public.payment_webhook_events FROM beaulakrafts_app;
REVOKE UPDATE (provider_order_id, provider_payment_id, checkout_signature_verified_at,
               captured_at, manual_review_reason)
  ON public.payment_attempts FROM beaulakrafts_app;
DROP TABLE public.razorpay_order_initiations;
  `);
};
