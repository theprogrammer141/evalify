import type { AttemptAnswerValue } from "@/lib/attempts/types";
import type { AttemptStatus } from "@/lib/db/schema";

type PersistedAnswer = {
  questionId: string;
  answer: AttemptAnswerValue | null;
  markedForReview: boolean;
};

function isAnswered(answer: AttemptAnswerValue | null | undefined): boolean {
  if (!answer) return false;
  if (answer.kind === "single") return answer.optionId.length > 0;
  if (answer.kind === "multiple") return answer.optionIds.length > 0;
  return answer.text.trim().length > 0;
}

export function getQuestionProgress(
  questionIds: string[],
  answers: PersistedAnswer[],
) {
  const answerByQuestion = new Map(
    answers.map((answer) => [answer.questionId, answer]),
  );
  const answeredCount = questionIds.filter((questionId) =>
    isAnswered(answerByQuestion.get(questionId)?.answer),
  ).length;

  return {
    questionCount: questionIds.length,
    answeredCount,
    unansweredCount: questionIds.length - answeredCount,
    reviewCount: questionIds.filter(
      (questionId) => answerByQuestion.get(questionId)?.markedForReview,
    ).length,
  };
}

export function getAttemptStatusCounts(
  statuses: (AttemptStatus | "NOT_STARTED")[],
) {
  return {
    enrolled: statuses.length,
    started: statuses.filter((status) => status !== "NOT_STARTED").length,
    submitted: statuses.filter((status) => status === "SUBMITTED").length,
    expired: statuses.filter((status) => status === "EXPIRED").length,
    notStarted: statuses.filter((status) => status === "NOT_STARTED").length,
    inProgress: statuses.filter((status) => status === "IN_PROGRESS").length,
  };
}
