exports.up = (pgm) => {
  pgm.sql(String.raw`
CREATE TABLE public.paid_stock_reconciliations (
  order_id uuid PRIMARY KEY REFERENCES public.orders(id) ON DELETE RESTRICT,
  payment_attempt_id uuid NOT NULL UNIQUE,
  admin_user_id uuid NOT NULL REFERENCES public.admin_users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (payment_attempt_id, order_id)
    REFERENCES public.payment_attempts(id, order_id) ON DELETE RESTRICT
);
GRANT SELECT (order_id, payment_attempt_id) ON public.paid_stock_reconciliations TO beaulakrafts_app;
GRANT INSERT (order_id, payment_attempt_id, admin_user_id) ON public.paid_stock_reconciliations TO beaulakrafts_app;
  `);
};

exports.down = (pgm) => {
  pgm.sql(String.raw`
LOCK TABLE public.paid_stock_reconciliations IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.paid_stock_reconciliations) THEN
    RAISE EXCEPTION 'Cannot remove paid stock reconciliation history';
  END IF;
END;
$$;
DROP TABLE public.paid_stock_reconciliations;
  `);
};
