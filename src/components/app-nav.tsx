"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  BarChart3,
  BookOpen,
  ClipboardCheck,
  FileSpreadsheet,
  FileText,
  Menu,
  Radio,
  Upload,
  Users,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import type { UserRole } from "@/lib/db/schema";
import { BrandLogo } from "@/components/ui/brand-logo";
import { Badge } from "@/components/ui/badge";
import { ThemeSwitcher } from "@/components/ui/theme-switcher";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { EVALIFY_EASE } from "@/components/ui/motion";
import { cn } from "@/lib/utils";

type NavItem = {
  href: string;
  label: string;
  exact?: boolean;
  icon:
    | "users"
    | "monitor"
    | "exams"
    | "evaluations"
    | "reports"
    | "analytics"
    | "questions"
    | "imports"
    | "results";
};

const iconMap = {
  users: Users,
  monitor: Radio,
  exams: FileSpreadsheet,
  evaluations: ClipboardCheck,
  reports: BarChart3,
  analytics: Activity,
  questions: BookOpen,
  imports: Upload,
  results: FileText,
};

const roleMeta: Record<
  UserRole,
  { label: string; home: string; badgeVariant: "primary" | "success" | "neutral" }
> = {
  ADMIN: { label: "Administrator", home: "/admin", badgeVariant: "primary" },
  EXAMINER: { label: "Examiner", home: "/examiner", badgeVariant: "primary" },
  CANDIDATE: { label: "Candidate", home: "/candidate", badgeVariant: "success" },
};

const workspaceLinks: Record<UserRole, NavItem[]> = {
  ADMIN: [
    { href: "/admin", label: "User accounts", exact: true, icon: "users" },
    { href: "/admin/examinations", label: "Examination monitoring", icon: "monitor" },
  ],
  EXAMINER: [
    { href: "/examiner", label: "Examinations", exact: true, icon: "exams" },
    { href: "/examiner/evaluations", label: "Evaluation queue", icon: "evaluations" },
    { href: "/examiner/analytics", label: "Analytics", icon: "analytics" },
    { href: "/examiner/reports", label: "Reports", icon: "reports" },
    { href: "/examiner/questions", label: "Question bank", icon: "questions" },
    { href: "/examiner/imports", label: "Bulk import", icon: "imports" },
  ],
  CANDIDATE: [
    { href: "/candidate", label: "Your examinations", exact: true, icon: "exams" },
    { href: "/candidate/results", label: "Results & reports", icon: "results" },
  ],
};

function isActivePath(pathname: string, item: NavItem): boolean {
  if (item.exact) {
    if (pathname === item.href) return true;
    if (
      item.href === "/examiner" &&
      pathname.startsWith("/examiner/examinations/")
    ) {
      return true;
    }
    if (
      item.href === "/candidate" &&
      (pathname.startsWith("/candidate/examinations/") ||
        pathname.startsWith("/candidate/attempt/"))
    ) {
      return true;
    }
    return false;
  }
  if (
    item.href === "/admin/examinations" &&
    /^\/examiner\/examinations\/[^/]+\/monitor(\/|$)/.test(pathname)
  ) {
    return true;
  }
  return pathname === item.href || pathname.startsWith(`${item.href}/`);
}

