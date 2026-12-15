import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import type {
  AttemptAnswerValue,
  AttemptSnapshot,
  MarkingRules,
} from "@/lib/attempts/types";
import type {
  IssuedReportSnapshot,
  PerformanceReportSnapshot,
} from "@/lib/reports/validation";
import type { BulkImportJobSummary } from "@/lib/imports/types";
import type { SandboxAnswersMap } from "@/lib/sandbox/types";

export const userRole = pgEnum("user_role", [
  "ADMIN",
  "EXAMINER",
  "CANDIDATE",
]);

export const examinationStatus = pgEnum("examination_status", [
  "DRAFT",
  "PUBLISHED",
  "COMPLETED",
]);

export const questionType = pgEnum("question_type", [
  "SINGLE_CHOICE",
  "MULTIPLE_SELECT",
  "WRITTEN_RESPONSE",
  "WRITTEN",
]);

export const questionDifficulty = pgEnum("question_difficulty", [
  "EASY",
  "MEDIUM",
  "HARD",
]);

export const attemptStatus = pgEnum("attempt_status", [
  "IN_PROGRESS",
  "SUBMITTED",
  "EXPIRED",
]);

export const evaluationStatus = pgEnum("evaluation_status", [
  "AUTO_GRADED",
  "AWAITING_MANUAL",
  "PARTIALLY_EVALUATED",
  "COMPLETED",
  "FINALIZED",
]);

export const evaluationMarkSource = pgEnum("evaluation_mark_source", [
  "AUTO",
  "MANUAL",
]);

export const evaluationHistoryAction = pgEnum("evaluation_history_action", [
  "EVALUATION_CREATED",
  "MARKS_UPDATED",
  "FINALIZED",
]);

export const issuedReportStatus = pgEnum("issued_report_status", [
  "VALID",
  "REVOKED",
]);

export const monitoringEventType = pgEnum("monitoring_event_type", [
  "CONNECTION_INTERRUPTION",
  "CONNECTION_RESTORED",
  "SAVE_FAILURE",
  "BROWSER_HIDDEN",
]);

export const bulkImportType = pgEnum("bulk_import_type", [
  "QUESTIONS",
  "CANDIDATES",
]);

export const bulkImportFormat = pgEnum("bulk_import_format", [
  "CSV",
  "JSON",
]);

export const bulkImportOutcome = pgEnum("bulk_import_outcome", [
  "COMPLETED",
  "COMPLETED_WITH_SKIPS",
  "REJECTED",
  "FAILED",
]);

export const bulkImportDuplicatePolicy = pgEnum(
  "bulk_import_duplicate_policy",
  ["REJECT", "SKIP_EXISTING"],
);

export type UserRole = (typeof userRole.enumValues)[number];
export type QuestionType = (typeof questionType.enumValues)[number];
export type QuestionDifficulty = (typeof questionDifficulty.enumValues)[number];
export type AttemptStatus = (typeof attemptStatus.enumValues)[number];
export type EvaluationStatus = (typeof evaluationStatus.enumValues)[number];
export type MonitoringEventType =
  (typeof monitoringEventType.enumValues)[number];

export type QuestionOption = {
  id: string;
  text: string;
};

