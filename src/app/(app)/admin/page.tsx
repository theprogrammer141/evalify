import { UserManagement } from "@/components/admin/user-management";
import { AppShell } from "@/components/app-shell";
import { requirePageRole } from "@/lib/auth/authorization";
import { listAccounts } from "@/lib/auth/accounts";

export const instant = false;

export default async function AdminPage() {
  const user = await requirePageRole("ADMIN");
  const users = await listAccounts();

  return (
    <AppShell user={user}>
      <div className="space-y-10">
        <header className="border-b border-border pb-8">
          <p className="text-xs font-semibold uppercase tracking-wider text-primary">
            Platform access
          </p>
          <h1 className="mt-2 font-heading text-3xl font-semibold tracking-tight sm:text-4xl">
            People &amp; roles
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-muted-foreground sm:text-base">
            Create authorized accounts and keep each person&apos;s access aligned
            with their role across the platform.
          </p>
        </header>

        <UserManagement currentUserId={user.id} initialUsers={users} />
      </div>
    </AppShell>
  );
}
