import { AppShell } from "@/components/app-shell";
import { BulkImportWorkspace } from "@/components/examinations/bulk-import-workspace";
import { requirePageRole } from "@/lib/auth/authorization";
import { listExaminations } from "@/lib/examinations/service";
import { listExaminerImportHistory } from "@/lib/imports/service";
import type { BulkImportType } from "@/lib/imports/types";

export const instant = false;

type QueryValue = string | string[] | undefined;

type PageProps = {
  searchParams: Promise<{ examinationId?: QueryValue; type?: QueryValue }>;
};

function firstQueryValue(value: QueryValue): string | null {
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

export default async function ExaminerImportsPage({ searchParams }: PageProps) {
  const user = await requirePageRole("EXAMINER");
  const [examinations, history, query] = await Promise.all([
    listExaminations(user.id),
    listExaminerImportHistory(user.id),
    searchParams,
  ]);

  const rawType = firstQueryValue(query.type);
  const initialType: BulkImportType =
    rawType?.toUpperCase() === "CANDIDATES" ? "CANDIDATES" : "QUESTIONS";

  const requestedExamId = firstQueryValue(query.examinationId);
  const matchedExam = requestedExamId
    ? examinations.find((exam) => exam.id === requestedExamId) ?? null
    : null;
  const now = new Date();
  const isMatchedMutable =
    matchedExam !== null &&
    matchedExam.status !== "COMPLETED" &&
    matchedExam.closesAt > now;

  const initialExaminationId = isMatchedMutable ? matchedExam.id : null;
  const unavailableLinkedExamTitle =
    requestedExamId && !isMatchedMutable
      ? (matchedExam?.title ?? "The linked examination")
      : null;

  return (
    <AppShell user={user}>
      <BulkImportWorkspace
        examinations={examinations.map((exam) => ({
          id: exam.id,
          title: exam.title,
          status: exam.status,
          availability: exam.availability,
          closesAt: exam.closesAt.toISOString(),
          questionCount: exam.questionCount,
          candidateCount: exam.candidateCount,
        }))}
        initialExaminationId={initialExaminationId}
        initialHistory={history}
        initialType={initialType}
        unavailableLinkedExamTitle={unavailableLinkedExamTitle}
      />
    </AppShell>
  );
}
