import assert from "node:assert/strict";
import test from "node:test";
import type { AttemptSnapshot } from "@/lib/attempts/types";
import {
  aggregateExaminationQuestionAnalytics,
  buildWrittenScoreDistribution,
  classifyObservedDifficulty,
  computeQuestionSnapshotKey,
  filterAndSortQuestionAnalytics,
} from "@/lib/analytics/calculator";
import {
  MIN_SAMPLE_THRESHOLD,
  type AnalyticsAttemptInput,
  type AssignedQuestionInput,
  type ExaminationAnalyticsMetadata,
} from "@/lib/analytics/types";
import { UNCATEGORIZED_FILTER_VALUE } from "@/lib/analytics/validation";

const EXAM_META: ExaminationAnalyticsMetadata = {
  id: "00000000-0000-4000-8000-000000000100",
  title: "Algorithms Assessment",
  status: "PUBLISHED",
  opensAt: "2026-12-01T08:00:00.000Z",
  closesAt: "2026-12-01T12:00:00.000Z",
  durationMinutes: 60,
  totalMarks: 20,
};

const Q = {
  single: "00000000-0000-4000-8000-000000000001",
  multi: "00000000-0000-4000-8000-000000000002",
  written: "00000000-0000-4000-8000-000000000003",
  noData: "00000000-0000-4000-8000-000000000004",
};

const OPT = {
  sA: "00000000-0000-4000-8000-000000000011",
  sB: "00000000-0000-4000-8000-000000000012",
  sC: "00000000-0000-4000-8000-000000000013",
  mA: "00000000-0000-4000-8000-000000000021",
  mB: "00000000-0000-4000-8000-000000000022",
  mC: "00000000-0000-4000-8000-000000000023",
};

function makeBaseSnapshot(optionsReversed = false): AttemptSnapshot {
  const singleOpts = [
    { id: OPT.sA, text: "O(log n)" },
    { id: OPT.sB, text: "O(n)" },
    { id: OPT.sC, text: "O(n^2)" },
  ];
  const multiOpts = [
    { id: OPT.mA, text: "Merge sort" },
    { id: OPT.mB, text: "Heap sort" },
    { id: OPT.mC, text: "Bubble sort" },
  ];
  return {
    examTitle: EXAM_META.title,
    instructions: "",
    questions: [
      {
        id: Q.single,
        type: "SINGLE_CHOICE",
        prompt: "Binary search worst-case complexity?",
        marks: 2,
        position: 0,
        canonicalPosition: 0,
        category: "Complexity",
        difficulty: "EASY",
        options: optionsReversed ? [...singleOpts].reverse() : singleOpts,
        markingRules: { correctOptionId: OPT.sA },
      },
      {
        id: Q.multi,
        type: "MULTIPLE_SELECT",
        prompt: "Select all O(n log n) worst-case sorts.",
        marks: 4,
        position: 1,
        canonicalPosition: 1,
        category: "Sorting",
        difficulty: "HARD",
        options: optionsReversed ? [...multiOpts].reverse() : multiOpts,
        markingRules: { correctOptionIds: [OPT.mA, OPT.mB] },
      },
      {
        id: Q.written,
        type: "WRITTEN",
        prompt: "Explain loop invariants.",
        marks: 10,
        position: 2,
        canonicalPosition: 2,
        category: "",
        difficulty: "MEDIUM",
        options: [],
        markingRules: { rubric: "Mention init, maintenance, termination." },
      },
    ],
  };
}

function makeAssignedQuestions(): AssignedQuestionInput[] {
  const snapshot = makeBaseSnapshot();
  return [
    ...snapshot.questions.map((q) => ({
      id: q.id,
      type: q.type,
      prompt: q.prompt,
      category: q.category ?? "",
      difficulty: q.difficulty ?? "MEDIUM",
      marks: q.marks,
      position: q.position,
      options: q.options,
      markingRules: q.markingRules,
    })),
    {
      id: Q.noData,
      type: "SINGLE_CHOICE",
      prompt: "Unused bonus question with no attempts yet",
      category: "Graphs",
      difficulty: "MEDIUM",
      marks: 4,
      position: 3,
      options: [
        { id: OPT.sA, text: "True" },
        { id: OPT.sB, text: "False" },
      ],
      markingRules: { correctOptionId: OPT.sA },
    },
  ];
}