function getInitials(email: string): string {
  const local = email.split("@")[0] ?? "U";
  const parts = local.split(/[._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return local.slice(0, 2).toUpperCase();
}

export function AppNav({
  role,
  email,
}: {
  role: UserRole;
  email: string;
}) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const meta = roleMeta[role];
  const links = workspaceLinks[role];
  const initials = getInitials(email);

  return (
    <header className="sticky top-0 z-40 border-b border-border/80 bg-background/85 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-3 px-4 sm:px-6">
        <div className="flex shrink-0 items-center gap-2.5">
          <Link
            className="inline-flex shrink-0 items-center gap-2.5 rounded-lg py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            href={meta.home}
          >
            <BrandLogo size="sm" />
          </Link>
          <Badge
            className="hidden sm:inline-flex lg:hidden 2xl:inline-flex"
            variant={meta.badgeVariant}
          >
            {meta.label}
          </Badge>
        </div>

        <nav
          aria-label="Workspace"
          className="hidden min-w-0 items-center gap-0.5 lg:flex"
        >
          {links.map((item) => {
            const active = isActivePath(pathname, item);
            const Icon = iconMap[item.icon];
            return (
              <Link
                aria-current={active ? "page" : undefined}
                className={cn(
                  "relative inline-flex min-h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                  active
                    ? "text-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
                href={item.href}
                key={item.href}
              >
                {active ? (
                  <motion.span
                    className="absolute inset-0 rounded-lg bg-card shadow-2xs ring-1 ring-border/80"
                    layoutId="app-nav-active-pill"
                    transition={{ type: "spring", stiffness: 420, damping: 34 }}
                  />
                ) : null}
                <Icon
                  aria-hidden="true"
                  className={cn(
                    "relative z-10 size-4 shrink-0",
                    active ? "text-primary" : "text-muted-foreground",
                  )}
                />
                <span className="relative z-10">{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="flex shrink-0 items-center gap-2 sm:gap-2.5">
          <ThemeSwitcher className="hidden sm:inline-flex" variant="segmented" />
          <ThemeSwitcher className="sm:hidden" variant="compact" />

          <div className="hidden items-center gap-2 border-l border-border pl-2.5 sm:flex">
            <span
              aria-hidden="true"
              className="inline-flex size-8 shrink-0 items-center justify-center rounded-full border border-border bg-card text-xs font-semibold text-foreground"
              title={email}
            >
              {initials}
            </span>
            <span
              className="hidden max-w-40 truncate text-sm text-muted-foreground 2xl:inline"
              title={email}
            >
              {email}
            </span>
            <SignOutButton />
          </div>

          <button
            aria-controls="mobile-workspace-nav"
            aria-expanded={mobileOpen}
            aria-label={mobileOpen ? "Close navigation menu" : "Open navigation menu"}
            className="inline-flex size-9 items-center justify-center rounded-lg border border-border bg-card text-foreground transition-colors hover:bg-surface-muted lg:hidden"
            onClick={() => setMobileOpen((open) => !open)}
            type="button"
          >
            {mobileOpen ? (
              <X aria-hidden="true" className="size-4" />
            ) : (
              <Menu aria-hidden="true" className="size-4" />
            )}
          </button>
        </div>
      </div>

      <AnimatePresence initial={false}>
        {mobileOpen ? (
          <motion.div
            animate={{ height: "auto", opacity: 1 }}
            className="overflow-hidden border-t border-border/80 bg-card/95 backdrop-blur-md lg:hidden"
            exit={{ height: 0, opacity: 0 }}
            id="mobile-workspace-nav"
            initial={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2, ease: EVALIFY_EASE }}
          >
            <div className="mx-auto max-w-7xl space-y-3 px-4 py-4 sm:px-6">
              <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-surface-muted/50 px-3.5 py-2.5">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span
                    aria-hidden="true"
                    className="inline-flex size-8 shrink-0 items-center justify-center rounded-full border border-border bg-card text-xs font-semibold text-foreground"
                  >
                    {initials}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-foreground">
                      {email}
                    </p>
                    <p className="text-xs text-muted-foreground">{meta.label}</p>
                  </div>
                </div>
                <SignOutButton />
              </div>

              <nav aria-label="Mobile workspace" className="grid gap-1">
                {links.map((item) => {
                  const active = isActivePath(pathname, item);
                  const Icon = iconMap[item.icon];
                  return (
                    <Link
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "flex min-h-11 items-center gap-3 rounded-xl px-3.5 text-sm font-medium transition-colors",
                        active
                          ? "bg-primary-subtle text-primary"
                          : "text-foreground/85 hover:bg-surface-muted",
                      )}
                      href={item.href}
                      key={item.href}
                      onClick={() => setMobileOpen(false)}
                    >
                      <Icon aria-hidden="true" className="size-4 shrink-0" />
                      <span>{item.label}</span>
                    </Link>
                  );
                })}
              </nav>
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </header>
  );
}
