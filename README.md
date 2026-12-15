# Evalify

Evalify is a web-based examination management platform for institutions and competition organizers. It supports the complete examination lifecycle—from user provisioning, question preparation, and bulk import through failure-resilient attempt delivery, live monitoring, evaluation, result publication, analytics, and QR-verifiable PDF reports.

## What it does

Evalify provides dedicated server-authorized workspaces for three roles:

- **Administrators (`ADMIN`)** manage user accounts, assign roles, and monitor active published examinations across the platform.
- **Examiners (`EXAMINER`)** maintain a reusable question bank, create and schedule examinations, preview them in an isolated examination sandbox, bulk import questions and candidates (CSV/JSON), monitor active attempts and browser signals, send announcements, grade written responses, publish results, inspect question analytics, and issue verifiable PDF reports.
- **Candidates (`CANDIDATE`)** view assigned upcoming, available, in-progress, and completed examinations, complete timed attempts in a focused workspace with autosave, workspace preferences, and a digital scratchpad, and view their own published results and downloadable PDF reports.

### Core and secondary capabilities

- **Server-authoritative examination integrity:** Schedules, attempt deadlines (`startedAt` / `expiresAt`), immutable attempt question snapshots, exact-set multiple-select scoring, and role/resource ownership checks are enforced on the server. Answer keys are never sent in candidate payloads.
- **Network-aware failure resilience (Innovation Challenge):** Clearly distinguishes pending, saving, server-confirmed, and failed answer changes, safely retries interrupted requests using monotonic revision checks, restores server-confirmed state on refresh or reconnection, and continues advancing the server deadline during outages without granting extra time.
- **Examination sandbox:** Examiners can preview any configured examination as a candidate in an isolated `sandbox_attempts` table with simulated objective grading review that never enters official attempts, monitoring, evaluations, reports, or question analytics.
- **Bulk data import:** Transactional CSV/JSON import with validation preview, row-level diagnostics, duplicate policies, idempotency keys, and downloadable templates.
- **Question analytics:** Snapshot-accurate option distributions, unanswered rates, incorrect rates, written score bands, and sample-size safeguards (`n >= 5` for observed difficulty ranking), strictly excluding sandbox, in-progress, and never-started attempts.
- **PDF reports & public verification:** Downloadable candidate result PDFs and examination performance PDFs with embedded QR codes and 64-character verification tokens verifiable at `/verify` without exposing private candidate data or scores.
- **Customizable workspace & digital scratchpad:** Candidates can adjust text size and spacing density (persisted locally without altering assessment rules) and use a collapsible per-attempt scratchpad isolated from submitted answers.

## Technology & architecture

Evalify is built as a modular monolith: one Next.js application backed by one PostgreSQL database.

- **Framework:** Next.js 16 App Router, React 19, TypeScript
- **Database:** PostgreSQL with Drizzle ORM (`src/lib/db/schema.ts`, `migrations/`)
- **Validation:** Zod at API and service boundaries
- **UI:** Tailwind CSS v4, shadcn/ui primitives, Lucide icons, Motion
- **PDF & QR:** `pdf-lib` and `qrcode`
- **CSV parsing:** `papaparse`
- **Testing:** `node:test` (`tsx --test`) for unit and DB integration tests, Playwright for browser E2E tests

## Getting started

### Prerequisites

- Node.js 20+ and npm
- A PostgreSQL database accessible from the application

### 1. Install dependencies

```bash
npm install
```

### 2. Configure environment variables

Create `.env.local` in the project root:

```dotenv
DATABASE_URL="postgresql://USER:PASSWORD@HOST:5432/DATABASE"
```

| Variable | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | Yes | PostgreSQL connection string used by the application and scripts. |
| `BOOTSTRAP_ADMIN_EMAIL` | For initial admin setup | Email address for the initial administrator account. |
| `BOOTSTRAP_ADMIN_PASSWORD` | For initial admin setup | Initial administrator password (12–72 UTF-8 bytes); remove after bootstrapping. |
| `CRON_SECRET` | For scheduled expiry cron | Bearer secret authorizing `GET /api/internal/attempts/expire`. |
| `NEXT_PUBLIC_APP_URL` | Optional (recommended in prod) | Canonical public origin used for metadata and verification URLs. |

### 3. Apply database migrations

