import { createHash } from "node:crypto";
import type {
  AttemptAnswerValue,
  AttemptSnapshotQuestion,
  QuestionDifficulty,
  QuestionOption,
  QuestionType,
} from "@/lib/attempts/types";
import { getAutomaticMarks } from "@/lib/evaluations/logic";
import {
  MIN_SAMPLE_THRESHOLD,
  type AnalyticsAttemptInput,
  type AssignedQuestionInput,
  type ExaminationAnalyticsFacets,
  type ExaminationAnalyticsMetadata,
  type ExaminationAnalyticsOverview,
  type ExaminationAnalyticsReport,
  type LegacyQuestionMetadata,
  type MultipleSelectIncorrectCombination,
  type ObservedDifficultyBand,
  type QuestionAnalyticsItem,
  type QuestionAnalyticsQuery,
  type QuestionAnswerDistribution,
  type QuestionDataStatus,
  type QuestionHighlightRef,
  type WrittenScoreBucket,
} from "@/lib/analytics/types";
import {
  normalizeQuestionAnalyticsQuery,
  UNCATEGORIZED_FILTER_VALUE,
} from "@/lib/analytics/validation";

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function percentage(numerator: number, denominator: number): number | null {
  if (denominator <= 0) return null;
  return round1((numerator / denominator) * 100);
}

export function isResponseUnanswered(
  answer: AttemptAnswerValue | null | undefined,
): boolean {
  if (answer === null || answer === undefined) return true;
  if (answer.kind === "multiple") return answer.optionIds.length === 0;
  if (answer.kind === "written") return answer.text.trim().length === 0;
  return false;
}

export function isEligibleAnalyticsAttempt(
  attempt: Pick<AnalyticsAttemptInput, "status" | "isSandbox">,
): boolean {
  if (attempt.isSandbox === true) return false;
  return attempt.status === "SUBMITTED" || attempt.status === "EXPIRED";
}

function canonicalMarkingRules(
  type: QuestionType,
  markingRules: Record<string, unknown>,
) {
  if (type === "SINGLE_CHOICE") {
    return {
      correctOptionId:
        typeof markingRules.correctOptionId === "string"
          ? markingRules.correctOptionId
          : null,
    };
  }
  if (type === "MULTIPLE_SELECT") {
    const rawIds = Array.isArray(markingRules.correctOptionIds)
      ? markingRules.correctOptionIds.filter(
          (id): id is string => typeof id === "string",
        )
      : [];
    return {
      correctOptionIds: [...new Set(rawIds)].sort(),
    };
  }
  return {
    rubric: typeof markingRules.rubric === "string" ? markingRules.rubric : "",
  };
}

