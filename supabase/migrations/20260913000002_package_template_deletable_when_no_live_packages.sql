-- Make a package template deletable once no LIVE package depends on it.
--
-- Before this, customer_packages.template_id was NOT NULL with an ON DELETE NO
-- ACTION foreign key, so ANY package row -- including long-cancelled and
-- exhausted ones -- permanently pinned its template. A provider who retired a
-- package could never remove it from their list, only switch it off.
--
-- Checking status in the application alone does NOT fix that: the FK fires
-- regardless of status, so the delete would pass the app check and then abort
-- with a raw constraint error. The constraint itself has to change.
--
-- HISTORY IS PRESERVED, not cascaded. Deleting the template must not delete
-- the packages people actually bought, nor their ledger. So:
--   * template_name is snapshot onto customer_packages and kept current by a
--     trigger, so a package can still say what it was after its template is
--     gone;
--   * template_id becomes nullable with ON DELETE SET NULL, which severs the
--     link and leaves every customer_packages and package_usage_log row intact.
--
-- CASCADE was rejected: it would take the customer_packages rows with it, and
-- package_usage_log cascades from those in turn -- silently destroying the
-- audit trail for money that was actually taken.
--
-- Verified on DEV: deleting a template with 3 cancelled packages left all 3
-- packages and all 18 of their ledger rows intact, template_id NULL, and the
-- packages still naming themselves from the snapshot.
--
-- Applied to DEV as migration
-- `package_template_deletable_when_no_live_packages`.

-- 1. Snapshot column, backfilled from the templates that still exist.
ALTER TABLE customer_packages ADD COLUMN IF NOT EXISTS template_name text;

UPDATE customer_packages cp
   SET template_name = t.name
  FROM package_templates t
 WHERE t.id = cp.template_id
   AND cp.template_name IS DISTINCT FROM t.name;

-- 2. Keep it filled automatically, so every insert path is covered -- the
--    provider's sell flow, package_request_purchase, and the welcome grant --
--    without each having to remember.
CREATE OR REPLACE FUNCTION public.fill_customer_package_template_name()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public AS $$
BEGIN
  IF NEW.template_name IS NULL AND NEW.template_id IS NOT NULL THEN
    SELECT name INTO NEW.template_name
      FROM package_templates WHERE id = NEW.template_id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_fill_customer_package_template_name ON public.customer_packages;
CREATE TRIGGER trg_fill_customer_package_template_name
  BEFORE INSERT ON public.customer_packages
  FOR EACH ROW EXECUTE FUNCTION public.fill_customer_package_template_name();

-- 3. Sever-on-delete instead of block-on-delete.
ALTER TABLE customer_packages ALTER COLUMN template_id DROP NOT NULL;
ALTER TABLE customer_packages DROP CONSTRAINT customer_packages_template_id_fkey;
ALTER TABLE customer_packages
  ADD CONSTRAINT customer_packages_template_id_fkey
  FOREIGN KEY (template_id) REFERENCES package_templates(id) ON DELETE SET NULL;
