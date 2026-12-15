import type {
  AttemptAnswerValue,
  CandidateQuestion,
} from "@/lib/attempts/types";

export type SandboxAnswerEntry = {
  answer: AttemptAnswerValue | null;
  markedForReview: boolean;
  revision: number;
};

export type SandboxAnswersMap = Record<string, SandboxAnswerEntry>;

export type SandboxQuestionReview = {
  questionId: string;
  type: "SINGLE_CHOICE" | "MULTIPLE_SELECT" | "WRITTEN";
  prompt: string;
  marks: number;
  source: "AUTO" | "MANUAL";
  awardedMarks: number | null;
  correctOptionTexts: string[];
  rubric: string;
};

export type SandboxGradingSummary = {
  autoMarks: number;
  autoMaximumMarks: number;
  manualMaximumMarks: number;
  totalMaximumMarks: number;
  writtenQuestionCount: number;
  questions: SandboxQuestionReview[];
};

export type SandboxAttemptView = {
  id: string;
  examinationId: string;
  isSandbox: true;
  status: "IN_PROGRESS" | "SUBMITTED" | "EXPIRED";
  examTitle: string;
  instructions: string;
  startedAt: string;
  expiresAt: string;
  finalizedAt: string | null;
  serverNow: string;
  questions: CandidateQuestion[];
  gradingSummary: SandboxGradingSummary | null;
};
