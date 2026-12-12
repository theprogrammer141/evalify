# Phase 9 — Bulk data import

**Goal.** Examiners can prepare questions and enroll candidates in bulk using CSV or JSON files. They can validate the data, preview what will be imported, understand every error, and commit valid data safely. Invalid records must never be presented as successfully imported.

## Build

### 9.1 Import workspace

Add a bulk-import area to the examiner workspace.

It must support two import types:

- **Question import** — add questions to an authorized examination's question bank.
- **Candidate import** — identify candidates and enroll them in an authorized examination.

For each import type, provide:

- CSV and JSON file support.
- A downloadable template or clearly documented file format.
- Required fields and accepted values.
- A validation and preview step before anything is saved.
- A record of previous imports and their outcomes.

Only authenticated examiners with the appropriate authority over the target examination may import its data.

### 9.2 Question import

Support these question types:

- **Single-answer multiple choice:** question text, options, one correct option, marks, category/topic, and difficulty.
- **Multiple-select:** question text, options, the set of correct options, marks, category/topic, and difficulty.
- **Written response:** question text, maximum marks, category/topic, and difficulty.

Validate every question before it can be imported:

- Question text must not be empty.
- The question type must be supported.
- Choice questions must have valid options.
- A single-answer question must have exactly one correct option.
- A multiple-select question must have at least one correct option.
- Every correct-option reference must point to an option that exists in that question.
- Marks must be positive and conform to the question-bank rules.
- Category, topic, and difficulty values must follow the existing question-bank rules.

Reuse the existing question validation, service, and persistence logic. Do not create a second question model or a separate set of validation rules for imports.

### 9.3 Candidate import and enrollment

Candidate imports must support the fields needed to identify a candidate and enroll them in the selected examination, including:

- Candidate name.
- Candidate email address.
- Existing candidate account identifier, where applicable.
- Required examination enrollment information.

Validation must:

- Check that email addresses are valid.
- Identify candidates who already have accounts.
- Detect duplicate candidates within the uploaded file.
- Detect candidates who are already enrolled in the selected examination.
- Enforce the examiner's authority over the target examination.
- Follow the existing account-creation rules when a candidate account does not yet exist.

Do not expose credentials, generate insecure default passwords, or place passwords in import files or import reports. Importing candidates must not create examination attempts.

### 9.4 Validation and preview

Before committing an import, show a preview with:

- Total records.
- Valid records.
- Invalid records.
- Duplicate records.
- Row-level and field-level validation errors.

Make each error understandable and actionable. Identify the affected row and field, explain what is wrong, and indicate what needs to be corrected.

The preview is not proof that the data can be committed. The server must repeat validation when the user confirms the import.

**All-or-nothing rule:** if an import contains invalid records, do not partially import the valid records. The examiner must correct the file and submit it again. Duplicate handling must be explicit and must not silently create duplicate records.

### 9.5 Confirmation and persistence

After a successful preview, require an explicit confirmation before saving.

On confirmation:

- Revalidate the submitted data on the server.
- Persist the import within a database transaction.
- Commit all records together or commit none of them.
- Enforce uniqueness and authorization rules at the persistence boundary.
- Return a clear result showing what was imported and whether anything was rejected.

Protect against repeated submissions. Retrying the same request must not create duplicate questions, accounts, or enrollments.

### 9.6 Import history

Provide an import-history view scoped to the examiner's authorized examinations.

For each import, record and display:

- Import type.
- Target examination, where applicable.
- Examiner who initiated it.
- Original filename.
- Total, successful, invalid, and duplicate record counts.
- Final outcome.
- Timestamp.

Do not retain uploaded files indefinitely unless there is a clear product requirement and an approved retention policy. Store only the information needed for the import history and audit trail.

Users must not be able to view another examiner's restricted import history or import details for examinations outside their authority.

## Constraints and implementation rules