export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  email: varchar("email", { length: 320 }).notNull().unique(),
  passwordHash: varchar("password_hash", { length: 100 }).notNull(),
  role: userRole("role").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const sessions = pgTable("sessions", {
  tokenHash: varchar("token_hash", { length: 64 }).primaryKey(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const examinations = pgTable(
  "examinations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    examinerId: uuid("examiner_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    title: varchar("title", { length: 240 }).notNull(),
    instructions: text("instructions").notNull().default(""),
    status: examinationStatus("status").notNull().default("DRAFT"),
    totalMarks: integer("total_marks").notNull().default(0),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    opensAt: timestamp("opens_at", { withTimezone: true }).notNull(),
    closesAt: timestamp("closes_at", { withTimezone: true }).notNull(),
    durationMinutes: integer("duration_minutes").notNull(),
    randomizeQuestions: boolean("randomize_questions").notNull().default(false),
    randomizeOptions: boolean("randomize_options").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("examinations_examiner_id_idx").on(table.examinerId),
    check(
      "examinations_duration_positive",
      sql`${table.durationMinutes} > 0`,
    ),
    check("examinations_window_valid", sql`${table.closesAt} > ${table.opensAt}`),
  ],
);

export const questions = pgTable(
  "questions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    examinerId: uuid("examiner_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    type: questionType("type").notNull(),
    prompt: text("prompt").notNull(),
    category: varchar("category", { length: 120 }).notNull().default(""),
    difficulty: questionDifficulty("difficulty").notNull().default("MEDIUM"),
    options: jsonb("options").$type<QuestionOption[]>().notNull().default([]),
    marks: integer("marks").notNull(),
    markingRules: jsonb("marking_rules")
      .$type<MarkingRules>()
      .notNull()
      .default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("questions_examiner_id_idx").on(table.examinerId),
    check("questions_marks_positive", sql`${table.marks} > 0`),
    check(
      "questions_options_array",
      sql`jsonb_typeof(${table.options}) = 'array'`,
    ),
    check(
      "questions_marking_rules_object",
      sql`jsonb_typeof(${table.markingRules}) = 'object'`,
    ),
  ],
);

export const examinationQuestions = pgTable(
  "examination_questions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    examinationId: uuid("examination_id")
      .notNull()
      .references(() => examinations.id, { onDelete: "cascade" }),
    questionId: uuid("question_id").references(() => questions.id, {
      onDelete: "set null",
    }),
    position: integer("position").notNull(),
    marks: integer("marks").notNull(),
  },
  (table) => [
    unique("examination_questions_position_unique").on(
      table.examinationId,
      table.position,
    ),
    unique("examination_questions_question_unique").on(
      table.examinationId,
      table.questionId,
    ),
    check(
      "examination_questions_position_nonnegative",
      sql`${table.position} >= 0`,
    ),
    check("examination_questions_marks_positive", sql`${table.marks} > 0`),
  ],
);

export const examinationEnrollments = pgTable(
  "examination_enrollments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    examinationId: uuid("examination_id")
      .notNull()
      .references(() => examinations.id, { onDelete: "cascade" }),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    enrolledAt: timestamp("enrolled_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique("examination_enrollments_candidate_unique").on(
      table.examinationId,
      table.candidateId,
    ),
    index("examination_enrollments_candidate_idx").on(table.candidateId),
  ],
);

export const attempts = pgTable(
  "attempts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    examinationId: uuid("examination_id")
      .notNull()
      .references(() => examinations.id, { onDelete: "restrict" }),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    status: attemptStatus("status").notNull().default("IN_PROGRESS"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    snapshot: jsonb("snapshot").$type<AttemptSnapshot>().notNull(),
    finalizedAt: timestamp("finalized_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique("attempts_examination_candidate_unique").on(
      table.examinationId,
      table.candidateId,
    ),
    unique("attempts_identity_unique").on(
      table.id,
      table.examinationId,
      table.candidateId,
    ),
    index("attempts_candidate_id_idx").on(table.candidateId),
    index("attempts_examination_id_idx").on(table.examinationId),
    index("attempts_status_expires_at_idx").on(
      table.status,
      table.expiresAt,
    ),
    check("attempts_deadline_valid", sql`${table.expiresAt} > ${table.startedAt}`),
    check(
      "attempts_snapshot_object",
      sql`jsonb_typeof(${table.snapshot}) = 'object'`,
    ),
    check(
      "attempts_finalization_consistent",
      sql`(
        (${table.status} = 'IN_PROGRESS' and ${table.finalizedAt} is null) or
        (${table.status} in ('SUBMITTED', 'EXPIRED') and ${table.finalizedAt} is not null)
      )`,
    ),
  ],
);

