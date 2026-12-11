-- Validate monitoring_events foreign keys in a separate transaction after cutover commit.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'monitoring_events_attempt_id_fkey'
      AND conrelid = 'public.monitoring_events'::regclass
      AND NOT convalidated
  ) THEN
    ALTER TABLE monitoring_events
      VALIDATE CONSTRAINT monitoring_events_attempt_id_fkey;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'monitoring_events_attempt_relationship_fk'
      AND conrelid = 'public.monitoring_events'::regclass
      AND NOT convalidated
  ) THEN
    ALTER TABLE monitoring_events
      VALIDATE CONSTRAINT monitoring_events_attempt_relationship_fk;
  END IF;
END
$$;