test("excludes sandbox, in-progress, and never-started attempts while including submitted and auto-submitted attempts", () => {
  const snapshot = makeBaseSnapshot();
  const attempts: AnalyticsAttemptInput[] = [
    // Eligible SUBMITTED
    {
      status: "SUBMITTED",
      snapshot,
      answers: new Map([
        [Q.single, { kind: "single", optionId: OPT.sA }],
        [Q.multi, { kind: "multiple", optionIds: [OPT.mA, OPT.mB] }],
        [Q.written, { kind: "written", text: "Private essay 1" }],
      ]),
      evaluationStatus: "FINALIZED",
      manualMarksByQuestion: new Map([[Q.written, 8]]),
    },
    // Eligible EXPIRED (auto-submitted)
    {
      status: "EXPIRED",
      snapshot: makeBaseSnapshot(true), // randomized option order must aggregate together!
      answers: new Map([
        [Q.single, { kind: "single", optionId: OPT.sB }],
        [Q.multi, { kind: "multiple", optionIds: [OPT.mA] }],
        [Q.written, { kind: "written", text: "Private essay 2" }],
      ]),
      evaluationStatus: "FINALIZED",
      manualMarksByQuestion: new Map([[Q.written, 6]]),
    },
    // Excluded: IN_PROGRESS
    {
      status: "IN_PROGRESS",
      snapshot,
      answers: new Map([[Q.single, { kind: "single", optionId: OPT.sA }]]),
      evaluationStatus: null,
      manualMarksByQuestion: new Map(),
    },
    // Excluded: Sandbox attempt
    {
      status: "SUBMITTED",
      isSandbox: true,
      snapshot,
      answers: new Map([
        [Q.single, { kind: "single", optionId: OPT.sA }],
        [Q.multi, { kind: "multiple", optionIds: [OPT.mA, OPT.mB] }],
        [Q.written, { kind: "written", text: "Sandbox response" }],
      ]),
      evaluationStatus: "FINALIZED",
      manualMarksByQuestion: new Map([[Q.written, 10]]),
    },
  ];

  const report = aggregateExaminationQuestionAnalytics({
    examination: EXAM_META,
    enrolledCount: 6,
    inProgressAttemptCount: 1,
    attempts,
    assignedQuestions: makeAssignedQuestions(),
  });

  assert.equal(report.overview.enrolledCount, 6);
  assert.equal(report.overview.eligibleAttemptCount, 2);
  assert.equal(report.overview.submittedAttemptCount, 1);
  assert.equal(report.overview.autoSubmittedAttemptCount, 1);
  assert.equal(report.overview.inProgressAttemptCount, 1);
  assert.equal(report.overview.neverStartedCount, 3);
  assert.equal(report.overview.totalQuestions, 4);
  assert.equal(report.overview.questionsWithResponses, 3);
  assert.equal(report.overview.questionsWithoutResponses, 1);

  // Privacy safeguard: no candidate written answer text appears anywhere in output
  const serialized = JSON.stringify(report);
  assert.equal(serialized.includes("Private essay"), false);
  assert.equal(serialized.includes("Sandbox response"), false);

  // No-data question must NOT show 0% performance
  const noDataQuestion = report.questions.find((q) => q.questionId === Q.noData)!;
  assert.equal(noDataQuestion.eligibleCount, 0);
  assert.equal(noDataQuestion.dataStatus, "NO_DATA");
  assert.equal(noDataQuestion.correctRate, null);
  assert.equal(noDataQuestion.unansweredRate, null);
  assert.equal(noDataQuestion.observedDifficulty, null);
  assert.equal(noDataQuestion.averageMarks, null);
});

