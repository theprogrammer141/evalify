import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { ExaminationSettingsForm } from "@/components/examinations/examination-setup";
import { requirePageRole } from "@/lib/auth/authorization";

export const instant = false;

export default async function NewExaminationPage() {
  const user = await requirePageRole("EXAMINER");

  return (
    <AppShell user={user}>
      <div className="space-y-8">
        <header className="border-b border-border pb-8">
          <Link
            className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
            href="/examiner"
          >
            <ArrowLeft aria-hidden="true" className="size-4" />
            Back to examinations
          </Link>
          <p className="mt-6 text-xs font-semibold uppercase tracking-wider text-primary">
            New examination
          </p>
          <h1 className="mt-2 font-heading text-3xl font-semibold tracking-tight sm:text-4xl">
            Create a draft
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-muted-foreground sm:text-base">
            Set the instructions, availability window, and duration. Add
            questions and enroll candidates after the draft is saved.
          </p>
        </header>
        <ExaminationSettingsForm />
      </div>
    </AppShell>
  );
}
