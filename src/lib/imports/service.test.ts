import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { loadEnvConfig } from "@next/env";
import { eq, inArray } from "drizzle-orm";

loadEnvConfig(process.cwd());

const encoder = new TextEncoder();

test("bulk import service: preview, atomic commit, retry idempotency, ownership, snapshot preservation, and audit history", async () => {
  const { db, sql } = await import("@/lib/db");
  const {
    attempts,
    bulkImportJobs,
    examinationEnrollments,
    examinationQuestions,
    examinations,
    questions,
    users,
  } = await import("@/lib/db/schema");
  const {
    ImportServiceError,
    commitBulkImport,
    listExaminerImportHistory,
    previewBulkImport,
  } = await import("@/lib/imports/service");
  const { buildImportTemplate } = await import("@/lib/imports/validation");

  const runId = randomUUID().slice(0, 8);
  const examinerAEmail = `bulk-examiner-a-${runId}@test.evalify.local`;
  const examinerBEmail = `bulk-examiner-b-${runId}@test.evalify.local`;
  const cand1Email = `bulk-cand-1-${runId}@test.evalify.local`;
  const cand2Email = `bulk-cand-2-${runId}@test.evalify.local`;

  let examinerAId = "";
  let examinerBId = "";
  let cand1Id = "";
  let cand2Id = "";
  let examAId = "";
  let attemptId = "";

  try {
    // 1. Seed isolated users and an examination
    const insertedUsers = await db
      .insert(users)
      .values([
        { email: examinerAEmail, passwordHash: "test-hash-not-for-login", role: "EXAMINER" },
        { email: examinerBEmail, passwordHash: "test-hash-not-for-login", role: "EXAMINER" },
        { email: cand1Email, passwordHash: "test-hash-not-for-login", role: "CANDIDATE" },
        { email: cand2Email, passwordHash: "test-hash-not-for-login", role: "CANDIDATE" },
      ])
      .returning({ id: users.id, email: users.email });

    examinerAId = insertedUsers.find((u) => u.email === examinerAEmail)!.id;
    examinerBId = insertedUsers.find((u) => u.email === examinerBEmail)!.id;
    cand1Id = insertedUsers.find((u) => u.email === cand1Email)!.id;
    cand2Id = insertedUsers.find((u) => u.email === cand2Email)!.id;

    const now = new Date();
    const [examA] = await db
      .insert(examinations)
      .values({
        examinerId: examinerAId,
        title: `Bulk Import Test Exam ${runId}`,
        instructions: "Test instructions",
        status: "PUBLISHED",
        opensAt: new Date(now.getTime() - 60_000),
        closesAt: new Date(now.getTime() + 3_600_000),
        durationMinutes: 60,
      })
      .returning({ id: examinations.id });
    examAId = examA.id;

    // Seed an active attempt with an immutable snapshot for cand1 to verify snapshot preservation
    const originalSnapshot = {
      examTitle: `Bulk Import Test Exam ${runId}`,
      instructions: "Test instructions",
      questions: [
        {
          id: randomUUID(),
          position: 1,
          type: "WRITTEN" as const,
          prompt: "Original snapshotted question",
          marks: 5,
          options: [],
          markingRules: { rubric: "Original rubric" },
        },
      ],
    };

    await db.insert(examinationEnrollments).values({
      examinationId: examAId,
      candidateId: cand1Id,
    });

    const [createdAttempt] = await db
      .insert(attempts)
      .values({
        examinationId: examAId,
        candidateId: cand1Id,
        status: "IN_PROGRESS",
        startedAt: now,
        expiresAt: new Date(now.getTime() + 1_800_000),
        snapshot: originalSnapshot,
      })
      .returning({ id: attempts.id });
    attemptId = createdAttempt.id;

    // 2. Ownership boundary: Examiner B cannot preview or commit to Examiner A's examination
    const csvTemplate = buildImportTemplate("QUESTIONS", "CSV");
    await assert.rejects(
      () =>
        previewBulkImport({
          examinerId: examinerBId,
          importType: "QUESTIONS",
          examinationId: examAId,
          assignToExamination: true,
          bytes: encoder.encode(csvTemplate.content),
          filename: csvTemplate.filename,
        }),
      (error: unknown) =>
        error instanceof ImportServiceError &&
        error.code === "examination_not_found" &&
        error.status === 404,
    );

    // 3. Preview does NOT persist questions or history
    const preview = await previewBulkImport({
      examinerId: examinerAId,
      importType: "QUESTIONS",
      examinationId: examAId,
      assignToExamination: true,
      bytes: encoder.encode(csvTemplate.content),
      filename: csvTemplate.filename,
    });
    assert.equal(preview.canCommit, true);
    assert.equal(preview.totalRecords, 3);
    assert.equal(preview.validRecords, 3);
    assert.equal(preview.invalidRecords, 0);

    const questionsAfterPreview = await db
      .select({ id: questions.id })
      .from(questions)
      .where(eq(questions.examinerId, examinerAId));
    assert.equal(questionsAfterPreview.length, 0);

    // 4. All-or-nothing rule: file with 1 valid + 1 invalid question commits 0 questions & records REJECTED history
    const sensitiveSentinel = "SECRET-CELL-VALUE-991";
    const mixedJson = JSON.stringify([
      {
        type: "WRITTEN_RESPONSE",
        prompt: `Valid question that must NOT commit ${runId}`,
        category: "Systems",
        difficulty: "EASY",
        marks: 4,
      },
      {
        type: "SINGLE_CHOICE",
        prompt: "Broken choice question",
        category: "Systems",
        difficulty: "EASY",
        marks: 2,
        options: ["Only one option"],
        correctOptions: [sensitiveSentinel],
      },
    ]);
    const rejectedCommit = await commitBulkImport({
      examinerId: examinerAId,
      importType: "QUESTIONS",
      examinationId: examAId,
      assignToExamination: true,
      idempotencyKey: `reject-key-${runId}`,
      bytes: encoder.encode(mixedJson),
      filename: "mixed-invalid.json",
    });
    assert.equal(rejectedCommit.committed, false);
    assert.equal(rejectedCommit.importJob.outcome, "REJECTED");
    assert.equal(rejectedCommit.importJob.successfulRecords, 0);
    assert.equal(rejectedCommit.importJob.invalidRecords, 1);

    // Persisted audit errorSample must retain row/field/code without storing raw cell values
    assert.ok(rejectedCommit.importJob.summary.errorSample.length > 0);
    for (const item of rejectedCommit.importJob.summary.errorSample) {
      assert.ok(item.code);
      assert.equal(item.message.includes(sensitiveSentinel), false);
    }

    // Replaying a rejected job must still report committed: false
    const replayedRejected = await commitBulkImport({
      examinerId: examinerAId,
      importType: "QUESTIONS",
      examinationId: examAId,
      assignToExamination: true,
      idempotencyKey: `reject-key-${runId}`,
      bytes: encoder.encode(mixedJson),
      filename: "mixed-invalid.json",
    });
    assert.equal(replayedRejected.replayed, true);
    assert.equal(replayedRejected.committed, false);
    assert.equal(replayedRejected.importJob.outcome, "REJECTED");

    const questionsAfterReject = await db
      .select({ id: questions.id })
      .from(questions)
      .where(eq(questions.examinerId, examinerAId));
    assert.equal(questionsAfterReject.length, 0);

    // 5. Commit valid CSV questions (all 3 types) atomically + assign to examA
    const commitKey = `commit-q-${runId}`;
    const committed = await commitBulkImport({
      examinerId: examinerAId,
      importType: "QUESTIONS",
      examinationId: examAId,
      assignToExamination: true,
      idempotencyKey: commitKey,
      expectedPayloadHash: preview.payloadHash,
      bytes: encoder.encode(csvTemplate.content),
      filename: csvTemplate.filename,
    });
    assert.equal(committed.committed, true);
    assert.equal(committed.replayed, false);
    assert.equal(committed.importJob.outcome, "COMPLETED");
    assert.equal(committed.importJob.successfulRecords, 3);

    const bankAfterCommit = await db
      .select({ id: questions.id, type: questions.type })
      .from(questions)
      .where(eq(questions.examinerId, examinerAId));
    assert.equal(bankAfterCommit.length, 3);

    const assignedAfterCommit = await db
      .select({ marks: examinationQuestions.marks })
      .from(examinationQuestions)
      .where(eq(examinationQuestions.examinationId, examAId));
    assert.equal(assignedAfterCommit.length, 3);

    const [examAfterCommit] = await db
      .select({ totalMarks: examinations.totalMarks })
      .from(examinations)
      .where(eq(examinations.id, examAId));
    assert.equal(examAfterCommit.totalMarks, 16); // 2 + 4 + 10 from template

    // 6. Retry safety: repeating same commit request is idempotent and creates 0 duplicates
    const replayed = await commitBulkImport({
      examinerId: examinerAId,
      importType: "QUESTIONS",
      examinationId: examAId,
      assignToExamination: true,
      idempotencyKey: commitKey,
      expectedPayloadHash: preview.payloadHash,
      bytes: encoder.encode(csvTemplate.content),
      filename: csvTemplate.filename,
    });
    assert.equal(replayed.replayed, true);
    assert.equal(replayed.committed, true);
    assert.equal(replayed.importJob.id, committed.importJob.id);

    const bankAfterReplay = await db
      .select({ id: questions.id })
      .from(questions)
      .where(eq(questions.examinerId, examinerAId));
    assert.equal(bankAfterReplay.length, 3);

    // 7. Existing attempt snapshot is untouched after bulk question import
    const [attemptAfterImport] = await db
      .select({ snapshot: attempts.snapshot })
      .from(attempts)
      .where(eq(attempts.id, attemptId));
    assert.deepEqual(attemptAfterImport.snapshot, originalSnapshot);

    // 8. Candidate import: cand1 is already enrolled, cand2 is new
    const candCsv = [
      "name,email,candidate_id",
      `Cand One,${cand1Email},`,
      `Cand Two,${cand2Email},${cand2Id}`,
    ].join("\n");

    // Under default REJECT policy, existing enrollment blocks commit
    const candPreviewReject = await previewBulkImport({
      examinerId: examinerAId,
      importType: "CANDIDATES",
      examinationId: examAId,
      duplicatePolicy: "REJECT",
      bytes: encoder.encode(candCsv),
      filename: "roster.csv",
    });
    assert.equal(candPreviewReject.canCommit, false);
    assert.equal(candPreviewReject.validRecords, 1);
    assert.equal(candPreviewReject.existingDuplicateRecords, 1);

    // Under explicit SKIP_EXISTING policy, enrolls cand2 and skips cand1 without creating attempts
    const candPreviewSkip = await previewBulkImport({
      examinerId: examinerAId,
      importType: "CANDIDATES",
      examinationId: examAId,
      duplicatePolicy: "SKIP_EXISTING",
      bytes: encoder.encode(candCsv),
      filename: "roster.csv",
    });
    assert.equal(candPreviewSkip.canCommit, true);

    // Mismatched previewStateHash must be rejected with 409 payload_changed before writing
    await assert.rejects(
      () =>
        commitBulkImport({
          examinerId: examinerAId,
          importType: "CANDIDATES",
          examinationId: examAId,
          duplicatePolicy: "SKIP_EXISTING",
          idempotencyKey: `drift-cand-${runId}`,
          expectedPayloadHash: candPreviewSkip.payloadHash,
          expectedPreviewStateHash: "0".repeat(64),
          bytes: encoder.encode(candCsv),
          filename: "roster.csv",
        }),
      (error: unknown) =>
        error instanceof ImportServiceError &&
        error.code === "payload_changed" &&
        error.status === 409,
    );

    const candCommit = await commitBulkImport({
      examinerId: examinerAId,
      importType: "CANDIDATES",
      examinationId: examAId,
      duplicatePolicy: "SKIP_EXISTING",
      idempotencyKey: `commit-cand-${runId}`,
      expectedPayloadHash: candPreviewSkip.payloadHash,
      expectedPreviewStateHash: candPreviewSkip.previewStateHash,
      bytes: encoder.encode(candCsv),
      filename: "roster.csv",
    });
    assert.equal(candCommit.committed, true);
    assert.equal(candCommit.importJob.outcome, "COMPLETED_WITH_SKIPS");
    assert.equal(candCommit.importJob.successfulRecords, 1);
    assert.equal(candCommit.importJob.duplicateRecords, 1);

    const enrollmentsNow = await db
      .select({ candidateId: examinationEnrollments.candidateId })
      .from(examinationEnrollments)
      .where(eq(examinationEnrollments.examinationId, examAId));
    assert.equal(enrollmentsNow.length, 2);

    const cand2Attempts = await db
      .select({ id: attempts.id })
      .from(attempts)
      .where(eq(attempts.candidateId, cand2Id));
    assert.equal(cand2Attempts.length, 0);

    // 9. Scoped import history: Examiner A sees 3 jobs; Examiner B sees 0 and cannot filter by examA
    const historyA = await listExaminerImportHistory(examinerAId, examAId);
    assert.equal(historyA.length, 3);
    assert.equal(historyA[0].examinerEmail, examinerAEmail);

    const historyB = await listExaminerImportHistory(examinerBId);
    assert.equal(historyB.length, 0);

    await assert.rejects(
      () => listExaminerImportHistory(examinerBId, examAId),
      (error: unknown) =>
        error instanceof ImportServiceError &&
        error.code === "examination_not_found" &&
        error.status === 404,
    );
  } finally {
    // Clean up all test rows in FK-safe order
    if (attemptId) {
      await db.delete(attempts).where(eq(attempts.id, attemptId));
    }
    if (examinerAId || examinerBId) {
      const examinerIds = [examinerAId, examinerBId].filter(Boolean);
      await db
        .delete(bulkImportJobs)
        .where(inArray(bulkImportJobs.examinerId, examinerIds));
    }
    if (examAId) {
      await db
        .delete(examinationQuestions)
        .where(eq(examinationQuestions.examinationId, examAId));
      await db
        .delete(examinationEnrollments)
        .where(eq(examinationEnrollments.examinationId, examAId));
      await db.delete(examinations).where(eq(examinations.id, examAId));
    }
    if (examinerAId || examinerBId) {
      const examinerIds = [examinerAId, examinerBId].filter(Boolean);
      await db
        .delete(questions)
        .where(inArray(questions.examinerId, examinerIds));
    }
    const userIds = [examinerAId, examinerBId, cand1Id, cand2Id].filter(Boolean);
    if (userIds.length > 0) {
      await db.delete(users).where(inArray(users.id, userIds));
    }
    await sql.end();
  }
});
