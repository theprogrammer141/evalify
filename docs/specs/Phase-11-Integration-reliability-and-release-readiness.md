# Phase 11 — Integration, reliability and release readiness

**Goal.** Bring the complete Evalify system together into a reliable, demonstrable examination platform. Every feature must work with the actual application data, respect the same authorization and examination-integrity rules, and behave consistently across the three user roles.

This phase is about integration and verification, not introducing another major feature. Existing functionality must be completed, connected and tested as one coherent system.

## Build

- **End-to-end examination lifecycle.** Verify the complete journey:
  - An administrator manages users, organizations and roles.
  - An examiner creates an examination, prepares its questions, enrolls candidates and publishes it.
  - A candidate accesses an assigned examination, completes an attempt and submits it.
  - The system automatically grades objective questions.
  - An examiner manually grades written responses, reviews results and publishes them.
  - Candidates access their published results.
- **Secondary feature integration.** Verify that all eight secondary features work with the actual examination lifecycle:
  - Network-aware interface and answer synchronization.
  - PDF report generation.
  - Examination sandbox.
  - Bulk question and candidate imports.
  - Question analytics.
  - Verifiable examination reports.
  - Customizable examination workspace.
  - Digital scratchpad.

  Sandbox activity must remain isolated from official examination data, and all reports and analytics must use the correct underlying records.

- **Cross-feature consistency.** Ensure that changes in one part of the system are reflected correctly wherever that information is used. For example:
  - Published examinations appear in the appropriate candidate listings.
  - Submitted attempts become available for grading.
  - Completed grading updates result calculations.
  - Published results become available to candidates.
  - Reports reflect the actual published results.
  - Question analytics exclude sandbox attempts.
  - Imported records follow the same validation and ownership rules as manually created records.

- **Authorization and data isolation review.** Verify that ADMIN, EXAMINER and CANDIDATE permissions are enforced on the server. Review API endpoints, route handlers and data-access operations for unauthorized access, insecure identifier handling and accidental exposure of private information.

- **Examination integrity review.** Verify that:
  - Answer keys are never exposed to candidates.
  - Active attempts retain their assigned question and marking snapshots.
  - The server remains authoritative for examination timing.
  - Repeated saves and submissions cannot produce contradictory states.
  - Expired attempts cannot be reopened.
  - Published results cannot be accessed prematurely.
  - Sandbox records never contaminate official results or analytics.

- **Failure and recovery verification.** Exercise realistic failure scenarios, including:
  - Refreshing the browser during an active examination.
  - Losing and restoring network connectivity.
  - Repeating an answer-save or submission request.
  - Navigating away and returning to an active attempt.
  - Attempting submission after the deadline.
  - Encountering an invalid import or failed report-generation request.

  The system must communicate failures clearly and preserve the integrity of server-confirmed data.

- **Interface consistency.** Review all three role-specific experiences for consistent navigation, terminology, loading states, empty states, error handling and responsive behavior. Remove disconnected controls, misleading placeholders and unfinished interface elements.

- **Automated testing.** Establish and run the appropriate test coverage:
  - Unit tests for critical business rules.
  - Integration tests for database operations and API endpoints.
  - Authorization and ownership tests.
  - Examination lifecycle tests.
  - Failure-resilience and concurrency tests.
  - Regression tests for previously implemented features.

- **Deployment readiness.** Verify that the application builds successfully and runs using the production configuration. Check environment variables, database connectivity, migrations, authentication configuration and production error handling.

- **Competition demonstration readiness.** Prepare a clean demonstration environment with fictional test data and working accounts for all three roles. Ensure that the complete examination lifecycle can be demonstrated without relying on manually inserted database records or unfinished features.

- **Documentation.** Ensure the README contains:
  - Project overview and implemented functionality.
  - Technology stack and architecture overview.
  - Installation and setup instructions.
  - Required environment variables and dependencies.
  - Database setup and migration instructions.
  - Test credentials for ADMIN, EXAMINER and CANDIDATE.
  - Instructions for running tests.
  - Deployment information.
  - A description of the failure-resilience innovation challenge.

## Constraints