test("calculates MCQ option distributions, multiple-select exact-set rules, unanswered separation, and P/Pw formulas accurately", () => {
  const snapshot = makeBaseSnapshot();
  // Create 5 eligible attempts so sample meets MIN_SAMPLE_THRESHOLD (5)
  const attempts: AnalyticsAttemptInput[] = [
    // 1: MCQ correct (A), Multi correct (A,B), Written finalized = 10
    {
      status: "SUBMITTED",
      snapshot,
      answers: new Map([
        [Q.single, { kind: "single", optionId: OPT.sA }],
        [Q.multi, { kind: "multiple", optionIds: [OPT.mA, OPT.mB] }],
        [Q.written, { kind: "written", text: "Answer 1" }],
      ]),
      evaluationStatus: "FINALIZED",
      manualMarksByQuestion: new Map([[Q.written, 10]]),
    },
    // 2: MCQ correct (A), Multi incorrect (A,C), Written finalized = 6
    {
      status: "SUBMITTED",
      snapshot,
      answers: new Map([
        [Q.single, { kind: "single", optionId: OPT.sA }],
        [Q.multi, { kind: "multiple", optionIds: [OPT.mA, OPT.mC] }],
        [Q.written, { kind: "written", text: "Answer 2" }],
      ]),
      evaluationStatus: "FINALIZED",
      manualMarksByQuestion: new Map([[Q.written, 6]]),
    },
    // 3: MCQ incorrect (B), Multi incorrect (A,C), Written unfinalized draft mark = 2 (MUST be excluded!)
    {
      status: "SUBMITTED",
      snapshot,
      answers: new Map([
        [Q.single, { kind: "single", optionId: OPT.sB }],
        [Q.multi, { kind: "multiple", optionIds: [OPT.mC, OPT.mA] }],
        [Q.written, { kind: "written", text: "Answer 3" }],
      ]),
      evaluationStatus: "COMPLETED",
      manualMarksByQuestion: new Map([[Q.written, 2]]),
    },
    // 4: MCQ incorrect (B), Multi incorrect (A only — partial is wrong!), Written ungraded (null)
    {
      status: "EXPIRED",
      snapshot,
      answers: new Map([
        [Q.single, { kind: "single", optionId: OPT.sB }],
        [Q.multi, { kind: "multiple", optionIds: [OPT.mA] }],
        [Q.written, { kind: "written", text: "Answer 4" }],
      ]),
      evaluationStatus: "AWAITING_MANUAL",
      manualMarksByQuestion: new Map([[Q.written, null]]),
    },
    // 5: MCQ unanswered (null), Multi unanswered ([]), Written unanswered (whitespace only) & no evaluation
    {
      status: "EXPIRED",
      snapshot,
      answers: new Map([
        [Q.single, null],
        [Q.multi, { kind: "multiple", optionIds: [] }],
        [Q.written, { kind: "written", text: "   \n  " }],
      ]),
      evaluationStatus: null,
      manualMarksByQuestion: new Map(),
    },
  ];

  const report = aggregateExaminationQuestionAnalytics({
    examination: EXAM_META,
    enrolledCount: 5,
    inProgressAttemptCount: 0,
    attempts,
    assignedQuestions: makeAssignedQuestions(),
  });

  // Single-answer MCQ: 5 eligible, 4 answered (2 correct, 2 incorrect), 1 unanswered
  const single = report.questions.find((q) => q.questionId === Q.single)!;
  assert.equal(single.eligibleCount, 5);
  assert.equal(single.answeredCount, 4);
  assert.equal(single.unansweredCount, 1);
  assert.equal(single.correctCount, 2);
  assert.equal(single.incorrectCount, 2); // Unanswered NOT counted as incorrect!
  assert.equal(single.responseRate, 80);
  assert.equal(single.unansweredRate, 20);
  assert.equal(single.correctRate, 40);
  assert.equal(single.incorrectRate, 40);
  assert.equal(single.observedDifficulty, 0.4); // P = 2/5 = 0.400
  assert.equal(single.observedDifficultyBand, "MODERATE");
  assert.equal(single.configuredDifficulty, "EASY"); // Configured preserved separately!
  assert.equal(single.averageMarks, 0.8); // (2 * 2) / 5 = 0.80
  assert.equal(single.dataStatus, "SUFFICIENT");
  assert.equal(single.distribution.kind, "SINGLE_CHOICE");
  if (single.distribution.kind === "SINGLE_CHOICE") {
    assert.equal(single.distribution.denominator, 5);
    const optA = single.distribution.options.find((o) => o.id === OPT.sA)!;
    const optB = single.distribution.options.find((o) => o.id === OPT.sB)!;
    const optC = single.distribution.options.find((o) => o.id === OPT.sC)!;
    assert.equal(optA.isCorrect, true);
    assert.equal(optA.count, 2);
    assert.equal(optA.percentage, 40);
    assert.equal(optB.isCorrect, false);
    assert.equal(optB.count, 2);
    assert.equal(optB.percentage, 40);
    assert.equal(optC.count, 0);
    assert.equal(optC.percentage, 0);
    assert.equal(single.distribution.unansweredCount, 1);
    assert.equal(single.distribution.unansweredPercentage, 20);
  }

  // Multiple-select: 5 eligible, 4 answered (1 exact correct, 3 incorrect), 1 unanswered
  const multi = report.questions.find((q) => q.questionId === Q.multi)!;
  assert.equal(multi.correctCount, 1);
  assert.equal(multi.incorrectCount, 3);
  assert.equal(multi.unansweredCount, 1);
  assert.equal(multi.observedDifficulty, 0.2); // P = 1/5 = 0.200
  assert.equal(multi.observedDifficultyBand, "HARDER");
  assert.equal(multi.averageMarks, 0.8); // (1 * 4) / 5
  assert.equal(multi.distribution.kind, "MULTIPLE_SELECT");
  if (multi.distribution.kind === "MULTIPLE_SELECT") {
    assert.equal(multi.distribution.frequentIncorrectSelections.length, 2);
    // Most frequent incorrect combo is {mA, mC} with count 2
    assert.equal(multi.distribution.frequentIncorrectSelections[0].count, 2);
    assert.deepEqual(
      multi.distribution.frequentIncorrectSelections[0].optionLabels,
      ["Merge sort", "Bubble sort"],
    );
    assert.equal(multi.distribution.frequentIncorrectSelections[1].count, 1);
    assert.deepEqual(
      multi.distribution.frequentIncorrectSelections[1].optionLabels,
      ["Merge sort"],
    );
  }

  // Written response: 5 eligible, 4 answered, 1 unanswered; ONLY 2 finalized graded (10 & 6)
  // Ungraded & unfinalized responses MUST NOT be treated as 0!
  const written = report.questions.find((q) => q.questionId === Q.written)!;
  assert.equal(written.eligibleCount, 5);
  assert.equal(written.answeredCount, 4);
  assert.equal(written.unansweredCount, 1);
  assert.equal(written.correctCount, null);
  assert.equal(written.incorrectCount, null);
  assert.equal(written.writtenGrading?.gradedCount, 2);
  assert.equal(written.writtenGrading?.ungradedCount, 3);
  assert.equal(written.writtenGrading?.awaitingFinalizationCount, 1);
  assert.equal(written.writtenGrading?.pendingGradingCount, 2);
  assert.equal(written.averageMarks, 8); // (10 + 6) / 2 = 8.00
  assert.equal(written.observedDifficulty, 0.8); // Pw = 16 / (2 * 10) = 0.800
  // Effective sample size is gradedCount = 2 < 5, so MUST be LIMITED_DATA and unclassified!
  assert.equal(written.effectiveSampleSize, 2);
  assert.equal(written.dataStatus, "LIMITED_DATA");
  assert.equal(written.observedDifficultyBand, null);
});

