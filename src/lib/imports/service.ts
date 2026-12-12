import { createHash } from "node:crypto";
import { and, desc, eq, inArray, sql as drizzleSql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  bulkImportJobs,
  examinationEnrollments,
  examinationQuestions,
  examinations,
  questions,
  users,
} from "@/lib/db/schema";
import { questionInputValues } from "@/lib/examinations/service";
import {
  computeImportPayloadHash,
  parseImportFile,
  type ParsedSourceRecord,
} from "@/lib/imports/parser";
import type {
  BulkImportCommitResult,
  BulkImportDuplicatePolicy,
  BulkImportHistoryItem,
  BulkImportJobSummary,
  BulkImportOutcome,
  BulkImportPreview,
  BulkImportType,
} from "@/lib/imports/types";
import {
  duplicatePolicySchema,
  evaluateCommitEligibility,
  idempotencyKeySchema,
  importTypeSchema,
  payloadHashSchema,
  questionFingerprintFromDbRow,
  uuidSchema,
  validateCandidateImportRecords,
  validateQuestionImportRecords,
  type ExistingCandidateAccount,
  type ValidatedCandidateRow,
  type ValidatedQuestionRow,
} from "@/lib/imports/validation";

export class ImportServiceError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "ImportServiceError";
  }
}

type DbExecutor = Pick<typeof db, "select" | "insert" | "update">;

const IDEMPOTENCY_CONSTRAINT_NAME =
  "bulk_import_jobs_examiner_idempotency_unique";

const EMAIL_HINT_KEYS = new Set(["email", "candidateemail", "emailaddress"]);
const ID_HINT_KEYS = new Set(["candidateid", "accountid", "userid"]);

const SAFE_PERSISTED_ERROR_MESSAGES: Record<string, string> = {
  invalid_record: "Record must be a valid object.",
  forbidden_credential_field:
    "Credential fields are not permitted in import files.",
  conflicting_field_aliases:
    "Conflicting values were supplied across alias fields.",
  required: "Required field is missing.",
  invalid_type: "Field value has an unsupported type.",
  unsupported_question_type: "Question type is not supported.",
  invalid_null_character: "Field contains a prohibited NUL character.",
  too_long: "Field exceeds the maximum allowed length.",
  invalid_difficulty: "Difficulty must be EASY, MEDIUM, or HARD.",
  invalid_marks: "Marks must be a positive integer within the allowed range.",
  conflicting_options_format:
    "Options were supplied in multiple conflicting formats.",
  empty_option_gap:
    "An option column is empty before a populated option column.",
  invalid_option_value: "Option value must be text.",
  empty_option: "Answer option cannot be blank.",
  option_too_long: "Answer option exceeds the maximum length.",
  malformed_options_json: "Options JSON array could not be parsed.",
  invalid_options_type: "Options format is invalid.",
  too_many_options: "Question exceeds the maximum number of options.",
  duplicate_option_id: "Duplicate option identifier within the question.",
  invalid_option_entry: "Option entry has an invalid format.",
  unexpected_options: "Written response questions cannot include options.",
  unexpected_correct_options:
    "Written response questions cannot include objective correct keys.",
  insufficient_options: "Choice questions require at least 2 options.",
  duplicate_option_text: "Duplicate option text within the question.",
  invalid_correct_option_type: "Correct option reference has an invalid type.",
  ambiguous_correct_option:
    "Correct option reference ambiguously matches multiple options.",
  unknown_correct_option:
    "Correct option reference does not match any option in the question.",
  duplicate_correct_option: "Correct option is referenced more than once.",
  missing_correct_option: "Correct option selection is missing.",
  multiple_correct_for_single_choice:
    "Single-answer MCQ cannot specify multiple correct options.",
  question_schema_violation: "Question violates question-bank validation rules.",
  duplicate_in_file: "Duplicate record detected within the uploaded file.",
  already_in_question_bank:
    "Equivalent question already exists in the question bank.",
  invalid_name: "Candidate name must be plain text.",
  name_too_long: "Candidate name exceeds the maximum length.",
  invalid_email: "Candidate email address is invalid.",
  invalid_candidate_id: "Candidate account identifier is not a valid UUID.",
  invalid_examination_id: "Examination identifier is not a valid UUID.",
  examination_mismatch:
    "Row examination identifier does not match the target examination.",
  candidate_account_not_found:
    "No eligible candidate account matches this record.",
  candidate_identity_mismatch:
    "Candidate account identifier does not match the email.",
  already_enrolled: "Candidate is already enrolled in the target examination.",
};

