import Link from "next/link";
import { ArrowLeft, Compass } from "lucide-react";
import { BrandLogo } from "@/components/ui/brand-logo";
import { Button } from "@/components/ui/button";

export default function AppNotFoundPage() {
  return (
    <main className="flex min-h-[80vh] flex-1 items-center justify-center px-4 py-16 sm:px-6">
      <div className="w-full max-w-lg rounded-2xl border border-border bg-card p-6 shadow-xs sm:p-9">
        <div className="flex items-center justify-between gap-4">
          <BrandLogo size="sm" />
          <span className="inline-flex size-10 items-center justify-center rounded-xl bg-primary-subtle text-primary">
            <Compass aria-hidden="true" className="size-5" />
          </span>
        </div>

        <p className="mt-7 font-mono text-xs font-semibold uppercase tracking-widest text-primary">
          404 · Not found
        </p>
        <h1 className="mt-2 font-heading text-2xl font-semibold tracking-tight sm:text-3xl">
          We couldn&apos;t find that page
        </h1>
        <p className="mt-3 text-sm leading-6 text-muted-foreground">
          The link may have expired, been moved, or require a different account
          role to access.
        </p>

        <div className="mt-7 flex flex-wrap items-center gap-3">
          <Button asChild>
            <Link href="/sign-in">
              <ArrowLeft aria-hidden="true" className="size-4" />
              Go to workspace
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/">Back to home</Link>
          </Button>
        </div>
      </div>
    </main>
  );
}
