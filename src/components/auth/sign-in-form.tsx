"use client";

import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ErrorMessage } from "@/components/ui/error-message";
import { Input, PasswordInput } from "@/components/ui/form-controls";
import { useToast } from "@/components/feedback-provider";
import {
  ApiClientError,
  apiFetch,
  resolveApiErrorMessage,
} from "@/lib/http/client";

export function SignInForm() {
  const router = useRouter();
  const toast = useToast();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const formRef = useRef<HTMLFormElement | null>(null);
  const shouldResetRef = useRef(false);

  useLayoutEffect(() => {
    const form = formRef.current;
    return () => {
      // Clear pending/form state when Next.js Activity hides /sign-in after sign-in.
      if (shouldResetRef.current) {
        shouldResetRef.current = false;
        setPending(false);
        setError("");
        form?.reset();
      }
    };
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setPending(true);

    const formData = new FormData(event.currentTarget);
    const email = String(formData.get("email") ?? "").trim();
    const password = String(formData.get("password") ?? "");

    if (!email || !password) {
      setError("Enter both your email address and password.");
      setPending(false);
      return;
    }

    try {
      const result = await apiFetch<{ redirectTo: string }>(
        "/api/v1/auth/sign-in",
        {
          method: "POST",
          body: { email, password },
        },
      );

      toast("Signed in", "success", {
        description: "Redirecting to your workspace…",
        duration: 2800,
      });
      shouldResetRef.current = true;
      router.replace(result.redirectTo);
    } catch (err) {
      const message =
        err instanceof ApiClientError &&
        (err.status === 401 || err.status === 400 || err.code === "invalid_credentials")
          ? "Email or password is incorrect."
          : resolveApiErrorMessage(
              err,
              {},
              "Unable to sign in right now. Please try again.",
            );
      setError(message);
      toast("Sign in failed", "error", { description: message });
      setPending(false);
    }
  }

  return (
    <form className="space-y-5" noValidate onSubmit={handleSubmit} ref={formRef}>
      <label className="block space-y-2 text-sm font-medium text-foreground">
        <span>Email address</span>
        <Input
          aria-invalid={Boolean(error) || undefined}
          autoComplete="email"
          className="h-12"
          disabled={pending}
          name="email"
          placeholder="you@institution.edu"
          required
          type="email"
        />
      </label>

      <div className="space-y-2">
        <label
          className="block text-sm font-medium text-foreground"
          htmlFor="sign-in-password"
        >
          Password
        </label>
        <PasswordInput
          aria-invalid={Boolean(error) || undefined}
          autoComplete="current-password"
          className="h-12"
          disabled={pending}
          id="sign-in-password"
          name="password"
          placeholder="Enter your password"
          required
        />
      </div>

      {error ? (
        <ErrorMessage onDismiss={() => setError("")} variant="banner">
          {error}
        </ErrorMessage>
      ) : null}

      <Button
        className="h-12 w-full"
        loading={pending}
        loadingText="Signing in…"
        size="lg"
        type="submit"
      >
        Sign in
        <ArrowRight aria-hidden="true" className="size-4" />
      </Button>
    </form>
  );
}