function isOutcomeCommitted(outcome: BulkImportOutcome): boolean {
  return outcome === "COMPLETED" || outcome === "COMPLETED_WITH_SKIPS";
}

function extractPgConstraintName(candidate: {
  constraint?: unknown;
  constraint_name?: unknown;
}): string | null {
  if (typeof candidate.constraint_name === "string") {
    return candidate.constraint_name;
  }
  if (typeof candidate.constraint === "string") {
    return candidate.constraint;
  }
  return null;
}

function isIdempotencyUniqueViolation(error: unknown): boolean {
  let current: unknown = error;
  for (
    let depth = 0;
    depth < 5 && current !== null && typeof current === "object";
    depth += 1
  ) {
    const candidate = current as {
      code?: unknown;
      constraint?: unknown;
      constraint_name?: unknown;
      cause?: unknown;
    };
    if (candidate.code === "23505") {
      const constraintName = extractPgConstraintName(candidate);
      return !constraintName || constraintName === IDEMPOTENCY_CONSTRAINT_NAME;
    }
    current = candidate.cause;
  }
  return false;
}

function computePreviewStateHash(input: {
  importType: BulkImportType;
  examinationId: string | null;
  assignToExamination: boolean;
  duplicatePolicy: BulkImportDuplicatePolicy;
  totalRecords: number;
  validRecords: number;
  invalidRecords: number;
  duplicateRecords: number;
  validTargetKeys: string[];
}): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        importType: input.importType,
        examinationId: input.examinationId,
        assignToExamination: input.assignToExamination,
        duplicatePolicy: input.duplicatePolicy,
        totalRecords: input.totalRecords,
        validRecords: input.validRecords,
        invalidRecords: input.invalidRecords,
        duplicateRecords: input.duplicateRecords,
        validTargetKeys: [...input.validTargetKeys].sort((a, b) =>
          a.localeCompare(b),
        ),
      }),
    )
    .digest("hex");
}

function collectRecordCandidateHints(
  raw: Record<string, unknown>,
  emails: Set<string>,
  ids: Set<string>,
) {
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value !== "string") continue;
    const trimmed = value.trim();
    if (!trimmed) continue;
    const norm = key.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (EMAIL_HINT_KEYS.has(norm)) {
      emails.add(trimmed.toLowerCase());
    } else if (ID_HINT_KEYS.has(norm) && uuidSchema.safeParse(trimmed).success) {
      ids.add(trimmed.toLowerCase());
    }
  }
}

function normalizeCandidateLookupHints(records: ParsedSourceRecord[]): {
  emails: string[];
  ids: string[];
} {
  const emails = new Set<string>();
  const ids = new Set<string>();

  for (const record of records) {
    if (!record.isNonObject) {
      collectRecordCandidateHints(record.raw, emails, ids);
    }
  }

  return {
    emails: Array.from(emails),
    ids: Array.from(ids),
  };
}

async function resolveAuthorizedExamination(
  executor: DbExecutor,
  examinerId: string,
  examinationId: string,
  lockForUpdate: boolean,
) {
  const baseQuery = executor
    .select({
      id: examinations.id,
      title: examinations.title,
      status: examinations.status,
      closesAt: examinations.closesAt,
    })
    .from(examinations)
    .where(
      and(
        eq(examinations.id, examinationId),
        eq(examinations.examinerId, examinerId),
      ),
    );

  const [exam] = lockForUpdate
    ? await baseQuery.for("update").limit(1)
    : await baseQuery.limit(1);

  if (!exam) {
    throw new ImportServiceError(
      "examination_not_found",
      "The selected examination was not found or is outside your authority.",
      404,
    );
  }

  return exam;
}

function ensureExaminationMutable(
  exam: { status: "DRAFT" | "PUBLISHED" | "COMPLETED"; closesAt: Date },
  importType: BulkImportType,
) {
  if (exam.status === "COMPLETED" || exam.closesAt <= new Date()) {
    throw new ImportServiceError(
      "examination_completed",
      importType === "CANDIDATES"
        ? "Cannot enroll candidates into a completed examination."
        : "Cannot assign imported questions to a completed examination.",
      409,
    );
  }
}

