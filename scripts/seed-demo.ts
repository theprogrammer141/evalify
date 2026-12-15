import { randomBytes, randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import { loadEnvConfig } from "@next/env";
import { and, eq } from "drizzle-orm";

function resolveDemoCredential(envVarName: string): {
  value: string;
  generated: boolean;
} {
  const configured = process.env[envVarName]?.trim();
  if (configured) {
    const bytes = Buffer.byteLength(configured, "utf8");
    if (bytes < 12 || bytes > 72) {
      throw new Error(
        `${envVarName} must be between 12 and 72 UTF-8 bytes.`,
      );
    }
    return { value: configured, generated: false };
  }
  return {
    value: randomBytes(18).toString("base64url"),
    generated: true,
  };
}

const DEMO_EXAM_TITLES = {
  completed: "Foundations of Distributed Systems — Final",
  live: "Web Security & Reliability Practical",
  draft: "Algorithms & Complexity Midterm (Draft)",
};

async function seedDemo() {
  loadEnvConfig(process.cwd());

  const adminCred = resolveDemoCredential("DEMO_ADMIN_PASSWORD");
  const examinerCred = resolveDemoCredential("DEMO_EXAMINER_PASSWORD");
  const candidateCred = resolveDemoCredential("DEMO_CANDIDATE_PASSWORD");

  const demoAccounts = {
    admin: {
      email: "admin@demo.evalify.edu",
      secret: adminCred.value,
      generated: adminCred.generated,
      role: "ADMIN" as const,
    },
    examiner: {
      email: "examiner@demo.evalify.edu",
      secret: examinerCred.value,
      generated: examinerCred.generated,
      role: "EXAMINER" as const,
    },
    candidates: [
      {
        email: "alice.chen@demo.evalify.edu",
        secret: candidateCred.value,
        generated: candidateCred.generated,
        role: "CANDIDATE" as const,
      },
      {
        email: "marcus.okafor@demo.evalify.edu",
        secret: candidateCred.value,
        generated: candidateCred.generated,
        role: "CANDIDATE" as const,
      },
      {
        email: "priya.nair@demo.evalify.edu",
        secret: candidateCred.value,
        generated: candidateCred.generated,
        role: "CANDIDATE" as const,
      },
    ],
  };

  const { db, sql } = await import("@/lib/db");
  const {
    attemptAnswers,
    attempts,
    evaluationHistory,
    evaluationQuestionMarks,
    evaluations,
    examinationEnrollments,
    examinationQuestions,
    examinations,
    issuedReports,
    questions,
    users,
  } = await import("@/lib/db/schema");
  const {
    getExaminerPerformanceReport,
    issueCandidateResultReport,
    saveExaminerPerformanceReport,
  } = await import("@/lib/reports/service");

  try {
    async function ensureUser(account: {
      email: string;
      secret: string;
      generated: boolean;
      role: "ADMIN" | "EXAMINER" | "CANDIDATE";
    }) {
      const [existing] = await db
        .select({ id: users.id, email: users.email, role: users.role })
        .from(users)
        .where(eq(users.email, account.email))
        .limit(1);
      if (existing) {
        return { ...existing, created: false, generatedSecret: null as string | null };
      }

      const passwordHash = await bcrypt.hash(account.secret, 12);
      const [created] = await db
        .insert(users)
        .values({
          email: account.email,
          passwordHash,
          role: account.role,
        })
        .returning({ id: users.id, email: users.email, role: users.role });
      return {
        ...created,
        created: true,
        generatedSecret: account.generated ? account.secret : null,
      };
    }

    const admin = await ensureUser(demoAccounts.admin);
    const examiner = await ensureUser(demoAccounts.examiner);
    const candidates = [];
    for (const candidate of demoAccounts.candidates) {
      candidates.push(await ensureUser(candidate));
    }

    console.info(
      `Demo users ready: ${admin.email}, ${examiner.email}, ${candidates.map((c) => c.email).join(", ")}`,
    );
    for (const account of [admin, examiner, ...candidates]) {
      if (account.created && account.generatedSecret) {
        console.info(
          `Generated one-time credential for ${account.email} (${account.role}): ${account.generatedSecret}`,
        );
      }
    }

    // Ensure reusable demo question bank
    const existingBank = await db
      .select()
      .from(questions)
      .where(eq(questions.examinerId, examiner.id));

    async function ensureQuestion(spec: {
      prompt: string;
      type: "SINGLE_CHOICE" | "MULTIPLE_SELECT" | "WRITTEN_RESPONSE";
      category: string;
      difficulty: "EASY" | "MEDIUM" | "HARD";
      marks: number;
      options: { id: string; text: string }[];
      markingRules: Record<string, unknown>;
    }) {
      const found = existingBank.find((q) => q.prompt === spec.prompt);
      if (found) return found;
      const [created] = await db
        .insert(questions)
        .values({
          examinerId: examiner.id,
          type: spec.type,
          prompt: spec.prompt,
          category: spec.category,
          difficulty: spec.difficulty,
          marks: spec.marks,
          options: spec.options,
          markingRules: spec.markingRules,
        })
        .returning();
      existingBank.push(created);
      return created;
    }

    const q1OptA = randomUUID();
    const q1OptB = randomUUID();
    const q1OptC = randomUUID();
    const q1 = await ensureQuestion({
      prompt:
        "Which isolation level prevents dirty reads and non-repeatable reads in PostgreSQL?",
      type: "SINGLE_CHOICE",
      category: "Databases",
      difficulty: "EASY",
      marks: 2,
      options: [
        { id: q1OptA, text: "Repeatable Read" },
        { id: q1OptB, text: "Read Uncommitted" },
        { id: q1OptC, text: "Read Committed" },
      ],
      markingRules: { correctOptionId: q1OptA },
    });

    const q2OptA = randomUUID();
    const q2OptB = randomUUID();
    const q2OptC = randomUUID();
    const q2OptD = randomUUID();
    const q2 = await ensureQuestion({
      prompt:
        "Select all mechanisms that help keep online examination submissions consistent under retries.",
      type: "MULTIPLE_SELECT",
      category: "Reliability",
      difficulty: "MEDIUM",
      marks: 4,
      options: [
        { id: q2OptA, text: "Monotonic answer revision checks" },
        { id: q2OptB, text: "Server-authoritative attempt deadlines" },
        { id: q2OptC, text: "Trusting client-side countdown state" },
        { id: q2OptD, text: "Transactional row locking on finalization" },
      ],
      markingRules: { correctOptionIds: [q2OptA, q2OptB, q2OptD] },
    });

    const q3 = await ensureQuestion({
      prompt:
        "Explain how an immutable attempt snapshot protects examination fairness when an examiner edits a question-bank entry mid-exam.",
      type: "WRITTEN_RESPONSE",
      category: "Assessment Integrity",
      difficulty: "HARD",
      marks: 6,
      options: [],
      markingRules: {
        rubric:
          "Award 3 marks for explaining snapshot freezing of wording/options/marks at attempt start, and 3 marks for explaining consistent grading against the snapshot key.",
      },
    });

    const q4OptA = randomUUID();
    const q4OptB = randomUUID();
    const q4OptC = randomUUID();
    const q4 = await ensureQuestion({
      prompt:
        "Why should session tokens be stored as cryptographic hashes rather than plaintext in the database?",
      type: "SINGLE_CHOICE",
      category: "Security",
      difficulty: "EASY",
      marks: 2,
      options: [
        {
          id: q4OptA,
          text: "A read-only database leak cannot be replayed as active session cookies",
        },
        { id: q4OptB, text: "Hashed tokens make cookies smaller in HTTP headers" },
        { id: q4OptC, text: "Browsers require SHA-256 cookie values" },
      ],
      markingRules: { correctOptionId: q4OptA },
    });

    const q5OptA = randomUUID();
    const q5OptB = randomUUID();
    const q5OptC = randomUUID();
    const q5 = await ensureQuestion({
      prompt:
        "Which HTTP status codes properly communicate unauthenticated vs forbidden access?",
      type: "MULTIPLE_SELECT",
      category: "Security",
      difficulty: "MEDIUM",
      marks: 3,
      options: [
        { id: q5OptA, text: "401 Unauthorized when no valid session exists" },
        {
          id: q5OptB,
          text: "403 Forbidden when authenticated without required role",
        },
        { id: q5OptC, text: "200 OK with hidden UI controls" },
      ],
      markingRules: { correctOptionIds: [q5OptA, q5OptB] },
    });

    const q6 = await ensureQuestion({
      prompt:
        "Describe how a candidate interface should communicate connectivity loss and pending answer saves without misleading the candidate.",
      type: "WRITTEN_RESPONSE",
      category: "Failure Resilience",
      difficulty: "MEDIUM",
      marks: 5,
      options: [],
      markingRules: {
        rubric:
          "Distinguish local pending/failed edits from server-confirmed saves, note honest deadline continuity while offline, and describe safe reconciliation on reconnect.",
      },
    });

    const now = Date.now();

    // 1. Completed & Published Results Demo Examination
    const [existingCompleted] = await db
      .select()
      .from(examinations)
      .where(
        and(
          eq(examinations.examinerId, examiner.id),
          eq(examinations.title, DEMO_EXAM_TITLES.completed),
        ),
      )
      .limit(1);

    let completedExamId = existingCompleted?.id;
    if (!completedExamId) {
      const opensAt = new Date(now - 3 * 24 * 60 * 60_000);
      const closesAt = new Date(now - 2 * 24 * 60 * 60_000);
      const [created] = await db
        .insert(examinations)
        .values({
          examinerId: examiner.id,
          title: DEMO_EXAM_TITLES.completed,
          instructions:
            "Answer all three questions carefully. Multiple-select items use exact-set matching.",
          status: "PUBLISHED",
          totalMarks: 12,
          publishedAt: new Date(now - 4 * 24 * 60 * 60_000),
          opensAt,
          closesAt,
          durationMinutes: 60,
          randomizeQuestions: false,
          randomizeOptions: false,
        })
        .returning({ id: examinations.id });
      completedExamId = created.id;

      await db.insert(examinationQuestions).values([
        { examinationId: completedExamId, questionId: q1.id, position: 1, marks: 2 },
        { examinationId: completedExamId, questionId: q2.id, position: 2, marks: 4 },
        { examinationId: completedExamId, questionId: q3.id, position: 3, marks: 6 },
      ]);
      await db.insert(examinationEnrollments).values(
        candidates.map((c) => ({
          examinationId: completedExamId!,
          candidateId: c.id,
        })),
      );

      const snapshot = {
        examTitle: DEMO_EXAM_TITLES.completed,
        instructions:
          "Answer all three questions carefully. Multiple-select items use exact-set matching.",
        questions: [q1, q2, q3].map((q, index) => ({
          id: q.id,
          type:
            q.type === "WRITTEN_RESPONSE"
              ? ("WRITTEN" as const)
              : q.type,
          prompt: q.prompt,
          marks: q.marks,
          position: index,
          canonicalPosition: index + 1,
          category: q.category,
          difficulty: q.difficulty,
          options: q.options,
          markingRules: q.markingRules,
        })),
      };

      const q1Key = (q1.markingRules as { correctOptionId: string }).correctOptionId;
      const q1Wrong = q1.options.find((o) => o.id !== q1Key)!.id;
      const q2Keys = (q2.markingRules as { correctOptionIds: string[] }).correctOptionIds;

      const demoSittings = [
        {
          candidate: candidates[0],
          status: "SUBMITTED" as const,
          q1Ans: { kind: "single" as const, optionId: q1Key },
          q2Ans: { kind: "multiple" as const, optionIds: q2Keys },
          q3Ans: {
            kind: "written" as const,
            text: "Freezing the question wording, options, marks, and marking key into an immutable attempt snapshot guarantees every candidate is evaluated against the exact version they saw.",
          },
          autoMarks: 6,
          q1Marks: 2,
          q2Marks: 4,
          writtenMarks: 5,
          feedback:
            "Clear and accurate explanation of snapshot immutability and grading consistency.",
          publish: true,
          issueReport: true,
        },
        {
          candidate: candidates[1],
          status: "SUBMITTED" as const,
          q1Ans: { kind: "single" as const, optionId: q1Key },
          q2Ans: { kind: "multiple" as const, optionIds: [q2Keys[0]] },
          q3Ans: {
            kind: "written" as const,
            text: "Snapshots stop mid-exam edits from changing active attempts, keeping scoring fair.",
          },
          autoMarks: 2,
          q1Marks: 2,
          q2Marks: 0,
          writtenMarks: 4,
          feedback: "Good core point; could elaborate on grading against the snapshot key.",
          publish: true,
          issueReport: false,
        },
        {
          candidate: candidates[2],
          status: "EXPIRED" as const,
          q1Ans: { kind: "single" as const, optionId: q1Wrong },
          q2Ans: null,
          q3Ans: {
            kind: "written" as const,
            text: "An attempt snapshot preserves the questions as assigned when the attempt begins.",
          },
          autoMarks: 0,
          q1Marks: 0,
          q2Marks: 0,
          writtenMarks: null,
          feedback: "",
          publish: false,
          issueReport: false,
        },
      ];

      for (const sitting of demoSittings) {
        const startedAt = new Date(opensAt.getTime() + 10 * 60_000);
        const expiresAt = new Date(startedAt.getTime() + 60 * 60_000);
        const finalizedAt =
          sitting.status === "EXPIRED"
            ? expiresAt
            : new Date(startedAt.getTime() + 38 * 60_000);

        const [attempt] = await db
          .insert(attempts)
          .values({
            examinationId: completedExamId,
            candidateId: sitting.candidate.id,
            status: sitting.status,
            startedAt,
            expiresAt,
            finalizedAt,
            snapshot,
          })
          .returning({ id: attempts.id });

        await db.insert(attemptAnswers).values([
          {
            attemptId: attempt.id,
            snapshotQuestionId: q1.id,
            answer: sitting.q1Ans,
            markedForReview: false,
            revision: 1,
          },
          {
            attemptId: attempt.id,
            snapshotQuestionId: q2.id,
            answer: sitting.q2Ans,
            markedForReview: false,
            revision: sitting.q2Ans ? 1 : 0,
          },
          {
            attemptId: attempt.id,
            snapshotQuestionId: q3.id,
            answer: sitting.q3Ans,
            markedForReview: false,
            revision: 1,
          },
        ]);

        const isFinalized = sitting.writtenMarks !== null;
        const manualMarks = sitting.writtenMarks ?? 0;
        const totalMarks = sitting.autoMarks + manualMarks;
        const evalTime = new Date(now - 24 * 60 * 60_000);

        const [evaluation] = await db
          .insert(evaluations)
          .values({
            attemptId: attempt.id,
            examinerId: examiner.id,
            status: isFinalized ? "FINALIZED" : "AWAITING_MANUAL",
            autoMarks: sitting.autoMarks,
            manualMarks,
            totalMarks,
            revision: isFinalized ? 2 : 0,
            finalizedBy: isFinalized ? examiner.id : null,
            finalizedAt: isFinalized ? evalTime : null,
            publishedBy: sitting.publish ? examiner.id : null,
            publishedAt: sitting.publish
              ? new Date(evalTime.getTime() + 60_000)
              : null,
          })
          .returning({ id: evaluations.id });

        await db.insert(evaluationQuestionMarks).values([
          {
            evaluationId: evaluation.id,
            attemptId: attempt.id,
            questionId: q1.id,
            source: "AUTO",
            awardedMarks: sitting.q1Marks,
            gradedAt: evalTime,
          },
          {
            evaluationId: evaluation.id,
            attemptId: attempt.id,
            questionId: q2.id,
            source: "AUTO",
            awardedMarks: sitting.q2Marks,
            gradedAt: evalTime,
          },
          {
            evaluationId: evaluation.id,
            attemptId: attempt.id,
            questionId: q3.id,
            source: "MANUAL",
            awardedMarks: sitting.writtenMarks,
            feedback: sitting.feedback,
            gradedBy: isFinalized ? examiner.id : null,
            gradedAt: isFinalized ? evalTime : null,
            revision: isFinalized ? 1 : 0,
          },
        ]);

        await db.insert(evaluationHistory).values({
          evaluationId: evaluation.id,
          attemptId: attempt.id,
          actorId: examiner.id,
          action: "EVALUATION_CREATED",
          revision: 0,
          beforeState: null,
          afterState: {
            status: isFinalized ? "FINALIZED" : "AWAITING_MANUAL",
            totalMarks,
            autoMarks: sitting.autoMarks,
            manualMarks,
          },
        });

        if (sitting.issueReport) {
          const issued = await issueCandidateResultReport(
            examiner.id,
            attempt.id,
          );
          console.info(
            `Issued demo candidate report for ${sitting.candidate.email}: /verify/${issued.verificationToken}`,
          );
        }
      }

      const performance = await getExaminerPerformanceReport(
        examiner.id,
        completedExamId,
      );
      const savedPerf = await saveExaminerPerformanceReport(
        examiner.id,
        randomBytes(32).toString("hex"),
        performance,
      );
      console.info(
        `Saved demo performance report: /verify/${savedPerf.verificationToken}`,
      );
    } else {
      const [existingIssued] = await db
        .select({ token: issuedReports.verificationToken })
        .from(issuedReports)
        .where(eq(issuedReports.examinationId, completedExamId))
        .limit(1);
      if (existingIssued) {
        console.info(
          `Existing demo candidate report verified at: /verify/${existingIssued.token}`,
        );
      }
    }

    // 2. Live Available Examination (open now for 7 days for live demo sitting!)
    const [existingLive] = await db
      .select()
      .from(examinations)
      .where(
        and(
          eq(examinations.examinerId, examiner.id),
          eq(examinations.title, DEMO_EXAM_TITLES.live),
        ),
      )
      .limit(1);

    if (!existingLive) {
      const [liveExam] = await db
        .insert(examinations)
        .values({
          examinerId: examiner.id,
          title: DEMO_EXAM_TITLES.live,
          instructions:
            "This live demonstration examination tests authentication security, network-aware autosave, workspace customization, and the digital scratchpad. Your timer is enforced by the server.",
          status: "PUBLISHED",
          totalMarks: 10,
          publishedAt: new Date(now - 60 * 60_000),
          opensAt: new Date(now - 60 * 60_000),
          closesAt: new Date(now + 7 * 24 * 60 * 60_000),
          durationMinutes: 45,
          randomizeQuestions: false,
          randomizeOptions: true,
        })
        .returning({ id: examinations.id });

      await db.insert(examinationQuestions).values([
        { examinationId: liveExam.id, questionId: q4.id, position: 1, marks: 2 },
        { examinationId: liveExam.id, questionId: q5.id, position: 2, marks: 3 },
        { examinationId: liveExam.id, questionId: q6.id, position: 3, marks: 5 },
      ]);
      await db.insert(examinationEnrollments).values(
        candidates.map((c) => ({
          examinationId: liveExam.id,
          candidateId: c.id,
        })),
      );
      console.info(`Created live demo examination: ${DEMO_EXAM_TITLES.live}`);
    }

    // 3. Draft Examination (ready for Sandbox preview, bulk import, and publishing)
    const [existingDraft] = await db
      .select()
      .from(examinations)
      .where(
        and(
          eq(examinations.examinerId, examiner.id),
          eq(examinations.title, DEMO_EXAM_TITLES.draft),
        ),
      )
      .limit(1);

    if (!existingDraft) {
      const [draftExam] = await db
        .insert(examinations)
        .values({
          examinerId: examiner.id,
          title: DEMO_EXAM_TITLES.draft,
          instructions:
            "Draft examination prepared for sandbox preview, bulk import demonstration, and examiner review prior to publication.",
          status: "DRAFT",
          totalMarks: 6,
          opensAt: new Date(now + 24 * 60 * 60_000),
          closesAt: new Date(now + 8 * 24 * 60 * 60_000),
          durationMinutes: 60,
          randomizeQuestions: true,
          randomizeOptions: true,
        })
        .returning({ id: examinations.id });

      await db.insert(examinationQuestions).values([
        { examinationId: draftExam.id, questionId: q1.id, position: 1, marks: 2 },
        { examinationId: draftExam.id, questionId: q2.id, position: 2, marks: 4 },
      ]);
      console.info(`Created draft demo examination: ${DEMO_EXAM_TITLES.draft}`);
    }

    console.info("Demo environment seed completed successfully.");
  } finally {
    await sql.end({ timeout: 5 });
  }
}

seedDemo().catch((error: unknown) => {
  console.error("Demo seed failed.", error);
  process.exitCode = 1;
});
