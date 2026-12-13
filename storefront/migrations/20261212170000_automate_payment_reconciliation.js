exports.up = (pgm) => {
  pgm.sql(String.raw`
ALTER TABLE public.payment_reconciliation_checks
  ALTER COLUMN admin_user_id DROP NOT NULL,
  ADD COLUMN source text NOT NULL DEFAULT 'admin'
    CHECK (source IN ('admin', 'system')),
  ADD CONSTRAINT payment_reconciliation_checks_actor_check CHECK (
    (source = 'admin' AND admin_user_id IS NOT NULL)
    OR (source = 'system' AND admin_user_id IS NULL)
  );
REVOKE INSERT (order_id, payment_attempt_id, admin_user_id, provider_order_id, outcome)
  ON public.payment_reconciliation_checks FROM beaulakrafts_app;
REVOKE INSERT, UPDATE, DELETE ON public.payment_reconciliation_checks FROM beaulakrafts_app;
GRANT SELECT ON public.payment_reconciliation_checks TO beaulakrafts_app;

CREATE TABLE public.payment_reconciliation_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL,
  payment_attempt_id uuid NOT NULL,
  source text NOT NULL CHECK (source IN ('admin', 'system')),
  admin_user_id uuid REFERENCES public.admin_users(id) ON DELETE RESTRICT,
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  finished_at timestamptz,
  outcome text NOT NULL DEFAULT 'started'
    CHECK (outcome IN ('started', 'captured', 'unresolved', 'failed', 'conflict')),
  provider_order_status text CHECK (provider_order_status IN ('created', 'attempted', 'paid')),
  provider_payment_statuses text[] NOT NULL DEFAULT '{}'
    CHECK (provider_payment_statuses <@ ARRAY['created', 'authorized', 'captured', 'refunded', 'failed']::text[]),
  CHECK ((source = 'admin' AND admin_user_id IS NOT NULL)
      OR (source = 'system' AND admin_user_id IS NULL)),
  CHECK ((outcome = 'started' AND finished_at IS NULL)
      OR (outcome <> 'started' AND finished_at IS NOT NULL)),
  FOREIGN KEY (payment_attempt_id, order_id)
    REFERENCES public.payment_attempts(id, order_id) ON DELETE RESTRICT
);
CREATE INDEX payment_reconciliation_runs_attempt_time_idx
  ON public.payment_reconciliation_runs (payment_attempt_id, started_at DESC)
  WHERE source = 'system';
GRANT SELECT ON public.payment_reconciliation_runs TO beaulakrafts_app;

CREATE TABLE public.payment_reconciliation_claims (
  order_id uuid PRIMARY KEY REFERENCES public.orders(id) ON DELETE RESTRICT,
  token uuid NOT NULL,
  expires_at timestamptz NOT NULL
);
GRANT SELECT, DELETE ON public.payment_reconciliation_claims TO beaulakrafts_app;
GRANT INSERT (order_id, token, expires_at) ON public.payment_reconciliation_claims TO beaulakrafts_app;
GRANT UPDATE (token, expires_at) ON public.payment_reconciliation_claims TO beaulakrafts_app;

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public;
CREATE TABLE public.payment_reconciliation_audit_key (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  secret bytea NOT NULL CHECK (octet_length(secret) = 32)
);
REVOKE ALL ON public.payment_reconciliation_audit_key FROM PUBLIC, beaulakrafts_app;

CREATE FUNCTION public.record_payment_reconciliation_audit(payload text, signature text)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  audit_key bytea;
  extension_schema name;
  expected bytea;
  supplied bytea;
  mismatch integer := 0;
  data jsonb;
  v_run_id uuid;
  v_order_id uuid;
  v_claim_token uuid;
  result_id uuid;
BEGIN
  IF payload IS NULL OR signature IS NULL OR signature !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Invalid payment reconciliation audit attestation';
  END IF;
  SELECT secret INTO audit_key FROM public.payment_reconciliation_audit_key WHERE singleton;
  IF audit_key IS NULL THEN
    RAISE EXCEPTION 'Payment reconciliation audit key is not configured';
  END IF;
  SELECT n.nspname INTO extension_schema
    FROM pg_catalog.pg_extension e JOIN pg_catalog.pg_namespace n ON n.oid = e.extnamespace
    WHERE e.extname = 'pgcrypto';
  IF extension_schema IS NULL THEN
    RAISE EXCEPTION 'Payment reconciliation audit cryptography is unavailable';
  END IF;
  EXECUTE pg_catalog.format('SELECT %I.hmac($1, $2, ''sha256'')', extension_schema)
    INTO expected USING pg_catalog.convert_to(payload, 'UTF8'), audit_key;
  supplied := pg_catalog.decode(signature, 'hex');
  FOR i IN 0..31 LOOP
    mismatch := mismatch | (pg_catalog.get_byte(expected, i) # pg_catalog.get_byte(supplied, i));
  END LOOP;
  IF mismatch <> 0 THEN
    RAISE EXCEPTION 'Invalid payment reconciliation audit attestation';
  END IF;
  data := payload::jsonb;
  v_run_id := (data->>'runId')::uuid;
  v_order_id := (data->>'orderId')::uuid;
  v_claim_token := (data->>'token')::uuid;
  PERFORM 1 FROM public.payment_reconciliation_claims c
    WHERE c.order_id = v_order_id
      AND c.token = v_claim_token AND c.expires_at > pg_catalog.clock_timestamp()
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment reconciliation lease expired';
  END IF;
  IF data->>'operation' = 'start' THEN
    INSERT INTO public.payment_reconciliation_runs
      (id, order_id, payment_attempt_id, source, admin_user_id)
    VALUES (v_run_id, v_order_id, (data->>'attemptId')::uuid, data->>'source',
      (data->>'adminId')::uuid);
  ELSIF data->>'operation' = 'finish' THEN
    IF data->>'outcome' NOT IN ('captured', 'unresolved', 'failed', 'conflict')
       OR (data->>'checked' IS NOT NULL AND data->>'checked' NOT IN ('captured', 'unresolved'))
       OR (data->>'outcome' = 'captured' AND data->>'checked' IS DISTINCT FROM 'captured')
       OR (data->>'checked' = 'captured' AND data->>'outcome' IS DISTINCT FROM 'captured') THEN
      RAISE EXCEPTION 'Invalid payment reconciliation audit outcome';
    END IF;
    IF data->>'outcome' = 'captured' AND NOT EXISTS (
      SELECT 1 FROM public.payment_reconciliation_runs r
      JOIN public.payment_attempts p ON p.id = r.payment_attempt_id AND p.order_id = r.order_id
      WHERE r.id = v_run_id AND r.order_id = v_order_id
        AND p.captured_at IS NOT NULL AND p.provider_payment_id IS NOT NULL
    ) THEN
      RAISE EXCEPTION 'Captured payment state is missing';
    END IF;
    UPDATE public.payment_reconciliation_runs r
      SET outcome = data->>'outcome', finished_at = pg_catalog.clock_timestamp(),
          provider_order_status = data->>'orderStatus',
          provider_payment_statuses = ARRAY(SELECT jsonb_array_elements_text(data->'paymentStatuses'))
      WHERE r.id = v_run_id AND r.order_id = v_order_id
        AND r.outcome = 'started'
      RETURNING r.id INTO result_id;
    IF result_id IS NULL THEN
      RAISE EXCEPTION 'Payment reconciliation audit record changed';
    END IF;
    IF data->>'checked' IS NOT NULL THEN
      INSERT INTO public.payment_reconciliation_checks
        (order_id, payment_attempt_id, admin_user_id, provider_order_id, outcome, source)
      SELECT r.order_id, r.payment_attempt_id, r.admin_user_id, data->>'providerOrderId',
        data->>'checked', r.source
      FROM public.payment_reconciliation_runs r WHERE r.id = v_run_id;
    END IF;
  ELSE
    RAISE EXCEPTION 'Invalid payment reconciliation audit operation';
  END IF;
  RETURN v_run_id;
END;
$$;
REVOKE ALL ON FUNCTION public.record_payment_reconciliation_audit(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_payment_reconciliation_audit(text, text) TO beaulakrafts_app;
  `);
};

exports.down = (pgm) => {
  pgm.sql(String.raw`
LOCK TABLE public.payment_reconciliation_checks, public.payment_reconciliation_runs,
  public.payment_reconciliation_claims IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.payment_reconciliation_runs)
     OR EXISTS (SELECT 1 FROM public.payment_reconciliation_claims)
     OR EXISTS (SELECT 1 FROM public.payment_reconciliation_checks WHERE source = 'system') THEN
    RAISE EXCEPTION 'Cannot remove automated reconciliation history';
  END IF;
END;
$$;
DROP FUNCTION public.record_payment_reconciliation_audit(text, text);
DROP TABLE public.payment_reconciliation_audit_key, public.payment_reconciliation_claims,
  public.payment_reconciliation_runs;
REVOKE SELECT ON public.payment_reconciliation_checks FROM beaulakrafts_app;
GRANT INSERT (order_id, payment_attempt_id, admin_user_id, provider_order_id, outcome)
  ON public.payment_reconciliation_checks TO beaulakrafts_app;
ALTER TABLE public.payment_reconciliation_checks
  DROP CONSTRAINT payment_reconciliation_checks_actor_check,
  DROP COLUMN source,
  ALTER COLUMN admin_user_id SET NOT NULL;
  `);
};