async function loadCandidateLookupContext(
  executor: DbExecutor,
  examinationId: string,
  records: ParsedSourceRecord[],
) {
  const hints = normalizeCandidateLookupHints(records);
  const candidatesByEmail = new Map<string, ExistingCandidateAccount>();
  const candidatesById = new Map<string, ExistingCandidateAccount>();

  const queries: Promise<ExistingCandidateAccount[]>[] = [];
  if (hints.emails.length > 0) {
    queries.push(
      executor
        .select({ id: users.id, email: users.email })
        .from(users)
        .where(
          and(eq(users.role, "CANDIDATE"), inArray(users.email, hints.emails)),
        ),
    );
  }
  if (hints.ids.length > 0) {
    queries.push(
      executor
        .select({ id: users.id, email: users.email })
        .from(users)
        .where(and(eq(users.role, "CANDIDATE"), inArray(users.id, hints.ids))),
    );
  }

  const [lookupResults, existingEnrollments] = await Promise.all([
    Promise.all(queries),
    executor
      .select({ candidateId: examinationEnrollments.candidateId })
      .from(examinationEnrollments)
      .where(eq(examinationEnrollments.examinationId, examinationId)),
  ]);

  for (const batch of lookupResults) {
    for (const candidate of batch) {
      const normalized = {
        id: candidate.id,
        email: candidate.email.toLowerCase(),
      };
      candidatesByEmail.set(normalized.email, normalized);
      candidatesById.set(normalized.id.toLowerCase(), normalized);
    }
  }

  const enrolledCandidateIds = new Set(
    existingEnrollments.map((row) => row.candidateId.toLowerCase()),
  );

  return { candidatesByEmail, candidatesById, enrolledCandidateIds };
}

async function loadQuestionBankFingerprints(
  executor: DbExecutor,
  examinerId: string,
): Promise<Set<string>> {
  const existing = await executor
    .select({
      type: questions.type,
      prompt: questions.prompt,
      category: questions.category,
      difficulty: questions.difficulty,
      marks: questions.marks,
      options: questions.options,
      markingRules: questions.markingRules,
    })
    .from(questions)
    .where(eq(questions.examinerId, examinerId));

  return new Set(existing.map((item) => questionFingerprintFromDbRow(item)));
}

function buildValidatedImportRequest(input: {
  importType: string;
  examinationId?: string | null;
  assignToExamination?: boolean;
  duplicatePolicy?: string | null;
}) {
  const parsedType = importTypeSchema.safeParse(input.importType);
  if (!parsedType.success) {
    throw new ImportServiceError(
      "invalid_import_type",
      "Import type must be QUESTIONS or CANDIDATES.",
      400,
    );
  }
  const importType = parsedType.data;

  const parsedPolicy = duplicatePolicySchema.safeParse(
    input.duplicatePolicy || "REJECT",
  );
  if (!parsedPolicy.success) {
    throw new ImportServiceError(
      "invalid_duplicate_policy",
      "Duplicate policy must be REJECT or SKIP_EXISTING.",
      400,
    );
  }
  const duplicatePolicy = parsedPolicy.data;

  const rawExamId = (input.examinationId ?? "").trim();
  let examinationId: string | null = null;
  if (rawExamId) {
    if (!uuidSchema.safeParse(rawExamId).success) {
      throw new ImportServiceError(
        "invalid_examination_id",
        "Selected examination identifier must be a valid UUID.",
        400,
      );
    }
    examinationId = rawExamId.toLowerCase();
  }

  if (importType === "CANDIDATES" && !examinationId) {
    throw new ImportServiceError(
      "examination_required",
      "Select an examination before importing candidates.",
      400,
    );
  }

  const assignToExamination =
    importType === "QUESTIONS"
      ? Boolean(examinationId) && (input.assignToExamination ?? true)
      : false;

  return {
    importType,
    examinationId,
    assignToExamination,
    duplicatePolicy,
  };
}

