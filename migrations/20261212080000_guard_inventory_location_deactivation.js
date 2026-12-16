// Coordinates allocation and location deactivation without granting the
// runtime role permission to update locations.
exports.up = (pgm) => {
  pgm.sql(String.raw`
CREATE FUNCTION public.lock_active_inventory_locations(location_ids uuid[])
RETURNS SETOF uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock_shared(1112169281, 1280262987);
  RETURN QUERY
    SELECT l.id FROM public.inventory_locations AS l
    WHERE l.id = ANY(location_ids) AND l.is_active
    ORDER BY l.id
    FOR SHARE;
END;
$$;
REVOKE ALL ON FUNCTION public.lock_active_inventory_locations(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lock_active_inventory_locations(uuid[]) TO beaulakrafts_app;

CREATE FUNCTION public.serialize_inventory_location_activation()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(1112169281, 1280262987);
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.serialize_inventory_location_activation() FROM PUBLIC;
CREATE TRIGGER inventory_locations_serialize_activation
BEFORE UPDATE OF is_active ON public.inventory_locations
FOR EACH STATEMENT EXECUTE FUNCTION public.serialize_inventory_location_activation();

CREATE FUNCTION public.prevent_reserved_location_deactivation()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog
AS $$
BEGIN
  IF OLD.is_active AND NOT NEW.is_active THEN
    IF current_setting('transaction_isolation') <> 'read committed' THEN
      RAISE EXCEPTION 'Location deactivation requires READ COMMITTED isolation';
    END IF;
    PERFORM 1 FROM public.inventory_balances AS b
      WHERE b.location_id = OLD.id
      ORDER BY b.product_id
      FOR UPDATE;
    IF EXISTS (
      SELECT 1 FROM public.inventory_balances AS b
      WHERE b.location_id = OLD.id AND b.quantity_reserved > 0
    ) THEN
      RAISE EXCEPTION 'Cannot deactivate a location with reserved stock'
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.prevent_reserved_location_deactivation() FROM PUBLIC;
CREATE TRIGGER inventory_locations_prevent_reserved_deactivation
BEFORE UPDATE OF is_active ON public.inventory_locations
FOR EACH ROW EXECUTE FUNCTION public.prevent_reserved_location_deactivation();
  `);
};

exports.down = (pgm) => {
  pgm.sql(String.raw`
DROP TRIGGER inventory_locations_prevent_reserved_deactivation ON public.inventory_locations;
DROP TRIGGER inventory_locations_serialize_activation ON public.inventory_locations;
DROP FUNCTION public.prevent_reserved_location_deactivation();
DROP FUNCTION public.serialize_inventory_location_activation();
DROP FUNCTION public.lock_active_inventory_locations(uuid[]);
  `);
};
