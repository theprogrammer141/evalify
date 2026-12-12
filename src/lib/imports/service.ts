import { and, desc, eq, inArray } from "drizzle-orm";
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
  BulkImportPreview,
  BulkImportType,
} from "@/lib/imports/types";
import {
  duplicatePolicySchema,
  evaluateCommitEligibility,
  idempotencyKeySchema,
  importTypeSchema,
  payloadHashSchema,
  questionFingerprint,
  uuidSchema,
  validateCandidateImportRecords,
  validateQuestionImportRecords,
  type ExistingCandidateAccount,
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

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "23505"
  );
}

function normalizeCandidateLookupHints(records: ParsedSourceRecord[]): {
  emails: string[];
  ids: string[];
} {
  const emails = new Set<string>();
  const ids = new Set<string>();

  for (const record of records) {
    if (record.isNonObject) continue;
    for (const [key, value] of Object.entries(record.raw)) {
      if (typeof value !== "string") continue;
      const trimmed = value.trim();
      if (!trimmed) continue;
      const norm = key.toLowerCase().replace(/[^a-z0-9]/g, "");
      if (
        norm === "email" ||
        norm === "candidateemail" ||
        norm === "emailaddress"
      ) {
        emails.add(trimmed.toLowerCase());
      } else if (
        norm === "candidateid" ||
        norm === "accountid" ||
        norm === "userid"
      ) {
        if (uuidSchema.safeParse(trimmed).success) {
          ids.add(trimmed);
        }
      }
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
      candidatesById.set(normalized.id, normalized);
    }
  }

  const enrolledCandidateIds = new Set(
    existingEnrollments.map((row) => row.candidateId),
  );

  return { candidatesByEmail, candidatesById, enrolledCandidateIds };
}

async function loadQuestionBankFingerprints(
  executor: DbExecutor,
  examinerId: string,
): Promise<Set<string>> {
  const existing = await executor
    .select({ type: questions.type, prompt: questions.prompt })
    .from(questions)
    .where(eq(questions.examinerId, examinerId));

  return new Set(
    existing.map((item) => questionFingerprint(item.type, item.prompt)),
  );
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
    examinationId = rawExamId;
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

    const preview: BulkImportPreview = {
      importType: "QUESTIONS",
      format: parsedFile.format,
      originalFilename: parsedFile.originalFilename,
      examinationId: input.examinationId,
      examinationTitle,
      assignToExamination: input.assignToExamination,
      duplicatePolicy: input.duplicatePolicy,
      payloadHash,
      ...eligibility,
      rows,
    };

    return {
      preview,
      validatedQuestions,
      validatedCandidates: null,
    };
  }

  // CANDIDATES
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

  const preview: BulkImportPreview = {
    importType: "CANDIDATES",
    format: parsedFile.format,
    originalFilename: parsedFile.originalFilename,
    examinationId: targetExamId,
    examinationTitle,
    assignToExamination: false,
    duplicatePolicy: input.duplicatePolicy,
    payloadHash,
    ...eligibility,
    rows,
  };

  return {
    preview,
    validatedQuestions: null,
    validatedCandidates,
  };
}