async function evaluateImportAgainstDb(input: {
  executor: DbExecutor;
  examinerId: string;
  importType: BulkImportType;
  examinationId: string | null;
  assignToExamination: boolean;
  duplicatePolicy: BulkImportDuplicatePolicy;
  bytes: Uint8Array;
  filename: string;
  mimeType?: string | null;
  lockForUpdate: boolean;
}) {
  let examinationTitle: string | null = null;
  if (input.examinationId) {
    const exam = await resolveAuthorizedExamination(
      input.executor,
      input.examinerId,
      input.examinationId,
      input.lockForUpdate,
    );
    examinationTitle = exam.title;
    if (input.importType === "CANDIDATES" || input.assignToExamination) {
      ensureExaminationMutable(exam, input.importType);
    }
  }

  const parsedFile = parseImportFile({
    bytes: input.bytes,
    filename: input.filename,
    mimeType: input.mimeType,
    importType: input.importType,
  });

  const payloadHash = computeImportPayloadHash({
    importType: input.importType,
    format: parsedFile.format,
    examinationId: input.examinationId,
    assignToExamination: input.assignToExamination,
    duplicatePolicy: input.duplicatePolicy,
    normalizedText: parsedFile.normalizedText,
  });

  if (input.importType === "QUESTIONS") {
    const existingFingerprints = await loadQuestionBankFingerprints(
      input.executor,
      input.examinerId,
    );
    const validatedQuestions = validateQuestionImportRecords({
      records: parsedFile.records,
      existingFingerprints,
    });
    const rows = validatedQuestions.map((item) => item.previewRow);
    const eligibility = evaluateCommitEligibility({
      rows,
      duplicatePolicy: input.duplicatePolicy,
    });
    const validTargetKeys = validatedQuestions
      .filter((item) => item.previewRow.status === "VALID" && item.fingerprint)
      .map((item) => item.fingerprint!);

    const previewStateHash = computePreviewStateHash({
      importType: "QUESTIONS",
      examinationId: input.examinationId,
      assignToExamination: input.assignToExamination,
      duplicatePolicy: input.duplicatePolicy,
      totalRecords: eligibility.totalRecords,
      validRecords: eligibility.validRecords,
      invalidRecords: eligibility.invalidRecords,
      duplicateRecords: eligibility.duplicateRecords,
      validTargetKeys,
    });

    const preview: BulkImportPreview = {
      importType: "QUESTIONS",
      format: parsedFile.format,
      originalFilename: parsedFile.originalFilename,
      examinationId: input.examinationId,
      examinationTitle,
      assignToExamination: input.assignToExamination,
      duplicatePolicy: input.duplicatePolicy,
      payloadHash,
      previewStateHash,
      ...eligibility,
      rows,
    };

    return {
      preview,
      validatedQuestions,
      validatedCandidates: null,
    };
  }

  const targetExamId = input.examinationId!;
  const lookup = await loadCandidateLookupContext(
    input.executor,
    targetExamId,
    parsedFile.records,
  );
  const validatedCandidates = validateCandidateImportRecords({
    records: parsedFile.records,
    targetExaminationId: targetExamId,
    ...lookup,
  });
  const rows = validatedCandidates.map((item) => item.previewRow);
  const eligibility = evaluateCommitEligibility({
    rows,
    duplicatePolicy: input.duplicatePolicy,
  });
  const validTargetKeys = validatedCandidates
    .filter((item) => item.previewRow.status === "VALID" && item.candidateId)
    .map((item) => item.candidateId!.toLowerCase());

  const previewStateHash = computePreviewStateHash({
    importType: "CANDIDATES",
    examinationId: targetExamId,
    assignToExamination: false,
    duplicatePolicy: input.duplicatePolicy,
    totalRecords: eligibility.totalRecords,
    validRecords: eligibility.validRecords,
    invalidRecords: eligibility.invalidRecords,
    duplicateRecords: eligibility.duplicateRecords,
    validTargetKeys,
  });

  const preview: BulkImportPreview = {
    importType: "CANDIDATES",
    format: parsedFile.format,
    originalFilename: parsedFile.originalFilename,
    examinationId: targetExamId,
    examinationTitle,
    assignToExamination: false,
    duplicatePolicy: input.duplicatePolicy,
    payloadHash,
    previewStateHash,
    ...eligibility,
    rows,
  };

  return {
    preview,
    validatedQuestions: null,
    validatedCandidates,
  };
}

/**
 * Builds an audit-safe error sample that retains row number, field name, error
 * code, and a fixed static description — never storing raw uploaded cell values.
 */
function buildErrorSample(preview: BulkImportPreview) {
  const sample: BulkImportJobSummary["errorSample"] = [];
  for (const row of preview.rows) {
    if (row.errors.length === 0) continue;
    for (const issue of row.errors) {
      sample.push({
        rowNumber: row.rowNumber,
        field: issue.field,
        code: issue.code,
        message:
          SAFE_PERSISTED_ERROR_MESSAGES[issue.code] ??
          "Validation failed for this field.",
      });
      if (sample.length >= 10) return sample;
    }
  }
  return sample;
}