- **Preserve the existing architecture.** Continue using Next.js 16 App Router, TypeScript, Drizzle ORM, PostgreSQL and Zod.
- **Keep the server authoritative.** Business rules, permissions, examination timing, grading and result publication must remain enforced server-side.
- **Do not duplicate business logic.** Shared rules should remain in their appropriate services or feature modules rather than being reimplemented in individual interfaces.
- **Protect examination data.** Do not expose answer keys, private candidate information, unpublished results or unauthorized examination records.
- **Preserve existing data.** Integration work must not silently modify existing attempts, submitted answers, marking snapshots or published results.
- **Do not weaken existing requirements** to make integration tests pass.
- **Do not introduce new major features.** This phase is for completing and verifying the agreed scope.
- **Avoid unnecessary infrastructure.** Retain the modular-monolith architecture and existing deployment approach.
- **Do not introduce paid APIs or billing-dependent services.**
- **Do not claim successful verification without actually running the relevant checks.**
- **Respect the official competition deadline.** No commits, pushes, builds or deployments may be made after the permitted deadline.

## Acceptance checks

1. An administrator can manage accounts and roles without accessing unauthorized organizational data.
2. An examiner can complete the entire examination creation and publication workflow.
3. An eligible candidate can complete and submit an examination successfully.
4. Answer saving, recovery and expiry behave correctly under normal and interrupted network conditions.
5. Objective grading and manual written-response grading produce correct results.
6. Examiners can review and explicitly publish results.
7. Candidates can access only their own published results.
8. PDF reports contain accurate examination and candidate performance data.
9. Report verification confirms authenticity without exposing unnecessary personal information.
10. Sandbox attempts remain completely separate from official examination submissions and statistics.
11. Bulk imports correctly validate records, prevent duplicates and preserve transactional integrity.
12. Question analytics use actual official examination responses and exclude sandbox activity.
13. Candidate workspace preferences persist without affecting examination rules or assessment content.
14. The digital scratchpad works within the examination workflow without interfering with answer saving or submission.
15. All three roles have working, responsive interfaces without non-functional placeholders.
16. Unauthorized API requests and attempts to access another user's records are rejected server-side.
17. Repeated requests, concurrent operations and failure scenarios do not create contradictory examination or result states.
18. The automated test suite, linting and TypeScript checks pass.
19. The production build succeeds and the deployed application can connect to its configured database.
20. The README provides sufficient information for another developer to install, run, test and demonstrate the application.
21. A complete demonstration can be performed using fictional test accounts and actual application workflows.

## Not in this phase

- AI-based proctoring, face recognition or automated misconduct detection.
- AI grading of written responses.
- Full offline examination completion and submission.
- Multiple attempts or retakes for the same candidate and examination.
- Partial-credit marking for multiple-select questions.
- Live video surveillance, screen recording or biometric collection.
- Native mobile applications.
- External LMS integrations.
- Payments or institutional billing.
- Microservices or separate worker infrastructure.
- New examination-management features outside the agreed requirements.
- Large-scale infrastructure optimization unrelated to demonstrated application needs.

## Agent workflow

1. Read `AGENTS.md`, `project-doc.md`, `requirements.md` and all phase specifications before implementation.
2. Inspect the existing implementation and identify incomplete features, integration gaps and conflicting behavior.
3. Produce a concise integration plan before modifying shared functionality.
4. Verify the examination lifecycle first, from creation through result publication.
5. Integrate and verify the eight secondary features against real application data.
6. Review authorization, data isolation and examination-integrity invariants.
7. Run automated tests and resolve regressions without weakening existing acceptance criteria.
8. Verify the production build and deployment configuration.
9. Prepare test accounts, demonstration data and README documentation.
10. Complete a final end-to-end demonstration using all three roles.
11. Finish with a phase report containing:
    - **Done:** Functionality integrated and completed.
    - **Verified:** Commands executed and their actual results.
    - **Gaps:** Remaining defects or incomplete acceptance checks.
    - **Security:** Authorization and examination-integrity findings.
    - **Deployment:** Actual build and deployment status.
    - **Handoff:** Final repository and demonstration readiness.

**Deliverable:** A fully integrated, tested and deployable Evalify examination management system, with all agreed core and secondary features working together and ready for competition demonstration.
