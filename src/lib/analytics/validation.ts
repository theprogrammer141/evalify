import { z } from "zod";
import type { QuestionAnalyticsQuery } from "@/lib/analytics/types";

export const UNCATEGORIZED_FILTER_VALUE = "__UNCATEGORIZED__";

export const questionAnalyticsQuerySchema = z.object({
  type: z
    .enum(["ALL", "SINGLE_CHOICE", "MULTIPLE_SELECT", "WRITTEN"])
    .default("ALL"),
  category: z.string().max(120).default("ALL"),
  difficulty: z.enum(["ALL", "EASY", "MEDIUM", "HARD"]).default("ALL"),
  dataStatus: z
    .enum(["ALL", "SUFFICIENT", "LIMITED_DATA", "PENDING_GRADING", "NO_DATA"])
    .default("ALL"),
  sortBy: z
    .enum([
      "questionNumber",
      "correctRate",
      "incorrectRate",
      "unansweredRate",
      "averageMarks",
      "observedDifficulty",
    ])
    .default("questionNumber"),
  sortDir: z.enum(["asc", "desc"]).default("asc"),
});

export const examinationIdParamSchema = z.uuid();

export const questionKeyParamSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[a-zA-Z0-9_-]+$/);

export function parseQuestionAnalyticsSearchParams(
  searchParams: URLSearchParams,
): { success: true; data: Required<QuestionAnalyticsQuery> } | { success: false } {
  const raw: Record<string, string | undefined> = {};
  const keys = [
    "type",
    "category",
    "difficulty",
    "dataStatus",
    "sortBy",
    "sortDir",
  ] as const;

  for (const key of keys) {
    const value = searchParams.get(key);
    if (value !== null && value.trim() !== "") {
      raw[key] = value.trim();
    }
  }

  const parsed = questionAnalyticsQuerySchema.safeParse(raw);
  if (!parsed.success) {
    return { success: false };
  }
  return { success: true, data: parsed.data };
}

export function normalizeQuestionAnalyticsQuery(
  query?: QuestionAnalyticsQuery,
): Required<QuestionAnalyticsQuery> {
  return questionAnalyticsQuerySchema.parse({
    type: query?.type ?? "ALL",
    category: query?.category ?? "ALL",
    difficulty: query?.difficulty ?? "ALL",
    dataStatus: query?.dataStatus ?? "ALL",
    sortBy: query?.sortBy ?? "questionNumber",
    sortDir: query?.sortDir ?? "asc",
  });
}