async function fetchImportHistoryRowById(
  examinerId: string,
  jobId: string,
): Promise<BulkImportHistoryItem | null> {
  const [row] = await db
    .select({
      job: bulkImportJobs,
      examinerEmail: users.email,
      examinationTitle: examinations.title,
    })
    .from(bulkImportJobs)
    .innerJoin(users, eq(bulkImportJobs.examinerId, users.id))
    .leftJoin(examinations, eq(bulkImportJobs.examinationId, examinations.id))
    .where(
      and(
        eq(bulkImportJobs.id, jobId),
        eq(bulkImportJobs.examinerId, examinerId),
      ),
    )
    .limit(1);

  if (!row) return null;
  return mapHistoryRow(row);
}

function mapHistoryRow(row: {
  job: typeof bulkImportJobs.$inferSelect;
  examinerEmail: string;
  examinationTitle: string | null;
}): BulkImportHistoryItem {
  return {
    id: row.job.id,
    importType: row.job.importType,
    format: row.job.format,
    duplicatePolicy: row.job.duplicatePolicy,
    examinationId: row.job.examinationId,
    examinationTitle: row.examinationTitle,
    examinerId: row.job.examinerId,
    examinerEmail: row.examinerEmail,
    originalFilename: row.job.originalFilename,
    totalRecords: row.job.totalRecords,
    successfulRecords: row.job.successfulRecords,
    invalidRecords: row.job.invalidRecords,
    duplicateRecords: row.job.duplicateRecords,
    outcome: row.job.outcome,
    summary: row.job.summary,
    createdAt: row.job.createdAt.toISOString(),
  };
}

function parseOptionalSha256Hash(
  rawHash: string | null | undefined,
  errorMessage: string,
): string | null {
  if (!rawHash) return null;
  const parsed = payloadHashSchema.safeParse(rawHash);
  if (!parsed.success) {
    throw new ImportServiceError("invalid_payload_hash", errorMessage, 400);
  }
  return parsed.data;
}

function pluralize(count: number, singular: string, plural: string): string {
  return count === 1 ? singular : plural;
}

function buildCommitSuccessMessage(
  preview: BulkImportPreview,
  importedCount: number,
  skippedExistingCount: number,
): string {
  let actionDescription: string;
  if (preview.importType === "QUESTIONS") {
    const noun = pluralize(importedCount, "question", "questions");
    actionDescription =
      preview.assignToExamination && preview.examinationTitle
        ? `Imported ${importedCount} ${noun} into the question bank and assigned them to "${preview.examinationTitle}".`
        : `Imported ${importedCount} ${noun} into your question bank.`;
  } else {
    const noun = pluralize(importedCount, "candidate", "candidates");
    const targetTitle = preview.examinationTitle ?? "the examination";
    actionDescription = `Enrolled ${importedCount} ${noun} into "${targetTitle}".`;
  }

  if (skippedExistingCount <= 0) {
    return actionDescription;
  }

  const recordNoun = pluralize(skippedExistingCount, "record", "records");
  return `${actionDescription} Skipped ${skippedExistingCount} existing ${recordNoun}.`;
}

async function persistValidatedQuestions(
  transaction: DbExecutor,
  examinerId: string,
  preview: BulkImportPreview,
  validatedQuestions: ValidatedQuestionRow[],
): Promise<number> {
  const validItems = validatedQuestions.filter(
    (row) => row.previewRow.status === "VALID" && row.questionInput,
  );

  const insertedQuestions = await transaction
    .insert(questions)
    .values(
      validItems.map((item) => ({
        ...questionInputValues(item.questionInput!),
        examinerId,
      })),
    )
    .returning({ id: questions.id, marks: questions.marks });

  if (preview.examinationId && preview.assignToExamination) {
    const existingAssignments = await transaction
      .select({ position: examinationQuestions.position })
      .from(examinationQuestions)
      .where(eq(examinationQuestions.examinationId, preview.examinationId));

    const startPosition =
      existingAssignments.reduce(
        (max, item) => Math.max(max, item.position),
        0,
      ) + 1;

    await transaction.insert(examinationQuestions).values(
      insertedQuestions.map((question, index) => ({
        examinationId: preview.examinationId!,
        questionId: question.id,
        position: startPosition + index,
        marks: question.marks,
      })),
    );

    const allMarks = await transaction
      .select({ marks: examinationQuestions.marks })
      .from(examinationQuestions)
      .where(eq(examinationQuestions.examinationId, preview.examinationId));

    await transaction
      .update(examinations)
      .set({
        totalMarks: allMarks.reduce((sum, item) => sum + item.marks, 0),
        updatedAt: new Date(),
      })
      .where(eq(examinations.id, preview.examinationId));
  }

  return insertedQuestions.length;
}