export function computeQuestionSnapshotKey(question: {
  id: string;
  type: QuestionType;
  marks: number;
  prompt: string;
  options: QuestionOption[];
  markingRules: Record<string, unknown>;
}): string {
  const canonicalPayload = JSON.stringify({
    id: question.id,
    type: question.type,
    marks: question.marks,
    prompt: question.prompt,
    options: [...question.options]
      .map((option) => ({ id: option.id, text: option.text }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    markingRules: canonicalMarkingRules(question.type, question.markingRules),
  });
  const digest = createHash("sha256")
    .update(canonicalPayload)
    .digest("hex")
    .slice(0, 12);
  return `${question.id}_${digest}`;
}

export function classifyObservedDifficulty(
  observedDifficulty: number | null,
  effectiveSampleSize: number,
): ObservedDifficultyBand | null {
  if (
    observedDifficulty === null ||
    effectiveSampleSize < MIN_SAMPLE_THRESHOLD
  ) {
    return null;
  }
  if (observedDifficulty >= 0.75) return "EASIER";
  if (observedDifficulty >= 0.4) return "MODERATE";
  return "HARDER";
}

export function buildWrittenScoreDistribution(
  awardedMarks: number[],
  maxMarks: number,
): WrittenScoreBucket[] {
  const gradedCount = awardedMarks.length;

  if (maxMarks <= 10) {
    return Array.from({ length: maxMarks + 1 }, (_, score) => {
      const count = awardedMarks.filter((value) => value === score).length;
      return {
        label: `${score} / ${maxMarks}`,
        minMarks: score,
        maxMarks: score,
        count,
        percentageOfGraded: percentage(count, gradedCount),
      };
    });
  }

  const bucketCount = 5;
  const totalValues = maxMarks + 1;
  const buckets: WrittenScoreBucket[] = [];
  let cursor = 0;

  for (let index = 0; index < bucketCount; index += 1) {
    const remainingBuckets = bucketCount - index;
    const remainingValues = totalValues - cursor;
    const width = Math.ceil(remainingValues / remainingBuckets);
    const minMarks = cursor;
    const maxBucketMarks = Math.min(maxMarks, cursor + width - 1);
    cursor = maxBucketMarks + 1;

    const count = awardedMarks.filter(
      (value) => value >= minMarks && value <= maxBucketMarks,
    ).length;

    buckets.push({
      label:
        minMarks === maxBucketMarks
          ? `${minMarks}`
          : `${minMarks}–${maxBucketMarks}`,
      minMarks,
      maxMarks: maxBucketMarks,
      count,
      percentageOfGraded: percentage(count, gradedCount),
    });
  }

  return buckets;
}

type QuestionAccumulator = {
  snapshotKey: string;
  questionId: string;
  sortPosition: number;
  isHistoricalSnapshot: boolean;
  type: QuestionType;
  prompt: string;
  marks: number;
  category: string;
  configuredDifficulty: QuestionDifficulty | null;
  options: QuestionOption[];
  markingRules: Record<string, unknown>;
  eligibleCount: number;
  answeredCount: number;
  unansweredCount: number;
  correctCount: number;
  incorrectCount: number;
  optionSelectionCounts: Map<string, number>;
  incorrectSelections: Map<
    string,
    { optionIds: string[]; optionLabels: string[]; count: number }
  >;
  writtenAwardedMarks: number[];
  pendingGradingCount: number;
  awaitingFinalizationCount: number;
};

function createAccumulator(input: {
  snapshotKey: string;
  questionId: string;
  sortPosition: number;
  isHistoricalSnapshot: boolean;
  type: QuestionType;
  prompt: string;
  marks: number;
  category: string;
  configuredDifficulty: QuestionDifficulty | null;
  options: QuestionOption[];
  markingRules: Record<string, unknown>;
}): QuestionAccumulator {
  return {
    ...input,
    eligibleCount: 0,
    answeredCount: 0,
    unansweredCount: 0,
    correctCount: 0,
    incorrectCount: 0,
    optionSelectionCounts: new Map<string, number>(),
    incorrectSelections: new Map(),
    writtenAwardedMarks: [],
    pendingGradingCount: 0,
    awaitingFinalizationCount: 0,
  };
}

function resolveCorrectOptionSet(
  type: QuestionType,
  markingRules: Record<string, unknown>,
): Set<string> {
  if (type === "SINGLE_CHOICE") {
    return typeof markingRules.correctOptionId === "string"
      ? new Set([markingRules.correctOptionId])
      : new Set();
  }
  if (type === "MULTIPLE_SELECT" && Array.isArray(markingRules.correctOptionIds)) {
    return new Set(
      markingRules.correctOptionIds.filter(
        (id): id is string => typeof id === "string",
      ),
    );
  }
  return new Set();
}

function finalizeQuestionAccumulator(
  acc: QuestionAccumulator,
  questionNumber: number,
): QuestionAnalyticsItem {
  const eligibleCount = acc.eligibleCount;
  const answeredCount = acc.answeredCount;
  const unansweredCount = acc.unansweredCount;
  const responseRate = percentage(answeredCount, eligibleCount);
  const unansweredRate = percentage(unansweredCount, eligibleCount);
  const correctSet = resolveCorrectOptionSet(acc.type, acc.markingRules);
  const denominatorLabel =
    eligibleCount === 1
      ? "1 eligible attempt"
      : `${eligibleCount} eligible attempts`;

  if (acc.type === "WRITTEN") {
    const gradedCount = acc.writtenAwardedMarks.length;
    const ungradedCount = eligibleCount - gradedCount;
    const sumMarks = acc.writtenAwardedMarks.reduce(
      (total, value) => total + value,
      0,
    );
    const averageMarks =
      gradedCount > 0 ? round2(sumMarks / gradedCount) : null;
    const observedDifficulty =
      gradedCount > 0 ? round3(sumMarks / (gradedCount * acc.marks)) : null;
    const minAwardedMarks =
      gradedCount > 0 ? Math.min(...acc.writtenAwardedMarks) : null;
    const maxAwardedMarks =
      gradedCount > 0 ? Math.max(...acc.writtenAwardedMarks) : null;
    const effectiveSampleSize = gradedCount;

    const dataStatus: QuestionDataStatus =
      eligibleCount === 0
        ? "NO_DATA"
        : gradedCount === 0
          ? "PENDING_GRADING"
          : effectiveSampleSize < MIN_SAMPLE_THRESHOLD
            ? "LIMITED_DATA"
            : "SUFFICIENT";

    const distribution: QuestionAnswerDistribution = {
      kind: "WRITTEN",
      denominator: eligibleCount,
      gradedDenominator: gradedCount,
      denominatorLabel:
        gradedCount === 1
          ? "1 finalized graded response"
          : `${gradedCount} finalized graded responses`,
      gradedCount,
      ungradedCount,
      pendingGradingCount: acc.pendingGradingCount,
      awaitingFinalizationCount: acc.awaitingFinalizationCount,
      answeredCount,
      unansweredCount,
      averageMarks,
      minAwardedMarks,
      maxAwardedMarks,
      scoreDistribution: buildWrittenScoreDistribution(
        acc.writtenAwardedMarks,
        acc.marks,
      ),
    };

    return {
      snapshotKey: acc.snapshotKey,
      questionId: acc.questionId,
      questionNumber,
      isHistoricalSnapshot: acc.isHistoricalSnapshot,
      type: acc.type,
      prompt: acc.prompt,
      marks: acc.marks,
      category: acc.category,
      configuredDifficulty: acc.configuredDifficulty,
      eligibleCount,
      answeredCount,
      unansweredCount,
      responseRate,
      unansweredRate,
      correctCount: null,
      incorrectCount: null,
      correctRate: null,
      incorrectRate: null,
      averageMarks,
      observedDifficulty,
      observedDifficultyBand: classifyObservedDifficulty(
        observedDifficulty,
        effectiveSampleSize,
      ),
      effectiveSampleSize,
      dataStatus,
      writtenGrading: {
        gradedCount,
        ungradedCount,
        pendingGradingCount: acc.pendingGradingCount,
        awaitingFinalizationCount: acc.awaitingFinalizationCount,
        minAwardedMarks,
        maxAwardedMarks,
      },
      distribution,
    };
  }

  const correctCount = acc.correctCount;
  const incorrectCount = acc.incorrectCount;
  const correctRate = percentage(correctCount, eligibleCount);
  const incorrectRate = percentage(incorrectCount, eligibleCount);
  const observedDifficulty =
    eligibleCount > 0 ? round3(correctCount / eligibleCount) : null;
  const averageMarks =
    eligibleCount > 0 ? round2((correctCount * acc.marks) / eligibleCount) : null;
  const effectiveSampleSize = eligibleCount;

  const dataStatus: QuestionDataStatus =
    eligibleCount === 0
      ? "NO_DATA"
      : effectiveSampleSize < MIN_SAMPLE_THRESHOLD
        ? "LIMITED_DATA"
        : "SUFFICIENT";

  const distribution: QuestionAnswerDistribution =
    acc.type === "SINGLE_CHOICE"
      ? {
          kind: "SINGLE_CHOICE",
          denominator: eligibleCount,
          denominatorLabel,
          options: acc.options.map((option) => {
            const count = acc.optionSelectionCounts.get(option.id) ?? 0;
            return {
              id: option.id,
              text: option.text,
              isCorrect: correctSet.has(option.id),
              count,
              percentage: percentage(count, eligibleCount),
            };
          }),
          unansweredCount,
          unansweredPercentage: unansweredRate,
        }
      : {
          kind: "MULTIPLE_SELECT",
          denominator: eligibleCount,
          denominatorLabel,
          correctCount,
          correctPercentage: correctRate,
          incorrectCount,
          incorrectPercentage: incorrectRate,
          unansweredCount,
          unansweredPercentage: unansweredRate,
          options: acc.options.map((option) => {
            const selectionCount = acc.optionSelectionCounts.get(option.id) ?? 0;
            return {
              id: option.id,
              text: option.text,
              inCorrectSet: correctSet.has(option.id),
              selectionCount,
              selectionPercentage: percentage(selectionCount, eligibleCount),
            };
          }),
          frequentIncorrectSelections: [...acc.incorrectSelections.entries()]
            .map(([key, entry]): MultipleSelectIncorrectCombination => ({
              key,
              optionIds: entry.optionIds,
              optionLabels: entry.optionLabels,
              count: entry.count,
              percentageOfEligible:
                eligibleCount > 0
                  ? round1((entry.count / eligibleCount) * 100)
                  : 0,
              percentageOfIncorrect:
                incorrectCount > 0
                  ? round1((entry.count / incorrectCount) * 100)
                  : 0,
            }))
            .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key))
            .slice(0, 5),
        };

  return {
    snapshotKey: acc.snapshotKey,
    questionId: acc.questionId,
    questionNumber,
    isHistoricalSnapshot: acc.isHistoricalSnapshot,
    type: acc.type,
    prompt: acc.prompt,
    marks: acc.marks,
    category: acc.category,
    configuredDifficulty: acc.configuredDifficulty,
    eligibleCount,
    answeredCount,
    unansweredCount,
    responseRate,
    unansweredRate,
    correctCount,
    incorrectCount,
    correctRate,
    incorrectRate,
    averageMarks,
    observedDifficulty,
    observedDifficultyBand: classifyObservedDifficulty(
      observedDifficulty,
      effectiveSampleSize,
    ),
    effectiveSampleSize,
    dataStatus,
    writtenGrading: null,
    distribution,
  };
}