function buildErrorSample(preview: BulkImportPreview) {
  const sample: BulkImportJobSummary["errorSample"] = [];
  for (const row of preview.rows) {
    if (row.errors.length === 0) continue;
    for (const issue of row.errors) {
      sample.push({
        rowNumber: row.rowNumber,
        field: issue.field,
        message: issue.message,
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

export async function commitBulkImport(input: {
  examinerId: string;
  importType: string;
  examinationId?: string | null;
  assignToExamination?: boolean;
  duplicatePolicy?: string | null;
  idempotencyKey: string;
  expectedPayloadHash?: string | null;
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

  let expectedPayloadHash: string | null = null;
  if (input.expectedPayloadHash) {
    const parsedHash = payloadHashSchema.safeParse(input.expectedPayloadHash);
    if (!parsedHash.success) {
      throw new ImportServiceError(
        "invalid_payload_hash",
        "Preview verification fingerprint is malformed.",
        400,
      );
    }
    expectedPayloadHash = parsedHash.data;
  }

  // Pre-parse once to verify payload hash before acquiring locks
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

  const checkExistingIdempotentJob = async () => {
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
          eq(bulkImportJobs.examinerId, input.examinerId),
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
      committed:
        existing.job.outcome === "COMPLETED" ||
        existing.job.outcome === "COMPLETED_WITH_SKIPS",
      importJob: mapHistoryRow(existing),
    };
  };

  const replayBeforeTx = await checkExistingIdempotentJob();
  if (replayBeforeTx) return replayBeforeTx;

  try {
    const txResult = await db.transaction(async (transaction) => {
      // Re-check idempotency inside transaction
      const [existingInTx] = await transaction
        .select({ id: bulkImportJobs.id, payloadHash: bulkImportJobs.payloadHash })
        .from(bulkImportJobs)
        .where(
          and(
            eq(bulkImportJobs.examinerId, input.examinerId),
            eq(bulkImportJobs.idempotencyKey, idempotencyKey),
          ),
        )
        .limit(1);

      if (existingInTx) {
        if (existingInTx.payloadHash !== payloadHash) {
          throw new ImportServiceError(
            "idempotency_key_conflict",
            "This confirmation key was already used for a different import payload.",
            409,
          );
        }
        return { jobId: existingInTx.id, replayed: true, committed: true, preview: undefined };
      }

      // Full server-side revalidation under transaction & examination lock
      const evaluated = await evaluateImportAgainstDb({
        executor: transaction,
        examinerId: input.examinerId,
        ...normalized,
        bytes: input.bytes,
        filename: input.filename,
        mimeType: input.mimeType,
        lockForUpdate: true,
      });

      const { preview } = evaluated;

      // All-or-nothing rule: commit zero entity records if anything blocks commit
      if (!preview.canCommit) {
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
            examinerId: input.examinerId,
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

        return {
          jobId: rejectedJob.id,
          replayed: false,
          committed: false,
          preview,
        };
      }

      let importedCount = 0;

      if (preview.importType === "QUESTIONS" && evaluated.validatedQuestions) {
        const validItems = evaluated.validatedQuestions.filter(
          (row) => row.previewRow.status === "VALID" && row.questionInput,
        );

        const insertedQuestions = await transaction
          .insert(questions)
          .values(
            validItems.map((item) => ({
              ...questionInputValues(item.questionInput!),
              examinerId: input.examinerId,
            })),
          )
          .returning({ id: questions.id, marks: questions.marks });

        importedCount = insertedQuestions.length;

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
      } else if (
        preview.importType === "CANDIDATES" &&
        evaluated.validatedCandidates &&
        preview.examinationId
      ) {
        const validCandidateIds = evaluated.validatedCandidates
          .filter(
            (row) => row.previewRow.status === "VALID" && row.candidateId,
          )
          .map((row) => row.candidateId!);

        const insertedEnrollments = await transaction
          .insert(examinationEnrollments)
          .values(
            validCandidateIds.map((candidateId) => ({
              examinationId: preview.examinationId!,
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

        importedCount = insertedEnrollments.length;
      }

      const skippedExistingCount = preview.existingDuplicateRecords;
      const outcome =
        skippedExistingCount > 0 ? "COMPLETED_WITH_SKIPS" : "COMPLETED";

      const actionDescription =
        preview.importType === "QUESTIONS"
          ? preview.assignToExamination && preview.examinationTitle
            ? `Imported ${importedCount} ${importedCount === 1 ? "question" : "questions"} into the question bank and assigned them to "${preview.examinationTitle}".`
            : `Imported ${importedCount} ${importedCount === 1 ? "question" : "questions"} into your question bank.`
          : `Enrolled ${importedCount} ${importedCount === 1 ? "candidate" : "candidates"} into "${preview.examinationTitle ?? "the examination"}".`;

      const skipSuffix =
        skippedExistingCount > 0
          ? ` Skipped ${skippedExistingCount} existing ${skippedExistingCount === 1 ? "record" : "records"}.`
          : "";

      const summary: BulkImportJobSummary = {
        assignedToExamination: preview.assignToExamination,
        skippedExistingCount,
        withinFileDuplicateCount: 0,
        errorSample: [],
        message: `${actionDescription}${skipSuffix}`,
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
          idempotencyKey,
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
    if (isUniqueViolation(error)) {
      const replayAfterRace = await checkExistingIdempotentJob();
      if (replayAfterRace) return replayAfterRace;
    }
    throw error;
  }
}

export async function listExaminerImportHistory(
  examinerId: string,
  examinationId?: string | null,
): Promise<BulkImportHistoryItem[]> {
  if (examinationId) {
    if (!uuidSchema.safeParse(examinationId).success) {
      throw new ImportServiceError(
        "invalid_examination_id",
        "Examination filter must be a valid UUID.",
        400,
      );
    }
    await resolveAuthorizedExamination(db, examinerId, examinationId, false);
  }

  const conditions = [eq(bulkImportJobs.examinerId, examinerId)];
  if (examinationId) {
    conditions.push(eq(bulkImportJobs.examinationId, examinationId));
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
