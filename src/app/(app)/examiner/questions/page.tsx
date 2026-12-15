import Link from "next/link";
import { Upload } from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { QuestionBankManager } from "@/components/examinations/question-bank-manager";
import { requirePageRole } from "@/lib/auth/authorization";
import { listQuestionBank } from "@/lib/examinations/service";

export const instant = false;

export default async function QuestionBankPage() {
  const user = await requirePageRole("EXAMINER");
  const questions = await listQuestionBank(user.id);

  return (
    <AppShell user={user}>
      <div className="space-y-8">
        <header className="flex flex-wrap items-end justify-between gap-6 border-b border-border pb-8">
          <div className="max-w-3xl">
            <p className="text-xs font-semibold uppercase tracking-wider text-primary">
              Examiner workspace
            </p>
            <h1 className="mt-2 font-heading text-3xl font-semibold tracking-tight sm:text-4xl">
              Question bank
            </h1>
            <p className="mt-3 text-sm leading-6 text-muted-foreground sm:text-base">
              Create and organize reusable questions. Attempts already started
              keep an immutable snapshot of wording, options, and marks; bank
              edits apply to future attempts.
            </p>
          </div>
          <Button asChild size="lg" variant="outline">
            <Link href="/examiner/imports?type=QUESTIONS">
              <Upload aria-hidden="true" className="size-4" />
              Bulk import questions
            </Link>
          </Button>
        </header>
        <QuestionBankManager initialQuestions={questions} />
      </div>
    </AppShell>
  );
}