test("enforces minimum sample threshold of 5 for difficulty classification and ranking", () => {
  assert.equal(classifyObservedDifficulty(0.9, MIN_SAMPLE_THRESHOLD - 1), null);
  assert.equal(classifyObservedDifficulty(0.9, MIN_SAMPLE_THRESHOLD), "EASIER");
  assert.equal(classifyObservedDifficulty(0.5, MIN_SAMPLE_THRESHOLD), "MODERATE");
  assert.equal(classifyObservedDifficulty(0.2, MIN_SAMPLE_THRESHOLD), "HARDER");
  assert.equal(classifyObservedDifficulty(null, 10), null);

  const snapshot = makeBaseSnapshot();
  // Only 4 attempts -> below MIN_SAMPLE_THRESHOLD
  const attempts: AnalyticsAttemptInput[] = Array.from({ length: 4 }, () => ({
    status: "SUBMITTED" as const,
    snapshot,
    answers: new Map([
      [Q.single, { kind: "single" as const, optionId: OPT.sA }],
      [Q.multi, { kind: "multiple" as const, optionIds: [OPT.mA, OPT.mB] }],
      [Q.written, { kind: "written" as const, text: "Pending" }],
    ]),
    evaluationStatus: null,
    manualMarksByQuestion: new Map(),
  }));

  const report = aggregateExaminationQuestionAnalytics({
    examination: EXAM_META,
    enrolledCount: 4,
    inProgressAttemptCount: 0,
    attempts,
    assignedQuestions: makeAssignedQuestions(),
  });

  assert.equal(report.overview.insufficientSampleForDifficultyRanking, true);
  assert.deepEqual(report.overview.hardestObserved, []);
  assert.deepEqual(report.overview.easiestObserved, []);
  const single = report.questions.find((q) => q.questionId === Q.single)!;
  assert.equal(single.dataStatus, "LIMITED_DATA");
  assert.equal(single.observedDifficultyBand, null);
  const written = report.questions.find((q) => q.questionId === Q.written)!;
  assert.equal(written.dataStatus, "PENDING_GRADING");
  assert.equal(written.averageMarks, null);
  assert.equal(written.observedDifficulty, null);
});