function toHighlightRef(
  question: QuestionAnalyticsItem,
  value: number,
  count?: number,
): QuestionHighlightRef {
  return {
    snapshotKey: question.snapshotKey,
    questionId: question.questionId,
    questionNumber: question.questionNumber,
    prompt: question.prompt,
    type: question.type,
    eligibleCount: question.eligibleCount,
    effectiveSampleSize: question.effectiveSampleSize,
    dataStatus: question.dataStatus,
    value,
    count,
    marks: question.marks,
  };
}

function buildOverview(input: {
  enrolledCount: number;
  eligibleAttempts: AnalyticsAttemptInput[];
  inProgressAttemptCount: number;
  questions: QuestionAnalyticsItem[];
}): ExaminationAnalyticsOverview {
  const submittedAttemptCount = input.eligibleAttempts.filter(
    (attempt) => attempt.status === "SUBMITTED",
  ).length;
  const autoSubmittedAttemptCount = input.eligibleAttempts.filter(
    (attempt) => attempt.status === "EXPIRED",
  ).length;
  const eligibleAttemptCount = input.eligibleAttempts.length;
  const startedTotal = eligibleAttemptCount + input.inProgressAttemptCount;
  const neverStartedCount = Math.max(0, input.enrolledCount - startedTotal);

  const questionsWithResponses = input.questions.filter(
    (question) => question.eligibleCount > 0,
  ).length;
  const questionsWithoutResponses =
    input.questions.length - questionsWithResponses;
  const questionsWithLimitedData = input.questions.filter(
    (question) => question.dataStatus === "LIMITED_DATA",
  ).length;
  const questionsWithPendingGrading = input.questions.filter(
    (question) =>
      question.type === "WRITTEN" &&
      (question.writtenGrading?.ungradedCount ?? 0) > 0,
  ).length;

  const questionsWithAverageMarks = input.questions.filter(
    (question): question is QuestionAnalyticsItem & { averageMarks: number } =>
      question.averageMarks !== null,
  );
  const averageMarksValue =
    questionsWithAverageMarks.length > 0
      ? round2(
          questionsWithAverageMarks.reduce(
            (sum, question) => sum + question.averageMarks,
            0,
          ) / questionsWithAverageMarks.length,
        )
      : null;
  const averagePercentageOfMax =
    questionsWithAverageMarks.length > 0
      ? round1(
          (questionsWithAverageMarks.reduce(
            (sum, question) => sum + question.averageMarks / question.marks,
            0,
          ) /
            questionsWithAverageMarks.length) *
            100,
        )
      : null;

  const highestUnanswered = input.questions
    .filter(
      (question): question is QuestionAnalyticsItem & { unansweredRate: number } =>
        question.eligibleCount > 0 &&
        question.unansweredCount > 0 &&
        question.unansweredRate !== null,
    )
    .sort(
      (a, b) =>
        b.unansweredRate - a.unansweredRate ||
        b.unansweredCount - a.unansweredCount ||
        a.questionNumber - b.questionNumber,
    )
    .slice(0, 3)
    .map((question) =>
      toHighlightRef(question, question.unansweredRate, question.unansweredCount),
    );

  const highestIncorrect = input.questions
    .filter(
      (
        question,
      ): question is QuestionAnalyticsItem & {
        incorrectRate: number;
        incorrectCount: number;
      } =>
        question.type !== "WRITTEN" &&
        question.eligibleCount > 0 &&
        (question.incorrectCount ?? 0) > 0 &&
        question.incorrectRate !== null,
    )
    .sort(
      (a, b) =>
        b.incorrectRate - a.incorrectRate ||
        b.incorrectCount - a.incorrectCount ||
        a.questionNumber - b.questionNumber,
    )
    .slice(0, 3)
    .map((question) =>
      toHighlightRef(question, question.incorrectRate, question.incorrectCount),
    );

  const sufficientDifficultyQuestions = input.questions.filter(
    (
      question,
    ): question is QuestionAnalyticsItem & { observedDifficulty: number } =>
      question.observedDifficulty !== null &&
      question.effectiveSampleSize >= MIN_SAMPLE_THRESHOLD,
  );

  const hardestObserved = [...sufficientDifficultyQuestions]
    .sort(
      (a, b) =>
        a.observedDifficulty - b.observedDifficulty ||
        b.effectiveSampleSize - a.effectiveSampleSize ||
        a.questionNumber - b.questionNumber,
    )
    .slice(0, 3)
    .map((question) => toHighlightRef(question, question.observedDifficulty));

  const easiestObserved = [...sufficientDifficultyQuestions]
    .sort(
      (a, b) =>
        b.observedDifficulty - a.observedDifficulty ||
        b.effectiveSampleSize - a.effectiveSampleSize ||
        a.questionNumber - b.questionNumber,
    )
    .slice(0, 3)
    .map((question) => toHighlightRef(question, question.observedDifficulty));

  return {
    enrolledCount: input.enrolledCount,
    eligibleAttemptCount,
    submittedAttemptCount,
    autoSubmittedAttemptCount,
    inProgressAttemptCount: input.inProgressAttemptCount,
    neverStartedCount,
    totalQuestions: input.questions.length,
    questionsWithResponses,
    questionsWithoutResponses,
    questionsWithLimitedData,
    questionsWithPendingGrading,
    minimumSampleThreshold: MIN_SAMPLE_THRESHOLD,
    averageMarksPerQuestion: {
      value: averageMarksValue,
      includedQuestionCount: questionsWithAverageMarks.length,
      excludedQuestionCount:
        input.questions.length - questionsWithAverageMarks.length,
      averagePercentageOfMax,
    },
    highestUnanswered,
    highestIncorrect,
    hardestObserved,
    easiestObserved,
    insufficientSampleForDifficultyRanking:
      sufficientDifficultyQuestions.length === 0,
  };
}

