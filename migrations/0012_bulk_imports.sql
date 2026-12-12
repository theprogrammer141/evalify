DO $$
BEGIN
  CREATE TYPE bulk_import_type AS ENUM ('QUESTIONS', 'CANDIDATES');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  CREATE TYPE bulk_import_format AS ENUM ('CSV', 'JSON');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  CREATE TYPE bulk_import_outcome AS ENUM (
    'COMPLETED',
    'COMPLETED_WITH_SKIPS',
    'REJECTED',
    'FAILED'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  CREATE TYPE bulk_import_duplicate_policy AS ENUM ('REJECT', 'SKIP_EXISTING');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

CREATE TABLE IF NOT EXISTS bulk_import_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  examiner_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  examination_id uuid REFERENCES examinations(id) ON DELETE RESTRICT,
  import_type bulk_import_type NOT NULL,
  format bulk_import_format NOT NULL,
  duplicate_policy bulk_import_duplicate_policy NOT NULL DEFAULT 'REJECT',
  original_filename varchar(255) NOT NULL,
  idempotency_key varchar(128) NOT NULL,
  payload_hash varchar(64) NOT NULL,
  total_records integer NOT NULL DEFAULT 0,
  successful_records integer NOT NULL DEFAULT 0,
  invalid_records integer NOT NULL DEFAULT 0,
  duplicate_records integer NOT NULL DEFAULT 0,
  outcome bulk_import_outcome NOT NULL,
  summary jsonb NOT NULL DEFAULT '{"assignedToExamination":false,"skippedExistingCount":0,"withinFileDuplicateCount":0,"errorSample":[],"message":""}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT bulk_import_jobs_examiner_idempotency_unique
    UNIQUE (examiner_id, idempotency_key),
  CONSTRAINT bulk_import_jobs_counts_nonnegative CHECK (
    total_records >= 0
    AND successful_records >= 0
    AND invalid_records >= 0
    AND duplicate_records >= 0
  ),
  CONSTRAINT bulk_import_jobs_counts_bounded CHECK (
    successful_records <= total_records
    AND invalid_records <= total_records
    AND duplicate_records <= total_records
  ),
  CONSTRAINT bulk_import_jobs_payload_hash_format CHECK (
    payload_hash ~ '^[a-f0-9]{64}$'
  ),
  CONSTRAINT bulk_import_jobs_candidate_requires_exam CHECK (
    import_type <> 'CANDIDATES' OR examination_id IS NOT NULL
  ),
  CONSTRAINT bulk_import_jobs_summary_object CHECK (
    jsonb_typeof(summary) = 'object'
  )
);

CREATE INDEX IF NOT EXISTS bulk_import_jobs_examiner_created_idx
  ON bulk_import_jobs (examiner_id, created_at DESC);

CREATE INDEX IF NOT EXISTS bulk_import_jobs_examination_created_idx
  ON bulk_import_jobs (examination_id, created_at DESC);

ALTER TABLE bulk_import_jobs
  ALTER COLUMN summary SET DEFAULT '{"assignedToExamination":false,"skippedExistingCount":0,"withinFileDuplicateCount":0,"errorSample":[],"message":""}'::jsonb;