export const attemptAnswers = pgTable(
  "attempt_answers",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    attemptId: uuid("attempt_id")
      .notNull()
      .references(() => attempts.id, { onDelete: "cascade" }),
    snapshotQuestionId: uuid("snapshot_question_id").notNull(),
    answer: jsonb("answer").$type<AttemptAnswerValue | null>(),
    markedForReview: boolean("marked_for_review").notNull().default(false),
    revision: integer("revision").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique("attempt_answers_attempt_question_unique").on(
      table.attemptId,
      table.snapshotQuestionId,
    ),
    index("attempt_answers_attempt_id_idx").on(table.attemptId),
    check(
      "attempt_answers_revision_nonnegative",
      sql`${table.revision} >= 0`,
    ),
    check(
      "attempt_answers_shape_valid",
      sql`${table.answer} is null or (
        jsonb_typeof(${table.answer}) = 'object' and (
          (
            ${table.answer}->>'kind' = 'single'
            and (${table.answer} - 'kind' - 'optionId') = '{}'::jsonb
            and jsonb_typeof(${table.answer}->'optionId') = 'string'
            and (${table.answer}->>'optionId') <> ''
          ) or (
            ${table.answer}->>'kind' = 'multiple'
            and (${table.answer} - 'kind' - 'optionIds') = '{}'::jsonb
            and jsonb_typeof(${table.answer}->'optionIds') = 'array'
            and not jsonb_path_exists(
              ${table.answer},
              '$.optionIds[*] ? (@.type() != "string")'
            )
          ) or (
            ${table.answer}->>'kind' = 'written'
            and (${table.answer} - 'kind' - 'text') = '{}'::jsonb
            and jsonb_typeof(${table.answer}->'text') = 'string'
          )
        )
      )`,
    ),
  ],
);

export const evaluations = pgTable(
  "evaluations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    attemptId: uuid("attempt_id")
      .notNull()
      .references(() => attempts.id, { onDelete: "restrict" })
      .unique(),
    examinerId: uuid("examiner_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    status: evaluationStatus("status").notNull(),
    totalMarks: integer("total_marks").notNull().default(0),
    autoMarks: integer("auto_marks").notNull().default(0),
    manualMarks: integer("manual_marks").notNull().default(0),
    revision: integer("revision").notNull().default(0),
    finalizedBy: uuid("finalized_by").references(() => users.id, {
      onDelete: "restrict",
    }),
    finalizedAt: timestamp("finalized_at", { withTimezone: true }),
    publishedBy: uuid("published_by").references(() => users.id, {
      onDelete: "restrict",
    }),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique("evaluations_id_attempt_unique").on(table.id, table.attemptId),
    index("evaluations_examiner_status_idx").on(table.examinerId, table.status),
    check(
      "evaluations_marks_nonnegative",
      sql`${table.totalMarks} >= 0 and ${table.autoMarks} >= 0 and ${table.manualMarks} >= 0`,
    ),
    check(
      "evaluations_marks_sum",
      sql`${table.totalMarks} = ${table.autoMarks} + ${table.manualMarks}`,
    ),
    check(
      "evaluations_revision_nonnegative",
      sql`${table.revision} >= 0`,
    ),
    check(
      "evaluations_finalization_consistent",
      sql`(${table.status} = 'FINALIZED' and ${table.finalizedBy} is not null and ${table.finalizedAt} is not null) or (${table.status} <> 'FINALIZED' and ${table.finalizedBy} is null and ${table.finalizedAt} is null)`,
    ),
    check(
      "evaluations_publication_consistent",
      sql`(${table.publishedBy} is null and ${table.publishedAt} is null) or (${table.status} = 'FINALIZED' and ${table.publishedBy} is not null and ${table.publishedAt} is not null)`,
    ),
  ],
);

