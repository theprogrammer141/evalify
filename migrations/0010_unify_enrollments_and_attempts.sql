-- Prevent legacy writers from mutating legacy tables during cutover.
DO $$
BEGIN
  IF to_regclass('public.enrollments') IS NOT NULL THEN
    EXECUTE 'LOCK TABLE public.enrollments IN ACCESS EXCLUSIVE MODE';
  END IF;
  IF to_regclass('public.examination_attempts') IS NOT NULL THEN
    EXECUTE 'LOCK TABLE public.examination_attempts IN ACCESS EXCLUSIVE MODE';
  END IF;
  IF to_regclass('public.attempt_questions') IS NOT NULL THEN
    EXECUTE 'LOCK TABLE public.attempt_questions IN ACCESS EXCLUSIVE MODE';
  END IF;
  IF to_regclass('public.examination_attempt_answers') IS NOT NULL THEN
    EXECUTE 'LOCK TABLE public.examination_attempt_answers IN ACCESS EXCLUSIVE MODE';
  END IF;
END
$$;

-- Reconcile legacy enrollments: only backfill rows confirmed by an attempt, and
-- abort if ambiguous legacy-only ENROLLED rows remain absent from examination_enrollments.
DO $$
DECLARE
  unreconciled_enrollments integer;
BEGIN
  IF to_regclass('public.enrollments') IS NOT NULL THEN
    EXECUTE $sql$
      INSERT INTO examination_enrollments (examination_id, candidate_id, enrolled_at)
      SELECT e.examination_id, e.candidate_id, e.created_at
      FROM enrollments e
      WHERE e.status = 'ENROLLED'
        AND EXISTS (
          SELECT 1
          FROM attempts a
          WHERE a.examination_id = e.examination_id
            AND a.candidate_id = e.candidate_id
        )
      ON CONFLICT (examination_id, candidate_id) DO NOTHING
    $sql$;

    EXECUTE $sql$
      SELECT count(*)
      FROM enrollments e
      WHERE e.status = 'ENROLLED'
        AND NOT EXISTS (
          SELECT 1
          FROM examination_enrollments ee
          WHERE ee.examination_id = e.examination_id
            AND ee.candidate_id = e.candidate_id
        )
    $sql$ INTO unreconciled_enrollments;

    IF unreconciled_enrollments > 0 THEN
      RAISE EXCEPTION
        'Cannot complete enrollment cutover: % legacy ENROLLED row(s) in enrollments are missing from examination_enrollments without a confirmed attempt. Reconcile prior removals vs active enrollments before running migration 0010.',
        unreconciled_enrollments;
    END IF;
  END IF;
END
$$;

-- Preserve legacy examination_attempts, attempt_questions, and examination_attempt_answers
-- in canonical attempts and attempt_answers before repointing monitoring_events or dropping tables.
DO $$
DECLARE
  conflicting_attempts integer;
  missing_snapshot_attempts integer;
  invalid_answers integer;
  unmigrated_attempts integer;
  unmigrated_answers integer;
