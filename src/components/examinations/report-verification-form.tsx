"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition, type FormEvent } from "react";
import { ArrowRight, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ErrorMessage } from "@/components/ui/error-message";
import { Input } from "@/components/ui/form-controls";

const TOKEN_PATTERN = /^[a-f0-9]{64}$/;

export function ReportVerificationForm() {
  const router = useRouter();
  const [token, setToken] = useState("");
  const [error, setError] = useState("");
  const [isPending, startTransition] = useTransition();

  const normalized = token.trim().toLowerCase();
  const isValidFormat = TOKEN_PATTERN.test(normalized);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");

    if (!normalized) {
      setError("Enter the 64-character verification identifier from the report.");
      return;
    }

    if (!isValidFormat) {
      setError(
        "The verification identifier must be 64 lowercase hexadecimal characters (0–9, a–f).",
      );
      return;
    }

    startTransition(() => {
      router.push(`/verify/${normalized}`);
    });
  }

  return (
    <form className="mt-8 space-y-4" noValidate onSubmit={submit}>
      <label
        className="block text-sm font-medium text-foreground"
        htmlFor="verification-token"
      >
        <span className="flex items-center justify-between gap-2">
          <span>Verification identifier</span>
          <span className="font-mono text-xs text-muted-foreground tabular-nums">
            {normalized.length} / 64
          </span>
        </span>
        <div className="relative mt-2">
          <Input
            aria-invalid={Boolean(error) || undefined}
            autoComplete="off"
            className="min-h-12 pr-10 font-mono text-sm tracking-wide"
            disabled={isPending}
            id="verification-token"
            maxLength={64}
            minLength={64}
            onChange={(event) => {
              setToken(event.target.value);
              if (error) setError("");
            }}
            pattern="[a-f0-9]{64}"
            placeholder="e.g. 9f86d081884c7d659a2feaa0c55ad015..."
            required
            spellCheck={false}
            value={token}
          />
          {isValidFormat ? (
            <CheckCircle2
              aria-hidden="true"
              className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-success"
            />
          ) : null}
        </div>
      </label>

      <p className="text-xs leading-5 text-muted-foreground">
        Enter the 64-character identifier printed beside the QR code on the
        issued report.
      </p>

      {error ? <ErrorMessage>{error}</ErrorMessage> : null}

      <Button
        loading={isPending}
        loadingText="Checking report…"
        size="lg"
        type="submit"
      >
        Verify report
        <ArrowRight aria-hidden="true" className="size-4" />
      </Button>
    </form>
  );
}