test("preserves historical question snapshots when bank question changes after attempt start", () => {
  const historicalSnapshot = makeBaseSnapshot();
  // Edited assigned question (different prompt, different answer key, different difficulty!)
  const editedAssigned: AssignedQuestionInput[] = [
    {
      id: Q.single,
      type: "SINGLE_CHOICE",
      prompt: "EDITED prompt that must not overwrite historical attempt",
      category: "Edited Category",
      difficulty: "HARD",
      marks: 10,
      position: 0,
      options: [
        { id: OPT.sA, text: "Changed text A" },
        { id: OPT.sB, text: "Changed text B" },
      ],
      markingRules: { correctOptionId: OPT.sB },
    },
  ];

  const report = aggregateExaminationQuestionAnalytics({
    examination: EXAM_META,
    enrolledCount: 1,
    inProgressAttemptCount: 0,
    attempts: [
      {
        status: "SUBMITTED",
        snapshot: historicalSnapshot,
        answers: new Map([[Q.single, { kind: "single", optionId: OPT.sA }]]),
        evaluationStatus: "FINALIZED",
        manualMarksByQuestion: new Map(),
      },
    ],
    assignedQuestions: editedAssigned,
  });

  const single = report.questions.find((q) => q.questionId === Q.single)!;
  assert.equal(single.prompt, "Binary search worst-case complexity?");
  assert.equal(single.marks, 2);
  assert.equal(single.category, "Complexity");
  assert.equal(single.configuredDifficulty, "EASY");
  assert.equal(single.correctCount, 1); // Graded against historical key OPT.sA, NOT edited OPT.sB!
  assert.equal(single.isHistoricalSnapshot, true);
  assert.notEqual(
    single.snapshotKey,
    computeQuestionSnapshotKey(editedAssigned[0]),
  );
});

test("filters and sorts questions while placing null metrics after populated metrics", () => {
  const snapshot = makeBaseSnapshot();
  const attempts: AnalyticsAttemptInput[] = Array.from({ length: 5 }, (_, i) => ({
    status: "SUBMITTED" as const,
    snapshot,
    answers: new Map([
      [
        Q.single,
        { kind: "single" as const, optionId: i < 4 ? OPT.sA : OPT.sB },
      ],
      [
        Q.multi,
        {
          kind: "multiple" as const,
          optionIds: i < 2 ? [OPT.mA, OPT.mB] : [OPT.mC],
        },
      ],
      [Q.written, { kind: "written" as const, text: "Response" }],
    ]),
    evaluationStatus: "FINALIZED" as const,
    manualMarksByQuestion: new Map([[Q.written, 5]]),
  }));

  const full = aggregateExaminationQuestionAnalytics({
    examination: EXAM_META,
    enrolledCount: 5,
    inProgressAttemptCount: 0,
    attempts,
    assignedQuestions: makeAssignedQuestions(),
  });

  // Filter uncategorized
  const uncategorized = filterAndSortQuestionAnalytics(full.questions, {
    category: UNCATEGORIZED_FILTER_VALUE,
  });
  assert.deepEqual(
    uncategorized.map((q) => q.questionId),
    [Q.written],
  );

  // Filter by configured difficulty HARD
  const hardOnly = filterAndSortQuestionAnalytics(full.questions, {
    difficulty: "HARD",
  });
  assert.deepEqual(
    hardOnly.map((q) => q.questionId),
    [Q.multi],
  );

  // Sort by correctRate asc -> Q.multi (40%) < Q.single (80%), then null-metric questions (written, noData) LAST!
  const sortedAsc = filterAndSortQuestionAnalytics(full.questions, {
    sortBy: "correctRate",
    sortDir: "asc",
  });
  assert.deepEqual(
    sortedAsc.map((q) => q.questionId),
    [Q.multi, Q.single, Q.written, Q.noData],
  );

  // Sort by observedDifficulty desc -> single (0.8) > written (0.5) > multi (0.4), noData (null) LAST!
  const sortedDiffDesc = filterAndSortQuestionAnalytics(full.questions, {
    sortBy: "observedDifficulty",
    sortDir: "desc",
  });
  assert.deepEqual(
    sortedDiffDesc.map((q) => q.questionId),
    [Q.single, Q.written, Q.multi, Q.noData],
  );
});