- Reuse existing question, candidate, account, and enrollment services wherever possible.
- Use Zod schemas for server-side validation and keep import validation consistent with the rest of the application.
- Treat uploaded files and all their contents as untrusted input.
- Enforce reasonable file-size and record-count limits.
- Reject malformed files and unsupported formats with clear messages.
- Use database transactions for the commit operation.
- Enforce authorization on the server; hiding UI controls is not sufficient.
- Do not bypass the data-access layer or write directly to the database from UI components.
- Preserve the integrity of existing examination and attempt snapshots. Importing or editing question-bank data must not change questions already snapshotted into an active or completed attempt.
- Keep imports separate from the exam sandbox. Sandbox data must never enter official question banks, candidate accounts, enrollments, attempts, results, or analytics.
- Do not introduce paid services or dependencies for this phase.

## Acceptance criteria

1. An examiner can import valid questions from a CSV file.
2. An examiner can import valid questions from a JSON file, including all three supported question types.
3. Successfully imported questions appear in the correct question bank and can be assigned to an examination.
4. Invalid question data is rejected with clear row-level and field-level errors.
5. An examiner can preview candidate records before enrollment.
6. Existing candidate accounts are identified and are not duplicated.
7. Duplicate candidates and existing enrollments are identified or rejected according to the existing uniqueness rules.
8. An examiner cannot import candidates or questions into an examination outside their authority.
9. An import containing invalid records does not partially commit valid records.
10. Retrying an import does not create duplicate records.
11. Imports do not alter question snapshots in existing attempts.
12. Import history accurately records the type, target, counts, outcome, examiner, and timestamp.
13. Unauthorized users cannot access import operations or restricted import history.
14. Malformed, oversized, and unsupported files are rejected safely.
15. The feature persists real records in the database; a successful preview alone does not count as an import.

## Testing

Cover at least:

- CSV and JSON parsing.
- All supported question types.
- Missing fields, invalid values, and incorrect correct-option references.
- Duplicate rows and existing records.
- Candidate account matching and enrollment uniqueness.
- Examiner ownership and authorization boundaries.
- All-or-nothing transaction behavior.
- Repeated requests and retry safety.
- File-size and record-count limits.
- Preservation of existing attempt snapshots.
- Import-history accuracy and access control.

## Out of scope

Do not implement these as part of Phase 9:

- Bulk examination creation or publication.
- Bulk grading or result publication.
- XLSX or other spreadsheet formats beyond CSV.
- External LMS integrations.
- Automatic invitation or email campaigns.
- Automatic password generation or password distribution.
- AI question generation or automatic correction of uploaded data.
- Spreadsheet editing inside Evalify.
- Importing historical attempts or results.
- Export workflows.

## Implementation workflow

1. Read `AGENTS.md`, `docs/project-doc.md`, and the relevant existing phase specifications before changing code.
2. Inspect the current question-bank, candidate, account, enrollment, authorization, and data-access implementations.
3. Write a short implementation plan (no more than 15 lines) identifying the files and services that need to change.
4. Agree on the import schemas, validation behavior, duplicate policy, and transaction boundary before implementation.
5. Implement the import workspace and file parsing.
6. Implement question validation and preview using existing question rules.
7. Implement candidate matching, validation, and enrollment preview.
8. Implement the transactional confirmation and persistence flow.
9. Implement import history and its authorization rules.
10. After each meaningful step, run the relevant checks. At minimum, run `npm run lint`, `npm run typecheck`, and `npm test` before declaring the phase complete.
11. Respect shared or frozen files and request approval before changing them when required by `AGENTS.md`.
12. Verify every acceptance criterion and report any gaps honestly.

## Completion report

When Phase 9 is complete, report:

- **Done:** features implemented.
- **Verified:** tests and acceptance criteria that passed.
- **Gaps:** anything incomplete, failing, or not verified.
- **Handoff:** anything the next phase needs to know.

**Deliverable:** a working, tested bulk-import workflow for question-bank data and candidate enrollment, with validation, preview, safe transactional commits, duplicate protection, and import history.
