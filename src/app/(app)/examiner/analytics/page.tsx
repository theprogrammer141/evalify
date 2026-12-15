import { AppShell } from "@/components/app-shell";
import { QuestionAnalyticsWorkspace } from "@/components/examinations/question-analytics-workspace";
import { requirePageRole } from "@/lib/auth/authorization";
import {
  getExaminerExaminationAnalytics,
  listExaminerAnalyticsExaminations,
} from "@/lib/analytics/service";

export const instant = false;

type QueryValue = string | string[];

type PageProps = {
  searchParams: Promise<{
    examinationId?: QueryValue;
    question?: QueryValue;
  }>;
};

function firstQueryValue(value?: QueryValue): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed || null;
  }
  if (Array.isArray(value)) {
    for (const entry of value) {
      if (typeof entry === "string" && entry.trim()) {
        return entry.trim();
      }
    }
  }
  return null;
}

export default async function ExaminerAnalyticsPage({
  searchParams,
}: PageProps) {
  const user = await requirePageRole("EXAMINER");
  const [examinations, query] = await Promise.all([
    listExaminerAnalyticsExaminations(user.id),
    searchParams,
  ]);

  const requestedExamId = firstQueryValue(query.examinationId);
  const selectedExamination =
    examinations.find((exam) => exam.id === requestedExamId) ??
    examinations.find((exam) => exam.eligibleAttemptCount > 0) ??
    examinations[0] ??
    null;

  const initialAnalytics = selectedExamination
    ? await getExaminerExaminationAnalytics(user.id, selectedExamination.id)
    : null;

  const requestedQuestion = firstQueryValue(query.question);
  const initialQuestionKey =
    requestedQuestion &&
    initialAnalytics?.questions.some(
      (item) =>
        item.snapshotKey === requestedQuestion ||
        item.questionId === requestedQuestion,
    )
      ? requestedQuestion
      : null;

  return (
    <AppShell user={user}>
      <QuestionAnalyticsWorkspace
        examinations={examinations}
        initialAnalytics={initialAnalytics}
        initialQuestionKey={initialQuestionKey}
        key={selectedExamination?.id ?? "empty"}
        selectedExaminationId={selectedExamination?.id ?? null}
      />
    </AppShell>
  );
}