BEGIN
  IF to_regclass('public.examination_attempts') IS NOT NULL THEN
    EXECUTE $sql$
      SELECT count(*)
      FROM examination_attempts ea
      JOIN attempts a
        ON a.examination_id = ea.examination_id
       AND a.candidate_id = ea.candidate_id
      WHERE a.id <> ea.id
    $sql$ INTO conflicting_attempts;

    IF conflicting_attempts > 0 THEN
      RAISE EXCEPTION
        'Cannot preserve legacy attempts: % examination_attempts row(s) conflict with a different canonical attempt for the same (examination_id, candidate_id).',
        conflicting_attempts;
    END IF;

    IF to_regclass('public.attempt_questions') IS NULL THEN
      EXECUTE $sql$
        SELECT count(*)
        FROM examination_attempts ea
        WHERE NOT EXISTS (
          SELECT 1 FROM attempts a WHERE a.id = ea.id
        )
      $sql$ INTO missing_snapshot_attempts;

      IF missing_snapshot_attempts > 0 THEN
        RAISE EXCEPTION
          'Cannot preserve % legacy examination_attempts row(s): attempt_questions table is missing.',
          missing_snapshot_attempts;
      END IF;
    ELSE
      EXECUTE $sql$
        SELECT count(*)
        FROM examination_attempts ea
        WHERE NOT EXISTS (
          SELECT 1 FROM attempts a WHERE a.id = ea.id
        )
          AND NOT EXISTS (
            SELECT 1 FROM attempt_questions aq WHERE aq.attempt_id = ea.id
          )
      $sql$ INTO missing_snapshot_attempts;

      IF missing_snapshot_attempts > 0 THEN
        RAISE EXCEPTION
          'Cannot preserve % legacy examination_attempts row(s) without attempt_questions rows to build canonical snapshots.',
          missing_snapshot_attempts;
      END IF;

      IF to_regclass('public.examination_attempt_answers') IS NOT NULL THEN
        EXECUTE $sql$
          SELECT count(*)
          FROM examination_attempt_answers eaa
          JOIN examination_attempts ea ON ea.id = eaa.attempt_id
          JOIN attempt_questions aq
            ON aq.id = eaa.question_id
           AND aq.attempt_id = eaa.attempt_id
          WHERE NOT EXISTS (
            SELECT 1 FROM attempts a WHERE a.id = ea.id
          )
            AND NOT (
              (
                aq.type::text = 'SINGLE_CHOICE'
                AND eaa.response->>'type' = 'options'
                AND jsonb_typeof(eaa.response->'optionIds') = 'array'
                AND (
                  jsonb_array_length(eaa.response->'optionIds') = 0
                  OR (
                    jsonb_array_length(eaa.response->'optionIds') = 1
                    AND jsonb_typeof(eaa.response->'optionIds'->0) = 'string'
                    AND eaa.response->'optionIds'->>0 <> ''
                  )
                )
              )
              OR (
                aq.type::text = 'MULTIPLE_SELECT'
                AND eaa.response->>'type' = 'options'
                AND jsonb_typeof(eaa.response->'optionIds') = 'array'
                AND NOT jsonb_path_exists(
                  eaa.response,
                  '$.optionIds[*] ? (@.type() != "string")'
                )
              )
              OR (
                aq.type::text IN ('WRITTEN', 'WRITTEN_RESPONSE')
                AND eaa.response->>'type' = 'text'
                AND jsonb_typeof(eaa.response->'text') = 'string'
              )
            )
        $sql$ INTO invalid_answers;

        IF invalid_answers > 0 THEN
          RAISE EXCEPTION
            'Cannot preserve legacy answers: % examination_attempt_answers row(s) have incompatible response payloads.',
            invalid_answers;
        END IF;
      END IF;

      EXECUTE $sql$
        INSERT INTO attempts (
          id,
          examination_id,
          candidate_id,
          status,
          started_at,
          expires_at,
          finalized_at,
          snapshot,
          created_at
        )
        SELECT
          ea.id,
          ea.examination_id,
          ea.candidate_id,
          ea.status,
          ea.started_at,
          ea.expires_at,
          ea.finalized_at,
          jsonb_build_object(
            'examTitle', e.title,
            'instructions', e.instructions,
            'questions', (
              SELECT jsonb_agg(
                jsonb_build_object(
                  'id', aq.id,
                  'type', CASE
                    WHEN aq.type::text = 'WRITTEN_RESPONSE' THEN 'WRITTEN'
                    ELSE aq.type::text
                  END,
                  'prompt', aq.prompt,
                  'marks', aq.marks,
                  'position', aq.position - 1,
                  'options', aq.options,
                  'markingRules', CASE
                    WHEN aq.type::text = 'SINGLE_CHOICE'
                      AND jsonb_typeof(aq.answer_key) = 'array'
                      AND jsonb_array_length(aq.answer_key) > 0
                      THEN jsonb_build_object('correctOptionId', aq.answer_key->0)
                    WHEN aq.type::text = 'MULTIPLE_SELECT'
                      AND jsonb_typeof(aq.answer_key) = 'array'
                      THEN jsonb_build_object('correctOptionIds', aq.answer_key)
                    ELSE '{}'::jsonb
                  END
                )
                ORDER BY aq.position
              )
              FROM attempt_questions aq
              WHERE aq.attempt_id = ea.id
            )
          ),
          ea.created_at
        FROM examination_attempts ea
        JOIN examinations e ON e.id = ea.examination_id
        WHERE NOT EXISTS (
          SELECT 1 FROM attempts a WHERE a.id = ea.id
        )
      $sql$;

      IF to_regclass('public.examination_attempt_answers') IS NOT NULL THEN
        EXECUTE $sql$
          INSERT INTO attempt_answers (
            attempt_id,
            snapshot_question_id,
            answer,
            marked_for_review,
            revision,
            updated_at
          )
          SELECT
            aq.attempt_id,
            aq.id,
            CASE
              WHEN eaa.id IS NULL THEN NULL
              WHEN aq.type::text = 'SINGLE_CHOICE' THEN
                CASE
                  WHEN jsonb_array_length(eaa.response->'optionIds') = 1
                    THEN jsonb_build_object('kind', 'single', 'optionId', eaa.response->'optionIds'->>0)
                  ELSE NULL
                END
              WHEN aq.type::text = 'MULTIPLE_SELECT' THEN
                jsonb_build_object('kind', 'multiple', 'optionIds', eaa.response->'optionIds')
              ELSE
                jsonb_build_object('kind', 'written', 'text', eaa.response->>'text')
            END,
            COALESCE(eaa.marked_for_review, false),
            CASE WHEN eaa.id IS NOT NULL THEN 1 ELSE 0 END,
            COALESCE(eaa.updated_at, ea.created_at)
          FROM attempt_questions aq
          JOIN examination_attempts ea ON ea.id = aq.attempt_id
          LEFT JOIN examination_attempt_answers eaa
            ON eaa.attempt_id = aq.attempt_id
           AND eaa.question_id = aq.id
          ON CONFLICT (attempt_id, snapshot_question_id) DO NOTHING
        $sql$;
      ELSE
        EXECUTE $sql$
          INSERT INTO attempt_answers (
            attempt_id,
            snapshot_question_id,
            answer,
            marked_for_review,
            revision,
            updated_at
          )
          SELECT
            aq.attempt_id,
            aq.id,
            NULL,
            false,
            0,
            ea.created_at
          FROM attempt_questions aq
          JOIN examination_attempts ea ON ea.id = aq.attempt_id
          ON CONFLICT (attempt_id, snapshot_question_id) DO NOTHING
        $sql$;
      END IF;
    END IF;

    EXECUTE $sql$
      SELECT count(*)
      FROM examination_attempts ea
      WHERE NOT EXISTS (
        SELECT 1
        FROM attempts a
        WHERE a.id = ea.id
          AND a.examination_id = ea.examination_id
          AND a.candidate_id = ea.candidate_id
      )
    $sql$ INTO unmigrated_attempts;

    IF unmigrated_attempts > 0 THEN
      RAISE EXCEPTION
        'Migration verification failed: % examination_attempts row(s) were not preserved in attempts.',
        unmigrated_attempts;
    END IF;

    IF to_regclass('public.examination_attempt_answers') IS NOT NULL THEN
      EXECUTE $sql$
        SELECT count(*)
        FROM examination_attempt_answers eaa
        WHERE NOT EXISTS (
          SELECT 1
          FROM attempt_answers aa
          WHERE aa.attempt_id = eaa.attempt_id
            AND aa.snapshot_question_id = eaa.question_id
        )
      $sql$ INTO unmigrated_answers;

      IF unmigrated_answers > 0 THEN
        RAISE EXCEPTION
          'Migration verification failed: % examination_attempt_answers row(s) were not preserved in attempt_answers.',
          unmigrated_answers;
      END IF;
    END IF;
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

