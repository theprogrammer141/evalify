"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/feedback-provider";
import { apiFetch, resolveApiErrorMessage } from "@/lib/http/client";

export function SignOutButton() {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const toast = useToast();

  async function signOut() {
    setPending(true);
    try {
      await apiFetch("/api/v1/auth/sign-out", { method: "POST" });
      toast("Signed out", "info", {
        description: "Your session has been closed securely.",
      });
      router.replace("/sign-in");
      router.refresh();
    } catch (error) {
      toast("Sign out failed", "error", {
        description: resolveApiErrorMessage(
          error,
          {},
          "Could not end your session right now. Please try again.",
        ),
      });
      setPending(false);
    }
  }

  return (
    <Button
      loading={pending}
      loadingText="Signing out…"
      onClick={() => void signOut()}
      size="sm"
      type="button"
      variant="outline"
    >
      <LogOut aria-hidden="true" className="size-3.5" />
      Sign out
    </Button>
  );
}