```bash
npm run db:migrate
```

### 4. Bootstrap initial administrator or seed demo environment

To create a single initial administrator from `.env.local`:

```bash
npm run db:bootstrap-admin
```

To populate a complete demonstration dataset with fictional test accounts for all three roles, reusable questions, a completed/published examination with issued verifiable reports, a live open examination, and a draft examination ready for sandbox preview, set demo passphrases in `.env.local` (12–72 UTF-8 bytes) or omit them to let the script generate one-time random passphrases in stdout:

```dotenv
DEMO_ADMIN_PASSWORD="set-a-unique-demo-admin-passphrase"
DEMO_EXAMINER_PASSWORD="set-a-unique-demo-examiner-passphrase"
DEMO_CANDIDATE_PASSWORD="set-a-unique-demo-candidate-passphrase"
```

```bash
npm run db:seed-demo
```

#### Demo accounts (created by `npm run db:seed-demo`)

| Role | Email | Credential source |
| --- | --- | --- |
| `ADMIN` | `admin@demo.evalify.edu` | `DEMO_ADMIN_PASSWORD` (or printed once when auto-generated) |
| `EXAMINER` | `examiner@demo.evalify.edu` | `DEMO_EXAMINER_PASSWORD` (or printed once when auto-generated) |
| `CANDIDATE` | `alice.chen@demo.evalify.edu` | `DEMO_CANDIDATE_PASSWORD` (or printed once when auto-generated) |
| `CANDIDATE` | `marcus.okafor@demo.evalify.edu` | `DEMO_CANDIDATE_PASSWORD` (or printed once when auto-generated) |
| `CANDIDATE` | `priya.nair@demo.evalify.edu` | `DEMO_CANDIDATE_PASSWORD` (or printed once when auto-generated) |

There is no public registration flow; administrators provision accounts inside `/admin`.

### 5. Start the application

```bash
npm run dev
```

Open [http://localhost:3000/sign-in](http://localhost:3000/sign-in) to sign in, or [http://localhost:3000/verify](http://localhost:3000/verify) for public report verification.

## Commands

| Command | Description |
| --- | --- |
| `npm run dev` | Start the development server. |
| `npm run build` | Create a production build. |
| `npm run start` | Serve the production build. |
| `npm run typecheck` | Run TypeScript type checking (`tsc --noEmit`). |
| `npm run lint` | Run ESLint across source, scripts, and config files. |
| `npm test` | Run unit tests (auth, examinations, attempts, monitoring, grading, reports, imports, analytics, sandbox). |
| `npm run test:integration` | Run PostgreSQL-backed integration tests (requires `DATABASE_URL` and migrated schema). |
| `npm run test:e2e` | Run Playwright browser end-to-end tests. |
| `npm run db:migrate` | Apply SQL migrations in `migrations/`. |
| `npm run db:bootstrap-admin` | Create the configured initial administrator. |
| `npm run db:seed-demo` | Idempotently seed demo accounts, examinations, attempts, and verifiable reports. |

Install Playwright Chromium before running browser tests if needed:

```bash
npx playwright install chromium
```

By default, Playwright starts the app on `http://127.0.0.1:3100`. To target an already-running server:

```bash
PLAYWRIGHT_BASE_URL=http://127.0.0.1:3000 npm run test:e2e
```

## Deployment

- Configured for Vercel with Next.js App Router and `vercel.json` scheduled cron (`/api/internal/attempts/expire`).
- Health check endpoint: `GET /api/health/db` verifies live database connectivity without exposing database names, versions, or internal error codes.
- Production sessions use `httpOnly`, `sameSite: "lax"`, `secure` cookies backed by SHA-256 hashed opaque tokens in PostgreSQL.

## Project structure

```text
src/
  app/          Next.js pages, role layouts, and /api/v1 + /api/internal + /api/health route handlers
  components/   Role workspaces, examination UI, sandbox, analytics, reports, and shared UI primitives
  lib/          Server services, validation schemas, Drizzle schema, grading, PDF/QR, and analytics logic
migrations/     PostgreSQL schema migrations (0001 through 0013)
scripts/        Migration, admin bootstrap, and demo environment seed scripts
tests/          Playwright end-to-end acceptance suites
docs/           Product decisions, requirements, and phase specifications
```

## License

See [LICENSE](./LICENSE).
