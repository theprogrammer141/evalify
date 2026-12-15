import { z } from "zod";
import type { AttemptSnapshot } from "@/lib/attempts/types";
import { getAutomaticMarks } from "@/lib/evaluations/logic";
import type {
  SandboxAnswersMap,
  SandboxGradingSummary,
  SandboxQuestionReview,
} from "@/lib/sandbox/types";

export const startSandboxSchema = z
  .object({
    reset: z.boolean().optional().default(false),
  })
  .strict();

export function buildSandboxGradingSummary(
  snapshot: AttemptSnapshot,
  answers: SandboxAnswersMap,
): SandboxGradingSummary {
  let autoMarks = 0;
  let autoMaximumMarks = 0;
  let manualMaximumMarks = 0;
  let writtenQuestionCount = 0;

  const questions: SandboxQuestionReview[] = snapshot.questions.map(
    (question) => {
      const entry = answers[question.id];
      const awardedMarks = getAutomaticMarks(question, entry?.answer ?? null);
      const isWritten = question.type === "WRITTEN";

      if (isWritten) {
        manualMaximumMarks += question.marks;
        writtenQuestionCount += 1;
      } else {
        autoMaximumMarks += question.marks;
        autoMarks += awardedMarks ?? 0;
      }

      const correctIds =
        question.type === "SINGLE_CHOICE" &&
        typeof question.markingRules.correctOptionId === "string"
          ? [question.markingRules.correctOptionId]
          : question.type === "MULTIPLE_SELECT" &&
              Array.isArray(question.markingRules.correctOptionIds)
            ? question.markingRules.correctOptionIds.filter(
                (id): id is string => typeof id === "string",
              )
            : [];

      const correctOptionTexts = question.options
        .filter((option) => correctIds.includes(option.id))
        .map((option) => option.text);

      const rubric =
        typeof question.markingRules.rubric === "string"
          ? question.markingRules.rubric
          : "";

      return {
        questionId: question.id,
        type: question.type,
        prompt: question.prompt,
        marks: question.marks,
        source: isWritten ? "MANUAL" : "AUTO",
        awardedMarks,
        correctOptionTexts,
        rubric,
      };
    },
  );

  return {
    autoMarks,
    autoMaximumMarks,
    manualMaximumMarks,
    totalMaximumMarks: autoMaximumMarks + manualMaximumMarks,
    writtenQuestionCount,
    questions,
  };
}
