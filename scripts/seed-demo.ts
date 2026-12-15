import { randomBytes, randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import { loadEnvConfig } from "@next/env";
import { and, eq } from "drizzle-orm";
import type { AttemptAnswerValue } from "@/lib/attempts/types";

type DemoRole = "ADMIN" | "EXAMINER" | "CANDIDATE";

type DemoAccountSpec = {
  email: string;
  secret: string;
  generated: boolean;
  role: DemoRole;
};

type EnsuredUser = {
  id: string;
  email: string;
  role: DemoRole;
  created: boolean;
  generatedSecret: string | null;
};

type QuestionSpec = {
  prompt: string;
  type: "SINGLE_CHOICE" | "MULTIPLE_SELECT" | "WRITTEN_RESPONSE";
  category: string;
  difficulty: "EASY" | "MEDIUM" | "HARD";
  marks: number;
  options: { id: string; text: string }[];
  markingRules: Record<string, unknown>;
};

const DEMO_EXAM_TITLES = {
  completed: "Foundations of Distributed Systems — Final",
  live: "Web Security & Reliability Practical",
  draft: "Algorithms & Complexity Midterm (Draft)",
};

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

function buildDemoAccountSpecs(): {
  admin: DemoAccountSpec;
  examiner: DemoAccountSpec;
  candidates: DemoAccountSpec[];
} {
  const adminCred = resolveDemoCredential("DEMO_ADMIN_PASSWORD");
  const examinerCred = resolveDemoCredential("DEMO_EXAMINER_PASSWORD");
  const candidateCred = resolveDemoCredential("DEMO_CANDIDATE_PASSWORD");

  return {
    admin: {
      email: "admin@demo.evalify.edu",
      secret: adminCred.value,
      generated: adminCred.generated,
      role: "ADMIN",
    },
    examiner: {
      email: "examiner@demo.evalify.edu",
      secret: examinerCred.value,
      generated: examinerCred.generated,
      role: "EXAMINER",
    },
    candidates: [
      "alice.chen@demo.evalify.edu",
      "marcus.okafor@demo.evalify.edu",
      "priya.nair@demo.evalify.edu",
    ].map((email) => ({
      email,
      secret: candidateCred.value,
      generated: candidateCred.generated,
      role: "CANDIDATE",
    })),
  };
}

function buildQuestionSpecs(): QuestionSpec[] {
  const q1OptA = randomUUID();
  const q1OptB = randomUUID();
  const q1OptC = randomUUID();

  const q2OptA = randomUUID();
  const q2OptB = randomUUID();
  const q2OptC = randomUUID();
  const q2OptD = randomUUID();

  const q4OptA = randomUUID();
  const q4OptB = randomUUID();
  const q4OptC = randomUUID();

  const q5OptA = randomUUID();
  const q5OptB = randomUUID();
  const q5OptC = randomUUID();

  return [
    {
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
    },
    {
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
    },
    {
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
    },
    {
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
    },
    {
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
    },
    {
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
    },
  ];
}

async function loadSeedDeps() {
  const [{ db, sql }, schema, reports] = await Promise.all([
    import("@/lib/db"),
    import("@/lib/db/schema"),
    import("@/lib/reports/service"),
  ]);
  return { db, sql, schema, reports };
}

type SeedDeps = Awaited<ReturnType<typeof loadSeedDeps>>;
type QuestionRow = SeedDeps["schema"]["questions"]["$inferSelect"];

async function ensureUser(
  deps: SeedDeps,
  account: DemoAccountSpec,
): Promise<EnsuredUser> {
  const { users } = deps.schema;
  const [existing] = await deps.db
    .select({ id: users.id, email: users.email, role: users.role })
    .from(users)
    .where(eq(users.email, account.email))
    .limit(1);
  if (existing) {
    return { ...existing, created: false, generatedSecret: null };
  }

  const passwordHash = await bcrypt.hash(account.secret, 12);
  const [created] = await deps.db
    .insert(users)
    .values({ email: account.email, passwordHash, role: account.role })
    .returning({ id: users.id, email: users.email, role: users.role });
  return {
    ...created,
    created: true,
    generatedSecret: account.generated ? account.secret : null,
  };
}

async function ensureDemoUsers(deps: SeedDeps) {
  const specs = buildDemoAccountSpecs();
  const admin = await ensureUser(deps, specs.admin);
  const examiner = await ensureUser(deps, specs.examiner);
  const candidates: EnsuredUser[] = [];
  for (const spec of specs.candidates) {
    candidates.push(await ensureUser(deps, spec));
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

  return { admin, examiner, candidates };
}

async function ensureDemoQuestionBank(
  deps: SeedDeps,
  examinerId: string,
): Promise<QuestionRow[]> {
  const { questions } = deps.schema;
  const existingBank = await deps.db
    .select()
    .from(questions)
    .where(eq(questions.examinerId, examinerId));

  const ensured: QuestionRow[] = [];
  for (const spec of buildQuestionSpecs()) {
    const found = existingBank.find((q) => q.prompt === spec.prompt);
    if (found) {
      ensured.push(found);
      continue;
    }
    const [created] = await deps.db
      .insert(questions)
      .values({ examinerId, ...spec })
      .returning();
    existingBank.push(created);
    ensured.push(created);
  }
  return ensured;
}

async function findExistingExamId(
  deps: SeedDeps,
  examinerId: string,
  title: string,
): Promise<string | null> {
  const { examinations } = deps.schema;
  const [existing] = await deps.db
    .select({ id: examinations.id })
    .from(examinations)
    .where(
      and(
        eq(examinations.examinerId, examinerId),
        eq(examinations.title, title),
      ),
    )
    .limit(1);
  return existing?.id ?? null;
}

type DemoSittingSpec = {
  candidate: EnsuredUser;
  status: "SUBMITTED" | "EXPIRED";
  q1Ans: AttemptAnswerValue;
  q2Ans: AttemptAnswerValue | null;
  q3Ans: AttemptAnswerValue;
  autoMarks: number;
  q1Marks: number;
  q2Marks: number;
  writtenMarks: number | null;
  feedback: string;
  publish: boolean;
  issueReport: boolean;
};

function buildCompletedSittings(
  candidates: EnsuredUser[],
  q1: QuestionRow,
  q2: QuestionRow,
): DemoSittingSpec[] {
  const q1Key = (q1.markingRules as { correctOptionId: string }).correctOptionId;
  const q1Wrong = q1.options.find((o) => o.id !== q1Key)!.id;
  const q2Keys = (q2.markingRules as { correctOptionIds: string[] })
    .correctOptionIds;

  return [
    {
      candidate: candidates[0],
      status: "SUBMITTED",
      q1Ans: { kind: "single", optionId: q1Key },
      q2Ans: { kind: "multiple", optionIds: q2Keys },
      q3Ans: {
        kind: "written",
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
      status: "SUBMITTED",
      q1Ans: { kind: "single", optionId: q1Key },
      q2Ans: { kind: "multiple", optionIds: [q2Keys[0]] },
      q3Ans: {
        kind: "written",
        text: "Snapshots stop mid-exam edits from changing active attempts, keeping scoring fair.",
      },
      autoMarks: 2,
      q1Marks: 2,
      q2Marks: 0,
      writtenMarks: 4,
      feedback:
        "Good core point; could elaborate on grading against the snapshot key.",
      publish: true,
      issueReport: false,
    },
    {
      candidate: candidates[2],
      status: "EXPIRED",
      q1Ans: { kind: "single", optionId: q1Wrong },
      q2Ans: null,
      q3Ans: {
        kind: "written",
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
}

function buildEvaluationSeedMeta(
  isFinalized: boolean,
  publish: boolean,
  examinerId: string,
  evalTime: Date,
) {
  const status = isFinalized ? ("FINALIZED" as const) : ("AWAITING_MANUAL" as const);
  const finalization = isFinalized
    ? {
        revision: 2,
        finalizedBy: examinerId,
        finalizedAt: evalTime,
        manualGradedBy: examinerId,
        manualGradedAt: evalTime,
        manualRevision: 1,
      }
    : {
        revision: 0,
        finalizedBy: null,
        finalizedAt: null,
        manualGradedBy: null,
        manualGradedAt: null,
        manualRevision: 0,
      };
  const publication = publish
    ? { publishedBy: examinerId, publishedAt: new Date(evalTime.getTime() + 60_000) }
    : { publishedBy: null, publishedAt: null };

  return { status, ...finalization, ...publication };
}

async function seedCompletedSitting(
  deps: SeedDeps,
  context: {
    examinationId: string;
    examinerId: string;
    opensAt: Date;
    now: number;
    snapshot: SeedDeps["schema"]["attempts"]["$inferInsert"]["snapshot"];
    questionIds: [string, string, string];
  },
  sitting: DemoSittingSpec,
) {
  const {
    attemptAnswers,
    attempts,
    evaluationHistory,
    evaluationQuestionMarks,
    evaluations,
  } = deps.schema;
  const [q1Id, q2Id, q3Id] = context.questionIds;

  const startedAt = new Date(context.opensAt.getTime() + 10 * 60_000);
  const expiresAt = new Date(startedAt.getTime() + 60 * 60_000);
  const finalizedAt =
    sitting.status === "EXPIRED"
      ? expiresAt
      : new Date(startedAt.getTime() + 38 * 60_000);

  const [attempt] = await deps.db
    .insert(attempts)
    .values({
      examinationId: context.examinationId,
      candidateId: sitting.candidate.id,
      status: sitting.status,
      startedAt,
      expiresAt,
      finalizedAt,
      snapshot: context.snapshot,
    })
    .returning({ id: attempts.id });

  await deps.db.insert(attemptAnswers).values([
    {
      attemptId: attempt.id,
      snapshotQuestionId: q1Id,
      answer: sitting.q1Ans,
      markedForReview: false,
      revision: 1,
    },
    {
      attemptId: attempt.id,
      snapshotQuestionId: q2Id,
      answer: sitting.q2Ans,
      markedForReview: false,
      revision: sitting.q2Ans ? 1 : 0,
    },
    {
      attemptId: attempt.id,
      snapshotQuestionId: q3Id,
      answer: sitting.q3Ans,
      markedForReview: false,
      revision: 1,
    },
  ]);

  const manualMarks = sitting.writtenMarks ?? 0;
  const totalMarks = sitting.autoMarks + manualMarks;
  const evalTime = new Date(context.now - 24 * 60 * 60_000);
  const meta = buildEvaluationSeedMeta(
    sitting.writtenMarks !== null,
    sitting.publish,
    context.examinerId,
    evalTime,
  );

  const [evaluation] = await deps.db
    .insert(evaluations)
    .values({
      attemptId: attempt.id,
      examinerId: context.examinerId,
      status: meta.status,
      autoMarks: sitting.autoMarks,
      manualMarks,
      totalMarks,
      revision: meta.revision,
      finalizedBy: meta.finalizedBy,
      finalizedAt: meta.finalizedAt,
      publishedBy: meta.publishedBy,
      publishedAt: meta.publishedAt,
    })
    .returning({ id: evaluations.id });

  await deps.db.insert(evaluationQuestionMarks).values([
    {
      evaluationId: evaluation.id,
      attemptId: attempt.id,
      questionId: q1Id,
      source: "AUTO",
      awardedMarks: sitting.q1Marks,
      gradedAt: evalTime,
    },
    {
      evaluationId: evaluation.id,
      attemptId: attempt.id,
      questionId: q2Id,
      source: "AUTO",
      awardedMarks: sitting.q2Marks,
      gradedAt: evalTime,
    },
    {
      evaluationId: evaluation.id,
      attemptId: attempt.id,
      questionId: q3Id,
      source: "MANUAL",
      awardedMarks: sitting.writtenMarks,
      feedback: sitting.feedback,
      gradedBy: meta.manualGradedBy,
      gradedAt: meta.manualGradedAt,
      revision: meta.manualRevision,
    },
  ]);

  await deps.db.insert(evaluationHistory).values({
    evaluationId: evaluation.id,
    attemptId: attempt.id,
    actorId: context.examinerId,
    action: "EVALUATION_CREATED",
    revision: 0,
    beforeState: null,
    afterState: {
      status: meta.status,
      totalMarks,
      autoMarks: sitting.autoMarks,
      manualMarks,
    },
  });

  if (sitting.issueReport) {
    const issued = await deps.reports.issueCandidateResultReport(
      context.examinerId,
      attempt.id,
    );
    console.info(
      `Issued demo candidate report for ${sitting.candidate.email}: /verify/${issued.verificationToken}`,
    );
  }
}

async function ensureCompletedDemoExam(
  deps: SeedDeps,
  examinerId: string,
  candidates: EnsuredUser[],
  bank: QuestionRow[],
  now: number,
) {
  const {
    examinationEnrollments,
    examinationQuestions,
    examinations,
    issuedReports,
  } = deps.schema;
  const existingId = await findExistingExamId(
    deps,
    examinerId,
    DEMO_EXAM_TITLES.completed,
  );
  if (existingId) {
    const [existingIssued] = await deps.db
      .select({ token: issuedReports.verificationToken })
      .from(issuedReports)
      .where(eq(issuedReports.examinationId, existingId))
      .limit(1);
    if (existingIssued) {
      console.info(
        `Existing demo candidate report verified at: /verify/${existingIssued.token}`,
      );
    }
    return;
  }

  const [q1, q2, q3] = bank;
  const opensAt = new Date(now - 3 * 24 * 60 * 60_000);
  const closesAt = new Date(now - 2 * 24 * 60 * 60_000);
  const instructions =
    "Answer all three questions carefully. Multiple-select items use exact-set matching.";

  const [created] = await deps.db
    .insert(examinations)
    .values({
      examinerId,
      title: DEMO_EXAM_TITLES.completed,
      instructions,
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

  await deps.db.insert(examinationQuestions).values([
    { examinationId: created.id, questionId: q1.id, position: 1, marks: 2 },
    { examinationId: created.id, questionId: q2.id, position: 2, marks: 4 },
    { examinationId: created.id, questionId: q3.id, position: 3, marks: 6 },
  ]);
  await deps.db.insert(examinationEnrollments).values(
    candidates.map((c) => ({ examinationId: created.id, candidateId: c.id })),
  );

  const snapshot = {
    examTitle: DEMO_EXAM_TITLES.completed,
    instructions,
    questions: [q1, q2, q3].map((q, index) => ({
      id: q.id,
      type: q.type === "WRITTEN_RESPONSE" ? ("WRITTEN" as const) : q.type,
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

  for (const sitting of buildCompletedSittings(candidates, q1, q2)) {
    await seedCompletedSitting(
      deps,
      {
        examinationId: created.id,
        examinerId,
        opensAt,
        now,
        snapshot,
        questionIds: [q1.id, q2.id, q3.id],
      },
      sitting,
    );
  }

  const performance = await deps.reports.getExaminerPerformanceReport(
    examinerId,
    created.id,
  );
  const savedPerf = await deps.reports.saveExaminerPerformanceReport(
    examinerId,
    randomBytes(32).toString("hex"),
    performance,
  );
  console.info(
    `Saved demo performance report: /verify/${savedPerf.verificationToken}`,
  );
}

async function ensureLiveDemoExam(
  deps: SeedDeps,
  examinerId: string,
  candidates: EnsuredUser[],
  bank: QuestionRow[],
  now: number,
) {
  if (await findExistingExamId(deps, examinerId, DEMO_EXAM_TITLES.live)) return;

  const { examinationEnrollments, examinationQuestions, examinations } =
    deps.schema;
  const [, , , q4, q5, q6] = bank;

  const [liveExam] = await deps.db
    .insert(examinations)
    .values({
      examinerId,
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

  await deps.db.insert(examinationQuestions).values([
    { examinationId: liveExam.id, questionId: q4.id, position: 1, marks: 2 },
    { examinationId: liveExam.id, questionId: q5.id, position: 2, marks: 3 },
    { examinationId: liveExam.id, questionId: q6.id, position: 3, marks: 5 },
  ]);
  await deps.db.insert(examinationEnrollments).values(
    candidates.map((c) => ({ examinationId: liveExam.id, candidateId: c.id })),
  );
  console.info(`Created live demo examination: ${DEMO_EXAM_TITLES.live}`);
}

async function ensureDraftDemoExam(
  deps: SeedDeps,
  examinerId: string,
  bank: QuestionRow[],
  now: number,
) {
  if (await findExistingExamId(deps, examinerId, DEMO_EXAM_TITLES.draft)) return;

  const { examinationQuestions, examinations } = deps.schema;
  const [q1, q2] = bank;

  const [draftExam] = await deps.db
    .insert(examinations)
    .values({
      examinerId,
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

  await deps.db.insert(examinationQuestions).values([
    { examinationId: draftExam.id, questionId: q1.id, position: 1, marks: 2 },
    { examinationId: draftExam.id, questionId: q2.id, position: 2, marks: 4 },
  ]);
  console.info(`Created draft demo examination: ${DEMO_EXAM_TITLES.draft}`);
}

async function seedDemo() {
  loadEnvConfig(process.cwd());
  const deps = await loadSeedDeps();

  try {
    const { examiner, candidates } = await ensureDemoUsers(deps);
    const bank = await ensureDemoQuestionBank(deps, examiner.id);
    const now = Date.now();

    await ensureCompletedDemoExam(deps, examiner.id, candidates, bank, now);
    await ensureLiveDemoExam(deps, examiner.id, candidates, bank, now);
    await ensureDraftDemoExam(deps, examiner.id, bank, now);

    console.info("Demo environment seed completed successfully.");
  } finally {
    await deps.sql.end({ timeout: 5 });
  }
}

seedDemo().catch((error: unknown) => {
  console.error("Demo seed failed.", error);
  process.exitCode = 1;
});
