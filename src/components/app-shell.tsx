import type { AuthenticatedUser } from "@/lib/auth/session";
import type { ReactNode } from "react";
import { AppNav } from "@/components/app-nav";
import { PageEnter } from "@/components/ui/motion";

export function AppShell({
  user,
  children,
}: {
  user: AuthenticatedUser;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-screen flex-1 flex-col bg-background">
      <AppNav email={user.email} role={user.role} />
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-6 sm:py-12">
        <PageEnter>{children}</PageEnter>
      </main>
    </div>
  );
}