function buildFacets(questions: QuestionAnalyticsItem[]): ExaminationAnalyticsFacets {
  const categorySet = new Set<string>();
  const typeSet = new Set<QuestionType>();
  const difficultySet = new Set<QuestionDifficulty>();
  let hasUncategorized = false;

  for (const question of questions) {
    const trimmed = question.category.trim();
    if (trimmed) {
      categorySet.add(trimmed);
    } else {
      hasUncategorized = true;
    }
    typeSet.add(question.type);
    if (question.configuredDifficulty) {
      difficultySet.add(question.configuredDifficulty);
    }
  }

  const typeOrder: QuestionType[] = [
    "SINGLE_CHOICE",
    "MULTIPLE_SELECT",
    "WRITTEN",
  ];
  const difficultyOrder: QuestionDifficulty[] = ["EASY", "MEDIUM", "HARD"];

  return {
    categories: [...categorySet].sort((a, b) => a.localeCompare(b)),
    hasUncategorized,
    types: typeOrder.filter((type) => typeSet.has(type)),
    difficulties: difficultyOrder.filter((difficulty) =>
      difficultySet.has(difficulty),
    ),
  };
}

function compareNullableMetric(
  left: number | null,
  right: number | null,
  sortDir: "asc" | "desc",
): number {
  if (left === null && right === null) return 0;
  if (left === null) return 1;
  if (right === null) return -1;
  return sortDir === "asc" ? left - right : right - left;
}