async function persistValidatedCandidates(
  transaction: DbExecutor,
  examinationId: string,
  validatedCandidates: ValidatedCandidateRow[],
): Promise<number> {
  const validCandidateIds = validatedCandidates
    .filter((row) => row.previewRow.status === "VALID" && row.candidateId)
    .map((row) => row.candidateId!);

  const insertedEnrollments = await transaction
    .insert(examinationEnrollments)
    .values(
      validCandidateIds.map((candidateId) => ({
        examinationId,
        candidateId,
      })),
    )
    .onConflictDoNothing({
      target: [
        examinationEnrollments.examinationId,
        examinationEnrollments.candidateId,
      ],
    })
    .returning({ id: examinationEnrollments.id });

  if (insertedEnrollments.length !== validCandidateIds.length) {
    throw new ImportServiceError(
      "concurrent_enrollment_conflict",
      "Enrollment state changed while committing. Preview the file again to inspect current enrollments.",
      409,
    );
  }

  return insertedEnrollments.length;
}

async function recordRejectedImportJob(
  transaction: DbExecutor,
  examinerId: string,
  idempotencyKey: string,
  preview: BulkImportPreview,
): Promise<string> {
  const summary: BulkImportJobSummary = {
    assignedToExamination: false,
    skippedExistingCount: 0,
    withinFileDuplicateCount: preview.withinFileDuplicateRecords,
    errorSample: buildErrorSample(preview),
    message:
      preview.blockingReasons[0] ??
      "Import rejected during server validation; no records were committed.",
  };

  const [rejectedJob] = await transaction
    .insert(bulkImportJobs)
    .values({
      examinerId,
      examinationId: preview.examinationId,
      importType: preview.importType,
      format: preview.format,
      duplicatePolicy: preview.duplicatePolicy,
      originalFilename: preview.originalFilename,
      idempotencyKey,
      payloadHash: preview.payloadHash,
      totalRecords: preview.totalRecords,
      successfulRecords: 0,
      invalidRecords: preview.invalidRecords,
      duplicateRecords: preview.duplicateRecords,
      outcome: "REJECTED",
      summary,
    })
    .returning({ id: bulkImportJobs.id });

  return rejectedJob.id;
}

async function findExistingIdempotentJob(
  examinerId: string,
  idempotencyKey: string,
  payloadHash: string,
): Promise<BulkImportCommitResult | null> {
  const [existing] = await db
    .select({
      job: bulkImportJobs,
      examinerEmail: users.email,
      examinationTitle: examinations.title,
    })
    .from(bulkImportJobs)
    .innerJoin(users, eq(bulkImportJobs.examinerId, users.id))
    .leftJoin(examinations, eq(bulkImportJobs.examinationId, examinations.id))
    .where(
      and(
        eq(bulkImportJobs.examinerId, examinerId),
        eq(bulkImportJobs.idempotencyKey, idempotencyKey),
      ),
    )
    .limit(1);

  if (!existing) return null;
  if (existing.job.payloadHash !== payloadHash) {
    throw new ImportServiceError(
      "idempotency_key_conflict",
      "This confirmation key was already used for a different import payload.",
      409,
    );
  }
  return {
    replayed: true,
    committed: isOutcomeCommitted(existing.job.outcome),
    importJob: mapHistoryRow(existing),
  };
}

export async function previewBulkImport(input: {
  examinerId: string;
  importType: string;
  examinationId?: string | null;
  assignToExamination?: boolean;
  duplicatePolicy?: string | null;
  bytes: Uint8Array;
  filename: string;
  mimeType?: string | null;
}): Promise<BulkImportPreview> {
  const normalized = buildValidatedImportRequest(input);
  const { preview } = await evaluateImportAgainstDb({
    executor: db,
    examinerId: input.examinerId,
    ...normalized,
    bytes: input.bytes,
    filename: input.filename,
    mimeType: input.mimeType,
    lockForUpdate: false,
  });

  return preview;
}

