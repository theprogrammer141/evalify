import type {
  AttemptAnswerValue,
  AttemptSnapshot,
  QuestionDifficulty,
  QuestionOption,
  QuestionType,
} from "@/lib/attempts/types";
import type { EvaluationStatus } from "@/lib/db/schema";

export const MIN_SAMPLE_THRESHOLD = 5;

export type QuestionDataStatus =
  | "NO_DATA"
  | "PENDING_GRADING"
  | "LIMITED_DATA"
  | "SUFFICIENT";

export type ObservedDifficultyBand = "EASIER" | "MODERATE" | "HARDER";

export type QuestionAnalyticsSortBy =
  | "questionNumber"
  | "correctRate"
  | "incorrectRate"
  | "unansweredRate"
  | "averageMarks"
  | "observedDifficulty";

export type SortDirection = "asc" | "desc";

export type QuestionAnalyticsQuery = {
  type?: QuestionType | "ALL";
  category?: string;
  difficulty?: QuestionDifficulty | "ALL";
  dataStatus?: QuestionDataStatus | "ALL";
  sortBy?: QuestionAnalyticsSortBy;
  sortDir?: SortDirection;
};

export type SingleChoiceOptionDistribution = {
  id: string;
  text: string;
  isCorrect: boolean;
  count: number;
  percentage: number | null;
};

export type MultipleSelectOptionFrequency = {
  id: string;
  text: string;
  inCorrectSet: boolean;
  selectionCount: number;
  selectionPercentage: number | null;
};

export type MultipleSelectIncorrectCombination = {
  key: string;
  optionIds: string[];
  optionLabels: string[];
  count: number;
  percentageOfEligible: number;
  percentageOfIncorrect: number;
};

export type WrittenScoreBucket = {
  label: string;
  minMarks: number;
  maxMarks: number;
  count: number;
  percentageOfGraded: number | null;
};

export type QuestionAnswerDistribution =
  | {
      kind: "SINGLE_CHOICE";
      denominator: number;
      denominatorLabel: string;
      options: SingleChoiceOptionDistribution[];
      unansweredCount: number;
      unansweredPercentage: number | null;
    }
  | {
      kind: "MULTIPLE_SELECT";
      denominator: number;
      denominatorLabel: string;
      correctCount: number;
      correctPercentage: number | null;
      incorrectCount: number;
      incorrectPercentage: number | null;
      unansweredCount: number;
      unansweredPercentage: number | null;
      options: MultipleSelectOptionFrequency[];
      frequentIncorrectSelections: MultipleSelectIncorrectCombination[];
    }
  | {
      kind: "WRITTEN";
      denominator: number;
      gradedDenominator: number;
      denominatorLabel: string;
      gradedCount: number;
      ungradedCount: number;
      pendingGradingCount: number;
      awaitingFinalizationCount: number;
      answeredCount: number;
      unansweredCount: number;
      averageMarks: number | null;
      minAwardedMarks: number | null;
      maxAwardedMarks: number | null;
      scoreDistribution: WrittenScoreBucket[];
    };

export type QuestionAnalyticsItem = {
  snapshotKey: string;
  questionId: string;
  questionNumber: number;
  isHistoricalSnapshot: boolean;
  type: QuestionType;
  prompt: string;
  marks: number;
  category: string;
  configuredDifficulty: QuestionDifficulty | null;
  eligibleCount: number;
  answeredCount: number;
  unansweredCount: number;
  responseRate: number | null;
  unansweredRate: number | null;
  correctCount: number | null;
  incorrectCount: number | null;
  correctRate: number | null;
  incorrectRate: number | null;
  averageMarks: number | null;
  observedDifficulty: number | null;
  observedDifficultyBand: ObservedDifficultyBand | null;
  effectiveSampleSize: number;
  dataStatus: QuestionDataStatus;
  writtenGrading: null | {
    gradedCount: number;
    ungradedCount: number;
    pendingGradingCount: number;
    awaitingFinalizationCount: number;
    minAwardedMarks: number | null;
    maxAwardedMarks: number | null;
  };
  distribution: QuestionAnswerDistribution;
};

export type QuestionHighlightRef = {
  snapshotKey: string;
  questionId: string;
  questionNumber: number;
  prompt: string;
  type: QuestionType;
  eligibleCount: number;
  effectiveSampleSize: number;
  dataStatus: QuestionDataStatus;
  value: number;
  count?: number;
  marks: number;
};

export type ExaminationAnalyticsOverview = {
  enrolledCount: number;
  eligibleAttemptCount: number;
  submittedAttemptCount: number;
  autoSubmittedAttemptCount: number;
  inProgressAttemptCount: number;
  neverStartedCount: number;
  totalQuestions: number;
  questionsWithResponses: number;
  questionsWithoutResponses: number;
  questionsWithLimitedData: number;
  questionsWithPendingGrading: number;
  minimumSampleThreshold: number;
  averageMarksPerQuestion: {
    value: number | null;
    includedQuestionCount: number;
    excludedQuestionCount: number;
    averagePercentageOfMax: number | null;
  };
  highestUnanswered: QuestionHighlightRef[];
  highestIncorrect: QuestionHighlightRef[];
  hardestObserved: QuestionHighlightRef[];
  easiestObserved: QuestionHighlightRef[];
  insufficientSampleForDifficultyRanking: boolean;
};

export type ExaminationAnalyticsMetadata = {
  id: string;
  title: string;
  status: "DRAFT" | "PUBLISHED" | "COMPLETED";
  opensAt: string;
  closesAt: string;
  durationMinutes: number;
  totalMarks: number;
};

export type ExaminationAnalyticsFacets = {
  categories: string[];
  hasUncategorized: boolean;
  types: QuestionType[];
  difficulties: QuestionDifficulty[];
};

export type ExaminationAnalyticsReport = {
  examination: ExaminationAnalyticsMetadata;
  generatedAt: string;
  overview: ExaminationAnalyticsOverview;
  facets: ExaminationAnalyticsFacets;
  appliedFilters: Required<QuestionAnalyticsQuery>;
  totalQuestionCount: number;
  filteredQuestionCount: number;
  questions: QuestionAnalyticsItem[];
};

export type QuestionAnalyticsDetailReport = {
  examination: ExaminationAnalyticsMetadata;
  generatedAt: string;
  minimumSampleThreshold: number;
  eligibleAttemptCount: number;
  question: QuestionAnalyticsItem;
};

export type ExaminerAnalyticsExaminationSummary = {
  id: string;
  title: string;
  status: "DRAFT" | "PUBLISHED" | "COMPLETED";
  opensAt: string;
  closesAt: string;
  questionCount: number;
  eligibleAttemptCount: number;
  enrolledCount: number;
};

export type AnalyticsAttemptInput = {
  status: "IN_PROGRESS" | "SUBMITTED" | "EXPIRED";
  isSandbox?: boolean;
  snapshot: AttemptSnapshot;
  answers: ReadonlyMap<string, AttemptAnswerValue | null>;
  evaluationStatus: EvaluationStatus | null;
  manualMarksByQuestion: ReadonlyMap<string, number | null>;
};

export type AssignedQuestionInput = {
  id: string;
  type: QuestionType;
  prompt: string;
  category: string;
  difficulty: QuestionDifficulty;
  marks: number;
  position: number;
  options: QuestionOption[];
  markingRules: Record<string, unknown>;
};

export type LegacyQuestionMetadata = {
  category: string;
  difficulty: QuestionDifficulty;
};
