import { AppShell } from "@/components/app-shell";
import { ExaminationList } from "@/components/candidate/examination-list";
import { listCandidateExaminations } from "@/lib/attempts/service";
import { requirePageRole } from "@/lib/auth/authorization";

export const instant = false;

export default async function CandidatePage() {
  const user = await requirePageRole("CANDIDATE");
  const { examinations } = await listCandidateExaminations(user.id);

  return (
    <AppShell user={user}>
      <section className="space-y-8">
        <header className="border-b border-border pb-8">
          <p className="text-xs font-semibold uppercase tracking-wider text-primary">
            Candidate workspace
          </p>
          <h1 className="mt-2 font-heading text-3xl font-semibold tracking-tight sm:text-4xl">
            Your examinations
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-muted-foreground sm:text-base">
            See what is available, continue an active attempt, or review the
            status of a completed examination.
          </p>
        </header>
        <ExaminationList examinations={examinations} />
      </section>
    </AppShell>
  );
}