async function persistImportEntities(
  transaction: DbExecutor,
  examinerId: string,
  evaluated: Awaited<ReturnType<typeof evaluateImportAgainstDb>>,
): Promise<number> {
  const { preview } = evaluated;
  if (preview.importType === "QUESTIONS" && evaluated.validatedQuestions) {
    return persistValidatedQuestions(
      transaction,
      examinerId,
      preview,
      evaluated.validatedQuestions,
    );
  }
  if (
    preview.importType === "CANDIDATES" &&
    evaluated.validatedCandidates &&
    preview.examinationId
  ) {
    return persistValidatedCandidates(
      transaction,
      preview.examinationId,
      evaluated.validatedCandidates,
    );
  }
  return 0;
}

async function runCommitTransaction(input: {
  examinerId: string;
  normalized: ReturnType<typeof buildValidatedImportRequest>;
  idempotencyKey: string;
  payloadHash: string;
  expectedPreviewStateHash: string | null;
  bytes: Uint8Array;
  filename: string;
  mimeType?: string | null;
}) {
  return db.transaction(async (transaction) => {
    if (input.normalized.importType === "QUESTIONS") {
      const lockKey = `bulk_import_questions:${input.examinerId}`;
      await transaction.execute(
        drizzleSql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`,
      );
    }

    const [existingInTx] = await transaction
      .select({
        id: bulkImportJobs.id,
        payloadHash: bulkImportJobs.payloadHash,
        outcome: bulkImportJobs.outcome,
      })
      .from(bulkImportJobs)
      .where(
        and(
          eq(bulkImportJobs.examinerId, input.examinerId),
          eq(bulkImportJobs.idempotencyKey, input.idempotencyKey),
        ),
      )
      .limit(1);

    if (existingInTx) {
      if (existingInTx.payloadHash !== input.payloadHash) {
        throw new ImportServiceError(
          "idempotency_key_conflict",
          "This confirmation key was already used for a different import payload.",
          409,
        );
      }
      return {
        jobId: existingInTx.id,
        replayed: true,
        committed: isOutcomeCommitted(existingInTx.outcome),
        preview: undefined,
      };
    }

    const evaluated = await evaluateImportAgainstDb({
      executor: transaction,
      examinerId: input.examinerId,
      ...input.normalized,
      bytes: input.bytes,
      filename: input.filename,
      mimeType: input.mimeType,
      lockForUpdate: true,
    });

    const { preview } = evaluated;

    if (
      input.expectedPreviewStateHash &&
      preview.previewStateHash !== input.expectedPreviewStateHash
    ) {
      throw new ImportServiceError(
        "payload_changed",
        "Existing records changed since your preview. Run preview again to inspect the current rows before confirming.",
        409,
      );
    }

    if (!preview.canCommit) {
      const jobId = await recordRejectedImportJob(
        transaction,
        input.examinerId,
        input.idempotencyKey,
        preview,
      );
      return { jobId, replayed: false, committed: false, preview };
    }

    const importedCount = await persistImportEntities(
      transaction,
      input.examinerId,
      evaluated,
    );

    const skippedExistingCount = preview.existingDuplicateRecords;
    const outcome: BulkImportOutcome =
      skippedExistingCount > 0 ? "COMPLETED_WITH_SKIPS" : "COMPLETED";
    const summary: BulkImportJobSummary = {
      assignedToExamination: preview.assignToExamination,
      skippedExistingCount,
      withinFileDuplicateCount: 0,
      errorSample: [],
      message: buildCommitSuccessMessage(
        preview,
        importedCount,
        skippedExistingCount,
      ),
    };

    const [createdJob] = await transaction
      .insert(bulkImportJobs)
      .values({
        examinerId: input.examinerId,
        examinationId: preview.examinationId,
        importType: preview.importType,
        format: preview.format,
        duplicatePolicy: preview.duplicatePolicy,
        originalFilename: preview.originalFilename,
        idempotencyKey: input.idempotencyKey,
        payloadHash: preview.payloadHash,
        totalRecords: preview.totalRecords,
        successfulRecords: importedCount,
        invalidRecords: 0,
        duplicateRecords: preview.duplicateRecords,
        outcome,
        summary,
      })
      .returning({ id: bulkImportJobs.id });

    return {
      jobId: createdJob.id,
      replayed: false,
      committed: true,
      preview: undefined,
    };
  });
}

export async function commitBulkImport(input: {
  examinerId: string;
  importType: string;
  examinationId?: string | null;
  assignToExamination?: boolean;
  duplicatePolicy?: string | null;
  idempotencyKey: string;
  expectedPayloadHash?: string | null;
  expectedPreviewStateHash?: string | null;
  bytes: Uint8Array;
  filename: string;
  mimeType?: string | null;
}): Promise<BulkImportCommitResult> {
  const normalized = buildValidatedImportRequest(input);

  const parsedKey = idempotencyKeySchema.safeParse(input.idempotencyKey);
  if (!parsedKey.success) {
    throw new ImportServiceError(
      "invalid_idempotency_key",
      "A valid import confirmation key is required to prevent duplicate submissions.",
      400,
    );
  }
  const idempotencyKey = parsedKey.data;

  const expectedPayloadHash = parseOptionalSha256Hash(
    input.expectedPayloadHash,
    "Preview verification fingerprint is malformed.",
  );
  const expectedPreviewStateHash = parseOptionalSha256Hash(
    input.expectedPreviewStateHash,
    "Preview state fingerprint is malformed.",
  );

  const preParsed = parseImportFile({
    bytes: input.bytes,
    filename: input.filename,
    mimeType: input.mimeType,
    importType: normalized.importType,
  });
  const payloadHash = computeImportPayloadHash({
    importType: normalized.importType,
    format: preParsed.format,
    examinationId: normalized.examinationId,
    assignToExamination: normalized.assignToExamination,
    duplicatePolicy: normalized.duplicatePolicy,
    normalizedText: preParsed.normalizedText,
  });

  if (expectedPayloadHash && expectedPayloadHash !== payloadHash) {
    throw new ImportServiceError(
      "payload_changed",
      "The file or import settings changed after preview. Run preview again before confirming.",
      409,
    );
  }

  const replayBeforeTx = await findExistingIdempotentJob(
    input.examinerId,
    idempotencyKey,
    payloadHash,
  );
  if (replayBeforeTx) return replayBeforeTx;

  try {
    const txResult = await runCommitTransaction({
      examinerId: input.examinerId,
      normalized,
      idempotencyKey,
      payloadHash,
      expectedPreviewStateHash,
      bytes: input.bytes,
      filename: input.filename,
      mimeType: input.mimeType,
    });

    const importJob = await fetchImportHistoryRowById(
      input.examinerId,
      txResult.jobId,
    );
    if (!importJob) {
      throw new ImportServiceError(
        "import_record_missing",
        "The import completed, but its audit record could not be loaded.",
        500,
      );
    }

    return {
      replayed: txResult.replayed,
      committed: txResult.committed,
      importJob,
      preview: txResult.preview,
    };
  } catch (error) {
    if (isIdempotencyUniqueViolation(error)) {
      const replayAfterRace = await findExistingIdempotentJob(
        input.examinerId,
        idempotencyKey,
        payloadHash,
      );
      if (replayAfterRace) return replayAfterRace;
    }
    throw error;
  }
}

export async function listExaminerImportHistory(
  examinerId: string,
  examinationId?: string | null,
): Promise<BulkImportHistoryItem[]> {
  let normalizedExaminationId: string | null = null;
  if (examinationId) {
    if (!uuidSchema.safeParse(examinationId).success) {
      throw new ImportServiceError(
        "invalid_examination_id",
        "Examination filter must be a valid UUID.",
        400,
      );
    }
    normalizedExaminationId = examinationId.toLowerCase();
    await resolveAuthorizedExamination(
      db,
      examinerId,
      normalizedExaminationId,
      false,
    );
  }

  const conditions = [eq(bulkImportJobs.examinerId, examinerId)];
  if (normalizedExaminationId) {
    conditions.push(eq(bulkImportJobs.examinationId, normalizedExaminationId));
  }

  const rows = await db
    .select({
      job: bulkImportJobs,
      examinerEmail: users.email,
      examinationTitle: examinations.title,
    })
    .from(bulkImportJobs)
    .innerJoin(users, eq(bulkImportJobs.examinerId, users.id))
    .leftJoin(examinations, eq(bulkImportJobs.examinationId, examinations.id))
    .where(and(...conditions))
    .orderBy(desc(bulkImportJobs.createdAt))
    .limit(50);

  return rows.map(mapHistoryRow);
}
