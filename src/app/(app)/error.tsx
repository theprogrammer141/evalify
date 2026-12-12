"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, Check, Copy, Home, RotateCcw } from "lucide-react";
import { motion } from "motion/react";
import { Button } from "@/components/ui/button";
import { BrandLogo } from "@/components/ui/brand-logo";
import { EVALIFY_EASE } from "@/components/ui/motion";

export default function ErrorPage({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  const [retrying, setRetrying] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    console.error(error);
  }, [error]);

  function handleRetry() {
    setRetrying(true);
    retry();
    window.setTimeout(() => setRetrying(false), 1200);
  }

  async function copyDigest() {
    if (!error.digest) return;
    try {
      await navigator.clipboard.writeText(error.digest);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard unavailable.
    }
  }

  return (
    <main className="flex min-h-[75vh] flex-1 items-center justify-center px-4 py-16 sm:px-6">
      <motion.div
        animate={{ opacity: 1, y: 0, scale: 1 }}
        className="w-full max-w-lg rounded-2xl border border-border bg-card p-6 shadow-sm sm:p-9"
        initial={{ opacity: 0, y: 10, scale: 0.99 }}
        transition={{ duration: 0.24, ease: EVALIFY_EASE }}
      >
        <div className="flex items-center justify-between gap-4">
          <BrandLogo size="sm" />
          <span className="inline-flex size-10 items-center justify-center rounded-xl bg-destructive-subtle text-destructive">
            <AlertTriangle aria-hidden="true" className="size-5" />
          </span>
        </div>

        <h1 className="mt-7 font-heading text-2xl font-semibold tracking-tight sm:text-3xl">
          This page is unavailable
        </h1>
        <p className="mt-3 text-sm leading-6 text-muted-foreground" role="alert">
          Something went wrong while loading this workspace. Your saved records
          are unaffected—try reloading the section or returning home.
        </p>

        {error.digest ? (
          <div className="mt-5 flex items-center justify-between gap-3 rounded-lg border border-border bg-surface-muted/60 px-3.5 py-2.5 text-xs">
            <span className="truncate font-mono text-muted-foreground">
              Reference: {error.digest}
            </span>
            <button
              aria-label="Copy error reference"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 font-medium text-foreground transition-colors hover:bg-card"
              onClick={() => void copyDigest()}
              type="button"
            >
              {copied ? (
                <>
                  <Check aria-hidden="true" className="size-3.5 text-success" />
                  Copied
                </>
              ) : (
                <>
                  <Copy aria-hidden="true" className="size-3.5" />
                  Copy
                </>
              )}
            </button>
          </div>
        ) : null}

        <div className="mt-7 flex flex-wrap items-center gap-3">
          <Button loading={retrying} onClick={handleRetry} type="button">
            <RotateCcw aria-hidden="true" className="size-4" />
            Try again
          </Button>
          <Button asChild variant="outline">
            <Link href="/">
              <Home aria-hidden="true" className="size-4" />
              Return home
            </Link>
          </Button>
        </div>
      </motion.div>
    </main>
  );
}