-- Stop if any monitoring_events row lacks a canonical attempt counterpart rather than deleting data.
DO $$
DECLARE
  orphaned_events integer;
BEGIN
  SELECT count(*)
  INTO orphaned_events
  FROM monitoring_events me
  WHERE NOT EXISTS (
    SELECT 1
    FROM attempts a
    WHERE a.id = me.attempt_id
      AND a.examination_id = me.examination_id
      AND a.candidate_id = me.candidate_id
  );

  IF orphaned_events > 0 THEN
    RAISE EXCEPTION
      'Cannot repoint monitoring_events foreign keys: % monitoring_events row(s) lack a matching canonical attempt in attempts.',
      orphaned_events;
  END IF;
END
$$;

-- Add foreign keys as NOT VALID so new writes are checked immediately without
-- scanning existing rows during cutover; validation runs in migration 0011.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'monitoring_events_attempt_id_fkey'
      AND conrelid = 'public.monitoring_events'::regclass
      AND confrelid = 'public.attempts'::regclass
  ) THEN
    ALTER TABLE monitoring_events
      DROP CONSTRAINT IF EXISTS monitoring_events_attempt_id_fkey;
    ALTER TABLE monitoring_events
      ADD CONSTRAINT monitoring_events_attempt_id_fkey
        FOREIGN KEY (attempt_id)
        REFERENCES attempts(id)
        ON DELETE CASCADE
        NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'monitoring_events_attempt_relationship_fk'
      AND conrelid = 'public.monitoring_events'::regclass
      AND confrelid = 'public.attempts'::regclass
  ) THEN
    ALTER TABLE monitoring_events
      DROP CONSTRAINT IF EXISTS monitoring_events_attempt_relationship_fk;
    ALTER TABLE monitoring_events
      ADD CONSTRAINT monitoring_events_attempt_relationship_fk
        FOREIGN KEY (attempt_id, examination_id, candidate_id)
        REFERENCES attempts(id, examination_id, candidate_id)
        ON DELETE CASCADE
        NOT VALID;
  END IF;
END
$$;

DROP TABLE IF EXISTS examination_attempt_answers;
DROP TABLE IF EXISTS attempt_questions;
DROP TABLE IF EXISTS examination_attempts;
DROP TABLE IF EXISTS enrollments;
DROP TYPE IF EXISTS enrollment_status;