export const evaluationQuestionMarks = pgTable(
  "evaluation_question_marks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    evaluationId: uuid("evaluation_id").notNull(),
    attemptId: uuid("attempt_id").notNull(),
    questionId: uuid("question_id").notNull(),
    source: evaluationMarkSource("source").notNull(),
    awardedMarks: integer("awarded_marks"),
    feedback: text("feedback").notNull().default(""),
    gradedBy: uuid("graded_by").references(() => users.id, {
      onDelete: "restrict",
    }),
    gradedAt: timestamp("graded_at", { withTimezone: true }),
    revision: integer("revision").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique("evaluation_question_marks_unique").on(
      table.evaluationId,
      table.questionId,
    ),
    index("evaluation_question_marks_attempt_idx").on(table.attemptId),
    foreignKey({
      name: "evaluation_question_marks_evaluation_attempt_fk",
      columns: [table.evaluationId, table.attemptId],
      foreignColumns: [evaluations.id, evaluations.attemptId],
    }).onDelete("cascade"),
    foreignKey({
      name: "evaluation_question_marks_attempt_question_fk",
      columns: [table.attemptId, table.questionId],
      foreignColumns: [attemptAnswers.attemptId, attemptAnswers.snapshotQuestionId],
    }).onDelete("restrict"),
    check(
      "evaluation_question_marks_awarded_nonnegative",
      sql`${table.awardedMarks} is null or ${table.awardedMarks} >= 0`,
    ),
    check(
      "evaluation_question_marks_revision_nonnegative",
      sql`${table.revision} >= 0`,
    ),
    check(
      "evaluation_question_marks_source_valid",
      sql`(${table.source} = 'AUTO' and ${table.awardedMarks} is not null and ${table.gradedBy} is null and ${table.gradedAt} is not null) or (${table.source} = 'MANUAL' and ((${table.awardedMarks} is null and ${table.gradedBy} is null and ${table.gradedAt} is null) or (${table.awardedMarks} is not null and ${table.gradedBy} is not null and ${table.gradedAt} is not null)))`,
    ),
  ],
);

export const evaluationHistory = pgTable(
  "evaluation_history",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    evaluationId: uuid("evaluation_id").notNull(),
    attemptId: uuid("attempt_id").notNull(),
    actorId: uuid("actor_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    questionId: uuid("question_id"),
    action: evaluationHistoryAction("action").notNull(),
    revision: integer("revision").notNull(),
    beforeState: jsonb("before_state").$type<Record<string, unknown> | null>(),
    afterState: jsonb("after_state")
      .$type<Record<string, unknown>>()
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique("evaluation_history_revision_unique").on(
      table.evaluationId,
      table.revision,
    ),
    foreignKey({
      name: "evaluation_history_evaluation_attempt_fk",
      columns: [table.evaluationId, table.attemptId],
      foreignColumns: [evaluations.id, evaluations.attemptId],
    }).onDelete("cascade"),
  ],
);

