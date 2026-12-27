-- Optional description text per service, shown to customers with the service.
-- NULL = no description (every existing row): the UI stays as it is today.
-- Additive and nullable, no default, no backfill, no policy or grant change.
-- Apply BEFORE deploying the app: the service form writes this column.

BEGIN;
SET LOCAL lock_timeout = '3s';
ALTER TABLE public.provider_services
  ADD COLUMN description text
  CONSTRAINT provider_services_description_length
  CHECK (description IS NULL OR char_length(description) <= 300);
COMMIT;
