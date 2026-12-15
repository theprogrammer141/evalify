-- Phase 11: Isolated examination sandbox attempts.
-- Stored in a dedicated table so sandbox previews can never enter official
-- attempts, monitoring dashboards, evaluations, reports, or question analytics.

CREATE TABLE IF NOT EXISTS "sandbox_attempts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "examination_id" uuid NOT NULL REFERENCES "examinations"("id") ON DELETE CASCADE,
  "examiner_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "status" "attempt_status" NOT NULL DEFAULT 'IN_PROGRESS',
  "started_at" timestamp with time zone NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "snapshot" jsonb NOT NULL,
  "answers" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "finalized_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "sandbox_attempts_examination_examiner_unique" UNIQUE ("examination_id", "examiner_id"),
  CONSTRAINT "sandbox_attempts_deadline_valid" CHECK ("expires_at" > "started_at"),
  CONSTRAINT "sandbox_attempts_snapshot_object" CHECK (jsonb_typeof("snapshot") = 'object'),
  CONSTRAINT "sandbox_attempts_answers_object" CHECK (jsonb_typeof("answers") = 'object'),
  CONSTRAINT "sandbox_attempts_finalization_consistent" CHECK (
    ("status" = 'IN_PROGRESS' AND "finalized_at" IS NULL) OR
    ("status" IN ('SUBMITTED', 'EXPIRED') AND "finalized_at" IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS "sandbox_attempts_examiner_idx"
  ON "sandbox_attempts" ("examiner_id", "updated_at");
