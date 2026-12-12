import { AppShell } from "@/components/app-shell";
import { BulkImportWorkspace } from "@/components/examinations/bulk-import-workspace";
import { requirePageRole } from "@/lib/auth/authorization";
import { listExaminations } from "@/lib/examinations/service";
import { listExaminerImportHistory } from "@/lib/imports/service";
import type { BulkImportType } from "@/lib/imports/types";

export const instant = false;

type PageProps = {
  searchParams: Promise<{ examinationId?: string; type?: string }>;
};

export default async function ExaminerImportsPage({ searchParams }: PageProps) {
  const user = await requirePageRole("EXAMINER");
  const [examinations, history, query] = await Promise.all([
    listExaminations(user.id),
    listExaminerImportHistory(user.id),
    searchParams,
  ]);

  const initialType: BulkImportType =
    query.type?.toUpperCase() === "CANDIDATES" ? "CANDIDATES" : "QUESTIONS";
  const initialExaminationId =
    query.examinationId &&
    examinations.some((exam) => exam.id === query.examinationId)
      ? query.examinationId
      : null;

  return (
    <AppShell user={user}>
      <BulkImportWorkspace
        examinations={examinations.map((exam) => ({
          id: exam.id,
          title: exam.title,
          status: exam.status,
          availability: exam.availability,
          questionCount: exam.questionCount,
          candidateCount: exam.candidateCount,
        }))}
        initialExaminationId={initialExaminationId}
        initialHistory={history}
        initialType={initialType}
      />
    </AppShell>
  );
}
