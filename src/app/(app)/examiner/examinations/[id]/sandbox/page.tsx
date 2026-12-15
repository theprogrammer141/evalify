import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, FlaskConical } from "lucide-react";
import { z } from "zod";
import { AppShell } from "@/components/app-shell";
import { SandboxWorkspace } from "@/components/examinations/sandbox-workspace";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { requirePageRole } from "@/lib/auth/authorization";
import { getExaminerExamination } from "@/lib/examinations/service";
import {
  SandboxServiceError,
  startOrResetSandboxAttempt,
} from "@/lib/sandbox/service";

export const instant = false;

type PageProps = { params: Promise<{ id: string }> };

export default async function ExaminationSandboxPage({ params }: PageProps) {
  const user = await requirePageRole("EXAMINER");
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();

  const examination = await getExaminerExamination(user.id, id);
  if (!examination) notFound();

  let sandbox = null;
  let configIssue: string | null = null;

  try {
    sandbox = await startOrResetSandboxAttempt(user.id, id, { reset: false });
  } catch (error) {
    if (error instanceof SandboxServiceError) {
      if (error.code === "no_questions") {
        configIssue =
          "Assign at least one question to this examination before launching a sandbox preview.";
      } else if (error.code === "invalid_exam_configuration") {
        configIssue =
          "One or more assigned questions have an incomplete marking configuration. Review the assigned questions before previewing.";
      } else {
        throw error;
      }
    } else {
      throw error;
    }
  }

  return (
    <AppShell user={user}>
      {sandbox ? (
        <SandboxWorkspace
          examinationId={examination.id}
          examinationTitle={examination.title}
          initialSandbox={sandbox}
          randomizeOptions={examination.randomizeOptions}
          randomizeQuestions={examination.randomizeQuestions}
        />
      ) : (
        <div className="space-y-6">
          <Link
            className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
            href={`/examiner/examinations/${examination.id}`}
          >
            <ArrowLeft aria-hidden="true" className="size-4" />
            Back to examination setup
          </Link>
          <EmptyState
            action={
              <Button asChild>
                <Link href={`/examiner/examinations/${examination.id}`}>
                  Return to examination setup
                </Link>
              </Button>
            }
            description={
              configIssue ??
              "Assign questions to this examination to preview it in the sandbox."
            }
            icon={FlaskConical}
            title="Sandbox preview is not ready yet"
          />
        </div>
      )}
    </AppShell>
  );
}