export function filterAndSortQuestionAnalytics(
  questions: QuestionAnalyticsItem[],
  query?: QuestionAnalyticsQuery,
): QuestionAnalyticsItem[] {
  const normalized = normalizeQuestionAnalyticsQuery(query);

  const filtered = questions.filter((question) => {
    if (normalized.type !== "ALL" && question.type !== normalized.type) {
      return false;
    }
    if (normalized.category !== "ALL") {
      const trimmedCategory = question.category.trim();
      if (normalized.category === UNCATEGORIZED_FILTER_VALUE) {
        if (trimmedCategory !== "") return false;
      } else if (
        trimmedCategory.toLowerCase() !== normalized.category.toLowerCase()
      ) {
        return false;
      }
    }
    if (
      normalized.difficulty !== "ALL" &&
      question.configuredDifficulty !== normalized.difficulty
    ) {
      return false;
    }
    if (
      normalized.dataStatus !== "ALL" &&
      question.dataStatus !== normalized.dataStatus
    ) {
      return false;
    }
    return true;
  });

  return [...filtered].sort((a, b) => {
    let comparison = 0;
    switch (normalized.sortBy) {
      case "questionNumber":
        comparison =
          normalized.sortDir === "asc"
            ? a.questionNumber - b.questionNumber
            : b.questionNumber - a.questionNumber;
        break;
      case "correctRate":
        comparison = compareNullableMetric(
          a.correctRate,
          b.correctRate,
          normalized.sortDir,
        );
        break;
      case "incorrectRate":
        comparison = compareNullableMetric(
          a.incorrectRate,
          b.incorrectRate,
          normalized.sortDir,
        );
        break;
      case "unansweredRate":
        comparison = compareNullableMetric(
          a.unansweredRate,
          b.unansweredRate,
          normalized.sortDir,
        );
        break;
      case "averageMarks":
        comparison = compareNullableMetric(
          a.averageMarks,
          b.averageMarks,
          normalized.sortDir,
        );
        break;
      case "observedDifficulty":
        comparison = compareNullableMetric(
          a.observedDifficulty,
          b.observedDifficulty,
          normalized.sortDir,
        );
        break;
    }

    if (comparison !== 0) return comparison;
    if (a.questionNumber !== b.questionNumber) {
      return a.questionNumber - b.questionNumber;
    }
    return a.snapshotKey.localeCompare(b.snapshotKey);
  });
}