test("builds contiguous non-overlapping written score buckets for both small and large mark scales", () => {
  const small = buildWrittenScoreDistribution([0, 2, 2, 5], 5);
  assert.equal(small.length, 6);
  assert.equal(
    small.reduce((sum, b) => sum + b.count, 0),
    4,
  );

  const large = buildWrittenScoreDistribution([0, 5, 12, 19, 25], 25);
  assert.equal(large.length, 5);
  assert.equal(large[0].minMarks, 0);
  assert.equal(large[large.length - 1].maxMarks, 25);
  assert.equal(
    large.reduce((sum, b) => sum + b.count, 0),
    5,
  );
});

test("aggregates 500 attempts across 20 questions accurately and quickly", () => {
  const questions = Array.from({ length: 20 }, (_, i) => {
    const qId = `00000000-0000-4000-8000-000000001${String(i).padStart(3, "0")}`;
    const oA = `00000000-0000-4000-8000-000000002${String(i).padStart(3, "0")}`;
    const oB = `00000000-0000-4000-8000-000000003${String(i).padStart(3, "0")}`;
    return {
      id: qId,
      type: "SINGLE_CHOICE" as const,
      prompt: `Question ${i + 1}`,
      marks: 2,
      position: i,
      canonicalPosition: i,
      category: `Topic ${i % 4}`,
      difficulty: (["EASY", "MEDIUM", "HARD"] as const)[i % 3],
      options: [
        { id: oA, text: "Correct" },
        { id: oB, text: "Distractor" },
      ],
      markingRules: { correctOptionId: oA },
    };
  });

  const snapshot: AttemptSnapshot = {
    examTitle: "Large Scale Exam",
    instructions: "",
    questions,
  };

  const attempts: AnalyticsAttemptInput[] = Array.from(
    { length: 500 },
    (_, attemptIndex) => ({
      status: attemptIndex % 5 === 0 ? ("EXPIRED" as const) : ("SUBMITTED" as const),
      snapshot,
      answers: new Map(
        questions.map((q, qIdx) => {
          if ((attemptIndex + qIdx) % 10 === 0) return [q.id, null];
          const chooseCorrect = (attemptIndex + qIdx) % 2 === 0;
          return [
            q.id,
            {
              kind: "single" as const,
              optionId: chooseCorrect ? q.options[0].id : q.options[1].id,
            },
          ];
        }),
      ),
      evaluationStatus: "FINALIZED" as const,
      manualMarksByQuestion: new Map(),
    }),
  );

  const startedAt = performance.now();
  const report = aggregateExaminationQuestionAnalytics({
    examination: EXAM_META,
    enrolledCount: 520,
    inProgressAttemptCount: 5,
    attempts,
    assignedQuestions: questions.map((q) => ({
      ...q,
      category: q.category ?? "",
      difficulty: q.difficulty ?? "MEDIUM",
    })),
  });
  const elapsedMs = performance.now() - startedAt;

  assert.equal(report.overview.eligibleAttemptCount, 500);
  assert.equal(report.overview.totalQuestions, 20);
  assert.equal(report.questions[0].eligibleCount, 500);
  assert.equal(
    (report.questions[0].correctCount ?? 0) +
      (report.questions[0].incorrectCount ?? 0) +
      report.questions[0].unansweredCount,
    500,
  );
  assert.ok(elapsedMs < 1000, `Expected <1000ms aggregation, took ${elapsedMs.toFixed(1)}ms`);
});