export const issuedReports = pgTable(
  "issued_reports",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    examinationId: uuid("examination_id")
      .notNull()
      .references(() => examinations.id, { onDelete: "restrict" }),
    attemptId: uuid("attempt_id")
      .notNull()
      .references(() => attempts.id, { onDelete: "restrict" }),
    evaluationId: uuid("evaluation_id")
      .notNull()
      .unique()
      .references(() => evaluations.id, { onDelete: "restrict" }),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    verificationToken: varchar("verification_token", { length: 64 })
      .notNull()
      .unique(),
    reportSnapshot: jsonb("report_snapshot")
      .$type<IssuedReportSnapshot>()
      .notNull(),
    status: issuedReportStatus("status").notNull().default("VALID"),
    issuedBy: uuid("issued_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    issuedAt: timestamp("issued_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    revokedBy: uuid("revoked_by").references(() => users.id, {
      onDelete: "restrict",
    }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [
    index("issued_reports_candidate_issued_idx").on(
      table.candidateId,
      table.issuedAt,
    ),
    index("issued_reports_examination_issued_idx").on(
      table.examinationId,
      table.issuedAt,
    ),
    foreignKey({
      name: "issued_reports_evaluation_attempt_fk",
      columns: [table.evaluationId, table.attemptId],
      foreignColumns: [evaluations.id, evaluations.attemptId],
    }).onDelete("restrict"),
    foreignKey({
      name: "issued_reports_attempt_identity_fk",
      columns: [table.examinationId, table.candidateId],
      foreignColumns: [attempts.examinationId, attempts.candidateId],
    }).onDelete("restrict"),
    check(
      "issued_reports_token_format",
      sql`${table.verificationToken} ~ '^[a-f0-9]{64}$'`,
    ),
    check(
      "issued_reports_snapshot_object",
      sql`jsonb_typeof(${table.reportSnapshot}) = 'object'`,
    ),
    check(
      "issued_reports_revocation_consistent",
      sql`(${table.status} = 'VALID' and ${table.revokedBy} is null and ${table.revokedAt} is null) or (${table.status} = 'REVOKED' and ${table.revokedBy} is not null and ${table.revokedAt} is not null)`,
    ),
  ],
);

export const examinationReports = pgTable(
  "examination_reports",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    examinationId: uuid("examination_id")
      .notNull()
      .references(() => examinations.id, { onDelete: "restrict" }),
    generatedBy: uuid("generated_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    verificationToken: varchar("verification_token", { length: 64 })
      .notNull()
      .unique(),
    reportSnapshot: jsonb("report_snapshot")
      .$type<PerformanceReportSnapshot>()
      .notNull(),
    generatedAt: timestamp("generated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("examination_reports_examination_generated_idx").on(
      table.examinationId,
      table.generatedAt,
    ),
    check(
      "examination_reports_token_format",
      sql`${table.verificationToken} ~ '^[a-f0-9]{64}$'`,
    ),
    check(
      "examination_reports_snapshot_object",
      sql`jsonb_typeof(${table.reportSnapshot}) = 'object'`,
    ),
  ],
);

export const monitoringEvents = pgTable(
  "monitoring_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    examinationId: uuid("examination_id")
      .notNull()
      .references(() => examinations.id, { onDelete: "cascade" }),
    attemptId: uuid("attempt_id")
      .notNull()
      .references(() => attempts.id, { onDelete: "cascade" }),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    type: monitoringEventType("type").notNull(),
    context: varchar("context", { length: 500 }).notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("monitoring_events_examination_recorded_idx").on(
      table.examinationId,
      table.recordedAt,
    ),
    index("monitoring_events_candidate_recorded_idx").on(
      table.candidateId,
      table.recordedAt,
    ),
    foreignKey({
      name: "monitoring_events_attempt_relationship_fk",
      columns: [table.attemptId, table.examinationId, table.candidateId],
      foreignColumns: [
        attempts.id,
        attempts.examinationId,
        attempts.candidateId,
      ],
    }).onDelete("cascade"),
  ],
);

export const examinationAnnouncements = pgTable(
  "examination_announcements",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    examinationId: uuid("examination_id")
      .notNull()
      .references(() => examinations.id, { onDelete: "cascade" }),
    senderId: uuid("sender_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    body: varchar("body", { length: 2000 }).notNull(),
    publishedAt: timestamp("published_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("examination_announcements_history_idx").on(
      table.examinationId,
      table.publishedAt,
    ),
  ],
);

export const announcementReads = pgTable(
  "announcement_reads",
  {
    announcementId: uuid("announcement_id")
      .notNull()
      .references(() => examinationAnnouncements.id, { onDelete: "cascade" }),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    viewedAt: timestamp("viewed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("announcement_reads_candidate_unique").on(
      table.announcementId,
      table.candidateId,
    ),
  ],
);

export const bulkImportJobs = pgTable(
  "bulk_import_jobs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    examinerId: uuid("examiner_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    examinationId: uuid("examination_id").references(() => examinations.id, {
      onDelete: "restrict",
    }),
    importType: bulkImportType("import_type").notNull(),
    format: bulkImportFormat("format").notNull(),
    duplicatePolicy: bulkImportDuplicatePolicy("duplicate_policy")
      .notNull()
      .default("REJECT"),
    originalFilename: varchar("original_filename", { length: 255 }).notNull(),
    idempotencyKey: varchar("idempotency_key", { length: 128 }).notNull(),
    payloadHash: varchar("payload_hash", { length: 64 }).notNull(),
    totalRecords: integer("total_records").notNull().default(0),
    successfulRecords: integer("successful_records").notNull().default(0),
    invalidRecords: integer("invalid_records").notNull().default(0),
    duplicateRecords: integer("duplicate_records").notNull().default(0),
    outcome: bulkImportOutcome("outcome").notNull(),
    summary: jsonb("summary")
      .$type<BulkImportJobSummary>()
      .notNull()
      .default({
        assignedToExamination: false,
        skippedExistingCount: 0,
        withinFileDuplicateCount: 0,
        errorSample: [],
        message: "",
      }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique("bulk_import_jobs_examiner_idempotency_unique").on(
      table.examinerId,
      table.idempotencyKey,
    ),
    index("bulk_import_jobs_examiner_created_idx").on(
      table.examinerId,
      table.createdAt,
    ),
    index("bulk_import_jobs_examination_created_idx").on(
      table.examinationId,
      table.createdAt,
    ),
    check(
      "bulk_import_jobs_counts_nonnegative",
      sql`${table.totalRecords} >= 0 and ${table.successfulRecords} >= 0 and ${table.invalidRecords} >= 0 and ${table.duplicateRecords} >= 0`,
    ),
    check(
      "bulk_import_jobs_counts_bounded",
      sql`${table.successfulRecords} <= ${table.totalRecords} and ${table.invalidRecords} <= ${table.totalRecords} and ${table.duplicateRecords} <= ${table.totalRecords}`,
    ),
    check(
      "bulk_import_jobs_payload_hash_format",
      sql`${table.payloadHash} ~ '^[a-f0-9]{64}$'`,
    ),
    check(
      "bulk_import_jobs_candidate_requires_exam",
      sql`${table.importType} <> 'CANDIDATES' or ${table.examinationId} is not null`,
    ),
    check(
      "bulk_import_jobs_summary_object",
      sql`jsonb_typeof(${table.summary}) = 'object'`,
    ),
  ],
);

export const sandboxAttempts = pgTable(
  "sandbox_attempts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    examinationId: uuid("examination_id")
      .notNull()
      .references(() => examinations.id, { onDelete: "cascade" }),
    examinerId: uuid("examiner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    status: attemptStatus("status").notNull().default("IN_PROGRESS"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    snapshot: jsonb("snapshot").$type<AttemptSnapshot>().notNull(),
    answers: jsonb("answers")
      .$type<SandboxAnswersMap>()
      .notNull()
      .default({}),
    finalizedAt: timestamp("finalized_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique("sandbox_attempts_examination_examiner_unique").on(
      table.examinationId,
      table.examinerId,
    ),
    index("sandbox_attempts_examiner_idx").on(table.examinerId, table.updatedAt),
    check(
      "sandbox_attempts_deadline_valid",
      sql`${table.expiresAt} > ${table.startedAt}`,
    ),
    check(
      "sandbox_attempts_snapshot_object",
      sql`jsonb_typeof(${table.snapshot}) = 'object'`,
    ),
    check(
      "sandbox_attempts_answers_object",
      sql`jsonb_typeof(${table.answers}) = 'object'`,
    ),
    check(
      "sandbox_attempts_finalization_consistent",
      sql`(
        (${table.status} = 'IN_PROGRESS' and ${table.finalizedAt} is null) or
        (${table.status} in ('SUBMITTED', 'EXPIRED') and ${table.finalizedAt} is not null)
      )`,
    ),
  ],
);

export type DbQuestionType = QuestionType;
