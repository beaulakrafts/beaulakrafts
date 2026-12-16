// Adds the setting that lets the owner close the shop with a message.
exports.up = (pgm) => {
  pgm.sql(String.raw`
ALTER TABLE public.store_settings
  DROP CONSTRAINT store_settings_setting_key_check,
  ADD CONSTRAINT store_settings_setting_key_check
    CHECK (setting_key IN ('store', 'storefront', 'closure'));
  `);
};

exports.down = (pgm) => {
  pgm.sql(String.raw`
DELETE FROM public.store_settings WHERE setting_key = 'closure';
ALTER TABLE public.store_settings
  DROP CONSTRAINT store_settings_setting_key_check,
  ADD CONSTRAINT store_settings_setting_key_check
    CHECK (setting_key IN ('store', 'storefront'));
  `);
};
