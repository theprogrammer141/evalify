"use client";

import { useMemo, useState, type FormEvent } from "react";
import { Search, Shield, UserPlus, Users } from "lucide-react";
import type { UserRole } from "@/lib/db/schema";
import { roleSchema } from "@/lib/auth/validation";
import { useToast } from "@/components/feedback-provider";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorMessage } from "@/components/ui/error-message";
import { Input, PasswordInput, Select } from "@/components/ui/form-controls";
import { StaggerGroup, StaggerItem } from "@/components/ui/motion";
import { apiFetch, resolveApiErrorMessage } from "@/lib/http/client";

type Account = {
  id: string;
  email: string;
  role: UserRole;
  createdAt: Date | string;
};

const roles: UserRole[] = ["ADMIN", "EXAMINER", "CANDIDATE"];

const roleBadgeVariants: Record<UserRole, "primary" | "success" | "neutral"> = {
  ADMIN: "primary",
  EXAMINER: "neutral",
  CANDIDATE: "success",
};

export function UserManagement({
  initialUsers,
  currentUserId,
}: {
  initialUsers: Account[];
  currentUserId: string;
}) {
  const [users, setUsers] = useState(initialUsers);
  const [selectedRoles, setSelectedRoles] = useState<Record<string, UserRole>>(
    Object.fromEntries(initialUsers.map((user) => [user.id, user.role])),
  );
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState<UserRole | "ALL">("ALL");
  const [notice, setNotice] = useState("");
  const [creating, setCreating] = useState(false);
  const [savingRole, setSavingRole] = useState<string | null>(null);
  const pending = creating || savingRole !== null;
  const toast = useToast();

  const filteredUsers = useMemo(() => {
    const term = search.trim().toLowerCase();
    return users.filter((user) => {
      const matchesRole = roleFilter === "ALL" || user.role === roleFilter;
      const matchesTerm = !term || user.email.toLowerCase().includes(term);
      return matchesRole && matchesTerm;
    });
  }, [users, search, roleFilter]);

  const roleCounts = useMemo(
    () => ({
      ADMIN: users.filter((u) => u.role === "ADMIN").length,
      EXAMINER: users.filter((u) => u.role === "EXAMINER").length,
      CANDIDATE: users.filter((u) => u.role === "CANDIDATE").length,
    }),
    [users],
  );

  async function createUser(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice("");
    const form = event.currentTarget;
    const formData = new FormData(form);
    const email = String(formData.get("email") ?? "").trim();
    const password = String(formData.get("password") ?? "");
    const role = String(formData.get("role") ?? "CANDIDATE");

    if (password.length < 12) {
      const message = "Temporary password must be at least 12 characters.";
      setNotice(message);
      toast("Invalid password", "warning", { description: message });
      return;
    }

    setCreating(true);
    try {
      const result = await apiFetch<{ user: Account }>("/api/v1/admin/users", {
        method: "POST",
        body: { email, password, role },
      });

      setUsers((current) => [...current, result.user]);
      setSelectedRoles((current) => ({
        ...current,
        [result.user.id]: result.user.role,
      }));
      form.reset();
      setNotice("");
      toast("Account created.", "success", {
        description: `${result.user.email} added as ${result.user.role}.`,
      });
    } catch (error) {
      const message = resolveApiErrorMessage(
        error,
        {
          email_in_use: "An account already uses that email.",
        },
        "Could not create the account.",
      );
      setNotice(message);
      toast("Account not created", "error", { description: message });
    } finally {
      setCreating(false);
    }
  }

  async function saveRole(userId: string) {
    setNotice("");
    setSavingRole(userId);
    try {
      const result = await apiFetch<{ user: Account }>(
        `/api/v1/admin/users/${userId}`,
        {
          method: "PATCH",
          body: { role: selectedRoles[userId] },
        },
      );

      setUsers((current) =>
        current.map((user) =>
          user.id === userId ? { ...user, role: result.user.role } : user,
        ),
      );
      setNotice("");
      toast("Role updated.", "success", {
        description: `${result.user.email} is now ${result.user.role}.`,
      });
    } catch (error) {
      const message = resolveApiErrorMessage(
        error,
        {
          last_admin: "The last administrator must remain an administrator.",
          self_demotion: "You cannot remove your own administrator access.",
        },
        "Could not update the role.",
      );
      setNotice(message);
      toast("Role update failed", "error", { description: message });
    } finally {
      setSavingRole(null);
    }
  }

  return (
    <div className="space-y-10">
      <section aria-label="Account summary" className="grid gap-4 sm:grid-cols-3">
        <Card className="p-5">
          <p className="text-xs font-medium text-muted-foreground">
            Administrators
          </p>
          <p className="mt-2 font-heading text-3xl font-semibold tabular-nums">
            {roleCounts.ADMIN}
          </p>
        </Card>
        <Card className="p-5">
          <p className="text-xs font-medium text-muted-foreground">Examiners</p>
          <p className="mt-2 font-heading text-3xl font-semibold tabular-nums">
            {roleCounts.EXAMINER}
          </p>
        </Card>
        <Card className="p-5">
          <p className="text-xs font-medium text-muted-foreground">Candidates</p>
          <p className="mt-2 font-heading text-3xl font-semibold tabular-nums">
            {roleCounts.CANDIDATE}
          </p>
        </Card>
      </section>

      {notice ? (
        <ErrorMessage onDismiss={() => setNotice("")} variant="banner">
          {notice}
        </ErrorMessage>
      ) : null}

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-primary">
            <UserPlus aria-hidden="true" className="size-3.5" />
            Account management
          </div>
          <CardTitle>Create an account</CardTitle>
          <CardDescription>
            Provision a new account with a temporary password (minimum 12
            characters) and assign its initial role.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form className="grid gap-4 md:grid-cols-2" onSubmit={createUser}>
            <label className="space-y-2 text-sm font-medium text-foreground">
              <span>Email address</span>
              <Input
                autoComplete="off"
                disabled={creating}
                name="email"
                placeholder="name@institution.edu"
                required
                type="email"
              />
            </label>
            <div className="space-y-2">
              <label
                className="block text-sm font-medium text-foreground"
                htmlFor="admin-temp-password"
              >
                Temporary password (at least 12 characters)
              </label>
              <PasswordInput
                autoComplete="new-password"
                disabled={creating}
                id="admin-temp-password"
                minLength={12}
                name="password"
                placeholder="Minimum 12 characters"
                required
              />
            </div>
            <label className="space-y-2 text-sm font-medium text-foreground">
              <span>Role</span>
              <Select
                defaultValue="CANDIDATE"
                disabled={creating}
                name="role"
              >
                {roles.map((role) => (
                  <option key={role} value={role}>
                    {role}
                  </option>
                ))}
              </Select>
            </label>
            <div className="flex items-end">
              <Button
                className="h-11 w-full"
                disabled={pending}
                loading={creating}
                loadingText="Creating account…"
                type="submit"
              >
                <UserPlus aria-hidden="true" className="size-4" />
                Create account
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <section className="space-y-5">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Access directory
            </p>
            <h2 className="mt-1 font-heading text-2xl font-semibold tracking-tight">
              User accounts
            </h2>
          </div>
          <Badge variant="outline">
            <Users aria-hidden="true" className="size-3.5" />
            {filteredUsers.length} of {users.length}{" "}
            {users.length === 1 ? "account" : "accounts"}
          </Badge>
        </div>

        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_12rem]">
          <label className="relative block">
            <span className="sr-only">Search accounts by email</span>
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              className="pl-10"
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search accounts by email…"
              type="search"
              value={search}
            />
          </label>
          <label>
            <span className="sr-only">Filter accounts by role</span>
            <Select
              onChange={(event) => {
                const value = event.target.value;
                if (value === "ALL") {
                  setRoleFilter("ALL");
                } else {
                  const parsed = roleSchema.safeParse(value);
                  if (parsed.success) setRoleFilter(parsed.data);
                }
              }}
              value={roleFilter}
            >
              <option value="ALL">All roles</option>
              {roles.map((role) => (
                <option key={role} value={role}>
                  {role}
                </option>
              ))}
            </Select>
          </label>
        </div>

        {filteredUsers.length === 0 ? (
          <EmptyState
            description="No user accounts match the current search or role filter."
            icon={Shield}
            title="No matching accounts"
          />
        ) : (
          <StaggerGroup className="space-y-3">
            {filteredUsers.map((user) => {
              const isSelf = user.id === currentUserId;
              const isDirty = selectedRoles[user.id] !== user.role;
              const isSaving = savingRole === user.id;

              return (
                <StaggerItem key={user.id}>
                  <Card className="grid gap-4 p-4 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-center sm:px-5">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate font-medium text-foreground">
                          {user.email}
                        </p>
                        <Badge variant={roleBadgeVariants[user.role]}>
                          {user.role}
                        </Badge>
                        {isSelf ? <Badge variant="outline">You</Badge> : null}
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">
                        Added{" "}
                        {new Intl.DateTimeFormat("en", {
                          dateStyle: "medium",
                          timeZone: "UTC",
                        }).format(new Date(user.createdAt))}
                      </p>
                    </div>

                    <div className="flex items-center gap-2.5 sm:contents">
                      <label className="sr-only" htmlFor={`role-${user.id}`}>
                        Role for {user.email}
                      </label>
                      <Select
                        className="h-10 min-h-10 w-full sm:w-40"
                        disabled={pending || isSelf}
                        id={`role-${user.id}`}
                        onChange={(event) => {
                          const role = roleSchema.safeParse(event.target.value);
                          if (role.success) {
                            setSelectedRoles((current) => ({
                              ...current,
                              [user.id]: role.data,
                            }));
                          }
                        }}
                        value={selectedRoles[user.id]}
                      >
                        {roles.map((role) => (
                          <option key={role} value={role}>
                            {role}
                          </option>
                        ))}
                      </Select>
                      <Button
                        disabled={pending || isSelf || !isDirty}
                        loading={isSaving}
                        loadingText="Saving…"
                        onClick={() => void saveRole(user.id)}
                        size="default"
                        type="button"
                        variant={isDirty ? "default" : "outline"}
                      >
                        Save role
                      </Button>
                    </div>
                  </Card>
                </StaggerItem>
              );
            })}
          </StaggerGroup>
        )}
      </section>
    </div>
  );
}