export function aggregateExaminationQuestionAnalytics(input: {
  examination: ExaminationAnalyticsMetadata;
  enrolledCount: number;
  inProgressAttemptCount: number;
  attempts: AnalyticsAttemptInput[];
  assignedQuestions: AssignedQuestionInput[];
  legacyQuestionMetadata?: ReadonlyMap<string, LegacyQuestionMetadata>;
  query?: QuestionAnalyticsQuery;
  generatedAt?: string;
}): ExaminationAnalyticsReport {
  const eligibleAttempts = input.attempts.filter(isEligibleAnalyticsAttempt);
  const assignedById = new Map<
    string,
    AssignedQuestionInput & { snapshotKey: string }
  >();
  for (const assigned of input.assignedQuestions) {
    assignedById.set(assigned.id, {
      ...assigned,
      snapshotKey: computeQuestionSnapshotKey(assigned),
    });
  }

  const accumulators = new Map<string, QuestionAccumulator>();

  for (const attempt of eligibleAttempts) {
    for (const snapshotQuestion of attempt.snapshot.questions) {
      const snapshotKey = computeQuestionSnapshotKey(snapshotQuestion);
      const assignedMatch = assignedById.get(snapshotQuestion.id);
      const legacyMetadata = input.legacyQuestionMetadata?.get(
        snapshotQuestion.id,
      );

      let acc = accumulators.get(snapshotKey);
      if (!acc) {
        const isHistoricalSnapshot =
          !assignedMatch || assignedMatch.snapshotKey !== snapshotKey;
        const sortPosition =
          assignedMatch?.position ??
          snapshotQuestion.canonicalPosition ??
          snapshotQuestion.position;
        const category =
          snapshotQuestion.category !== undefined
            ? snapshotQuestion.category
            : (legacyMetadata?.category ?? "");
        const configuredDifficulty =
          snapshotQuestion.difficulty !== undefined
            ? snapshotQuestion.difficulty
            : (legacyMetadata?.difficulty ?? null);
        // Preserve stable option order from the assigned question if available
        // (mitigates visual jitter when randomizeOptions is enabled), else snapshot order.
        const stableOptions =
          assignedMatch && !isHistoricalSnapshot
            ? assignedMatch.options
            : snapshotQuestion.options;

        acc = createAccumulator({
          snapshotKey,
          questionId: snapshotQuestion.id,
          sortPosition,
          isHistoricalSnapshot,
          type: snapshotQuestion.type,
          prompt: snapshotQuestion.prompt,
          marks: snapshotQuestion.marks,
          category,
          configuredDifficulty,
          options: stableOptions,
          markingRules: snapshotQuestion.markingRules,
        });
        accumulators.set(snapshotKey, acc);
      }

      const answer = attempt.answers.get(snapshotQuestion.id) ?? null;
      acc.eligibleCount += 1;

      const unanswered = isResponseUnanswered(answer);
      if (unanswered) {
        acc.unansweredCount += 1;
      } else {
        acc.answeredCount += 1;
      }

      if (snapshotQuestion.type === "WRITTEN") {
        const rawMark =
          attempt.manualMarksByQuestion.get(snapshotQuestion.id) ?? null;
        if (attempt.evaluationStatus === "FINALIZED" && rawMark !== null) {
          acc.writtenAwardedMarks.push(rawMark);
        } else if (rawMark !== null) {
          acc.awaitingFinalizationCount += 1;
        } else {
          acc.pendingGradingCount += 1;
        }
      } else {
        if (!unanswered && answer !== null) {
          const autoMarks = getAutomaticMarks(
            snapshotQuestion as AttemptSnapshotQuestion,
            answer,
          );
          const isCorrect = autoMarks === snapshotQuestion.marks;
          if (isCorrect) {
            acc.correctCount += 1;
          } else {
            acc.incorrectCount += 1;
          }

          if (answer.kind === "single") {
            acc.optionSelectionCounts.set(
              answer.optionId,
              (acc.optionSelectionCounts.get(answer.optionId) ?? 0) + 1,
            );
          } else if (answer.kind === "multiple") {
            const uniqueSelected = [...new Set(answer.optionIds)];
            for (const optionId of uniqueSelected) {
              acc.optionSelectionCounts.set(
                optionId,
                (acc.optionSelectionCounts.get(optionId) ?? 0) + 1,
              );
            }

            if (!isCorrect && uniqueSelected.length > 0) {
              const sortedIds = [...uniqueSelected].sort();
              const comboKey = sortedIds.join("|");
              const existingCombo = acc.incorrectSelections.get(comboKey);
              if (existingCombo) {
                existingCombo.count += 1;
              } else {
                const optionTextById = new Map(
                  acc.options.map((option) => [option.id, option.text]),
                );
                const orderedIds = acc.options
                  .map((option) => option.id)
                  .filter((id) => uniqueSelected.includes(id));
                const finalIds =
                  orderedIds.length === uniqueSelected.length
                    ? orderedIds
                    : sortedIds;
                acc.incorrectSelections.set(comboKey, {
                  optionIds: finalIds,
                  optionLabels: finalIds.map(
                    (id) => optionTextById.get(id) ?? id,
                  ),
                  count: 1,
                });
              }
            }
          }
        }
      }
    }
  }

  // Include currently assigned questions that have zero eligible responses,
  // unless an existing snapshot for that exact questionId already has responses
  // (if the bank question was edited after attempts started, do NOT replace
  // historical snapshot data with unattempted live bank data!).
  const snapshottedQuestionIds = new Set(
    [...accumulators.values()].map((acc) => acc.questionId),
  );
  for (const assigned of assignedById.values()) {
    if (snapshottedQuestionIds.has(assigned.id)) continue;
    accumulators.set(
      assigned.snapshotKey,
      createAccumulator({
        snapshotKey: assigned.snapshotKey,
        questionId: assigned.id,
        sortPosition: assigned.position,
        isHistoricalSnapshot: false,
        type: assigned.type,
        prompt: assigned.prompt,
        marks: assigned.marks,
        category: assigned.category,
        configuredDifficulty: assigned.difficulty,
        options: assigned.options,
        markingRules: assigned.markingRules,
      }),
    );
  }

  const orderedAccumulators = [...accumulators.values()].sort(
    (a, b) =>
      a.sortPosition - b.sortPosition ||
      Number(a.isHistoricalSnapshot) - Number(b.isHistoricalSnapshot) ||
      a.snapshotKey.localeCompare(b.snapshotKey),
  );

  const allQuestions = orderedAccumulators.map((acc, index) =>
    finalizeQuestionAccumulator(acc, index + 1),
  );

  const overview = buildOverview({
    enrolledCount: input.enrolledCount,
    eligibleAttempts,
    inProgressAttemptCount: input.inProgressAttemptCount,
    questions: allQuestions,
  });

  const facets = buildFacets(allQuestions);
  const appliedFilters = normalizeQuestionAnalyticsQuery(input.query);
  const filteredQuestions = filterAndSortQuestionAnalytics(
    allQuestions,
    appliedFilters,
  );

  return {
    examination: input.examination,
    generatedAt: input.generatedAt ?? new Date().toISOString(),
    overview,
    facets,
    appliedFilters,
    totalQuestionCount: allQuestions.length,
    filteredQuestionCount: filteredQuestions.length,
    questions: filteredQuestions,
  };
}
