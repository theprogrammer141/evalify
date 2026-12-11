DO $$
BEGIN
  IF to_regclass('public.enrollments') IS NOT NULL THEN
    INSERT INTO examination_enrollments (examination_id, candidate_id, enrolled_at)
    SELECT examination_id, candidate_id, created_at
    FROM enrollments
    WHERE status = 'ENROLLED'
    ON CONFLICT (examination_id, candidate_id) DO NOTHING;
  END IF;
END
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'attempts_identity_unique'
      AND conrelid = 'public.attempts'::regclass
  ) THEN
    ALTER TABLE attempts
      ADD CONSTRAINT attempts_identity_unique
      UNIQUE (id, examination_id, candidate_id);
  END IF;
END
$$;

DELETE FROM monitoring_events
WHERE NOT EXISTS (
  SELECT 1
  FROM attempts
  WHERE attempts.id = monitoring_events.attempt_id
    AND attempts.examination_id = monitoring_events.examination_id
    AND attempts.candidate_id = monitoring_events.candidate_id
);

ALTER TABLE monitoring_events
  DROP CONSTRAINT IF EXISTS monitoring_events_attempt_id_fkey,
  DROP CONSTRAINT IF EXISTS monitoring_events_attempt_relationship_fk;

ALTER TABLE monitoring_events
  ADD CONSTRAINT monitoring_events_attempt_id_fkey
    FOREIGN KEY (attempt_id)
    REFERENCES attempts(id)
    ON DELETE CASCADE,
  ADD CONSTRAINT monitoring_events_attempt_relationship_fk
    FOREIGN KEY (attempt_id, examination_id, candidate_id)
    REFERENCES attempts(id, examination_id, candidate_id)
    ON DELETE CASCADE;

DROP TABLE IF EXISTS examination_attempt_answers;
DROP TABLE IF EXISTS attempt_questions;
DROP TABLE IF EXISTS examination_attempts;
DROP TABLE IF EXISTS enrollments;
DROP TYPE IF EXISTS enrollment_status;
