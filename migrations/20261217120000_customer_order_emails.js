// Lets order_alerts also record the emails sent to customers.
exports.up = (pgm) => {
  pgm.sql(String.raw`
ALTER TABLE public.order_alerts
  DROP CONSTRAINT order_alerts_channel_check,
  ADD CONSTRAINT order_alerts_channel_check
    CHECK (channel IN ('email', 'whatsapp', 'customer_paid', 'customer_shipped'));
  `);
};

exports.down = (pgm) => {
  pgm.sql(String.raw`
DELETE FROM public.order_alerts WHERE channel IN ('customer_paid', 'customer_shipped');
ALTER TABLE public.order_alerts
  DROP CONSTRAINT order_alerts_channel_check,
  ADD CONSTRAINT order_alerts_channel_check
    CHECK (channel IN ('email', 'whatsapp'));
  `);
};
