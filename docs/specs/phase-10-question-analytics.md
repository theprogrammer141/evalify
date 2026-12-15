# Phase 10 --- Question analytics

**Goal.** Examiners can understand how candidates performed on
individual questions and identify questions that may be too difficult,
misleading, or poorly understood.

The analytics must be based on actual submitted examination responses,
not fabricated statistics or static demonstrations. They should help
examiners evaluate question quality while making clear what the
available data can and cannot establish.

## Build

### 10.1 Question analytics workspace

Create an analytics area for examiners.

-   Allow an examiner to select an examination they are authorized to
    manage.
-   Show an examination-level overview and a question-by-question
    performance table.
-   Provide a detailed view for an individual question.
-   Allow filtering by question type, category or topic, and configured
    difficulty where those fields already exist.
-   Clearly identify questions with insufficient response data.
-   Keep all examination and question data scoped to the examiner's
    existing permissions.

### 10.2 Examination-level overview

For the selected examination, show useful summary information derived
from eligible attempts, such as:

-   Total questions.
-   Questions with eligible responses.
-   Questions with the highest unanswered rates.
-   Questions with the highest incorrect-response rates.
-   Questions with the highest and lowest observed difficulty.
-   Average marks per question, where the question type and grading data
    make that calculation meaningful.

Do not represent a question with no eligible responses as having zero
candidate performance. Show that there is no response data.

### 10.3 Question-level performance

For each question, calculate and display the metrics that are meaningful
for its type:

-   Number of eligible attempts/responses.
-   Number answered.
-   Number unanswered.
-   Number correct and incorrect, where objective grading applies.
-   Response rate.
-   Correct-response rate and incorrect-response rate, where applicable.
-   Average marks awarded, where grading data supports it.

For objectively graded questions, calculate the observed difficulty
index as:

\[ P =
`\frac{\text{Number of correct responses}}{\text{Number of eligible responses}}`{=tex}
\]

A higher value means the question was easier for the observed cohort; a
lower value means it was harder.

For written-response questions, calculate a normalized average score
only from graded responses:

\[ P_w = `\frac{\text{Sum of marks awarded}}`{=tex}
{`\text{Number of graded eligible responses}`{=tex}
`\times `{=tex}`\text{Maximum marks}`{=tex}} \]

Apply the existing grading rules:

-   Single-answer MCQs use the system's existing objective grading
    result.
-   Multiple-select questions are correct only when the submitted
    selection matches the correct set under the existing grading rules.
-   Written responses use marks awarded by the examiner.
-   Ungraded written responses must not be treated as zero marks.

These are descriptive measures of the observed cohort, not definitive
judgments about question quality.

### 10.4 Answer distribution

Show response distributions appropriate to each question type.

**Single-answer MCQ**

-   Show the count and percentage of eligible responses for each option.
-   Identify the correct option in the examiner-facing analytics view.
-   Keep the denominator consistent and state it clearly.

**Multiple-select**

-   Show correct and incorrect response counts.
-   Where the stored response data supports it, show commonly selected
    options and frequent incorrect selections.
-   Do not imply that an individual option is correct or incorrect
    independently when correctness depends on the complete selected set.

**Written response**

-   Show the distribution of awarded scores, average score, and counts
    of graded and ungraded responses.
-   Do not expose candidate identities or individual written responses
    in aggregate analytics by default. Individual response review
    remains part of the existing grading workflow.

### 10.5 Compare and filter questions

Allow examiners to compare questions using supported metrics.

-   Sort by question number, correct-response rate, unanswered rate, or
    average marks where applicable.
-   Filter by question type, category or topic, and configured
    difficulty where those fields exist.
-   Display configured difficulty separately from observed difficulty.
-   Do not overwrite or reinterpret the question's configured difficulty
    based on analytics.

For example, a question configured as EASY may have a low observed
correct-response rate. Show both values rather than silently changing
the configured value.

### 10.6 Eligibility and data safeguards

Analytics must use a consistent definition of eligible attempts and
responses.

-   Include officially submitted and auto-submitted attempts.
-   Exclude sandbox attempts.
-   Exclude attempts that were never started.
-   Treat unanswered questions separately from incorrect answers.
-   Distinguish questions with no eligible response data from questions
    with a zero correct-response rate.
-   Exclude ungraded written responses from score averages.
-   Use the question snapshot and marking rules stored with the attempt,
    not the current question-bank version.
-   Recalculate authoritative metrics on the server. Do not accept
    client-supplied aggregate values.
-   Show the eligible sample count alongside performance metrics.
-   Require at least five eligible responses before presenting a
    performance classification. Below that threshold, raw counts may be
    shown with a clear limited-data label.
-   Treat all analytics as descriptive. Do not automatically change
    question difficulty, remove questions, alter marks, or penalize
    candidates based on these metrics.

### 10.7 Integration and access

-   Examiners can view analytics only for examinations within their
    existing authority.
-   Administrators may view analytics only where the existing permission
    model explicitly allows it.
-   Candidates must not have access to examiner analytics.
-   Reuse existing question, attempt snapshot, answer, and grading
    records. Do not introduce a separate analytics data model unless the
    existing architecture demonstrates that one is necessary.
-   Analytics must reflect finalized response and grading data.
-   Editing a question-bank question must not rewrite analytics for
    historical attempts that contain an earlier question snapshot.
-   Clearly indicate when written grading is pending or when the
    available data is incomplete.

## Constraints

-   Use real examination and response data. Do not add sample statistics
    or static demonstration values to production views.
-   Preserve the question snapshots and grading rules associated with
    each attempt.
-   Exclude sandbox and never-started attempts from analytics.
-   Enforce authorization on the server, not only in the interface.
-   Keep calculation rules in a centralized server-side service so that
    the same metric has the same meaning across views.
-   Use database aggregation or other efficient queries for larger
    examinations; avoid loading every response into the client.
-   Do not present misleading percentages when the denominator is zero
    or the sample is too small.
-   Do not automatically modify questions, exams, marks, or candidate
    outcomes.
-   Keep historical analytics stable when the reusable question bank
    changes.
-   Avoid exposing unnecessary candidate-identifying information.
-   Do not introduce paid services or external analytics dependencies.

## Acceptance checks

1.  An authorized examiner can open analytics for an examination they
    manage.
2.  An examiner cannot access analytics for another examiner's
    examination without permission.
3.  Examination-level statistics reflect official submitted and
    auto-submitted attempts.
4.  Sandbox and never-started attempts are excluded.
5.  Single-answer MCQ option counts and percentages are accurate.
6.  Multiple-select correctness follows the existing exact-set grading
    rules.
7.  Written-response averages use examiner-awarded marks.
8.  Ungraded written responses are excluded from score averages and are
    not counted as zero.
9.  Unanswered questions are reported separately from incorrect answers.
10. A question with no eligible responses displays an appropriate
    no-data state.
11. Observed difficulty calculations use the defined formulas and
    correct denominators.
12. Small samples are clearly labelled as limited data.
13. Examiners can filter and sort questions using the supported fields
    and metrics.
14. Configured difficulty and observed difficulty are displayed
    separately.
15. Editing a question-bank question does not change analytics for
    attempts that use an earlier snapshot.
16. Analytics reflect newly submitted attempts and newly finalized
    written grading.
17. Unauthorized users cannot access analytics through either the
    interface or API.
18. All displayed statistics are calculated from real database records,
    not hardcoded values.

## Tests required

-   Examination-level aggregation across eligible attempts.
-   Exclusion of sandbox and never-started attempts.
-   Single-answer MCQ option distribution and percentage calculations.
-   Multiple-select exact-set correctness.
-   Written-response average-score calculation.
-   Exclusion of ungraded written responses from score calculations.
-   Correct distinction between unanswered and incorrect responses.
-   No-response and insufficient-sample states.
-   Minimum sample threshold behavior.
-   Use of historical question snapshots and associated grading rules.
-   Authorization for examination and question analytics endpoints.
-   Filtering and sorting behavior.
-   Analytics updates after submission and finalized grading.
-   Aggregation accuracy and query performance on examinations with many
    attempts.

## Not in this phase

-   AI-generated question-quality recommendations.
-   Automatic difficulty adjustment or automatic question removal.
-   AI question rewriting.
-   Predictive candidate performance modelling.
-   Psychometric or item-response-theory analysis.
-   Cheating detection or candidate punishment.
-   Cross-institution benchmarking.
-   Public sharing of examination analytics.
-   Business-intelligence exports or advanced reporting integrations.
-   Candidate-facing analytics.
-   Changes to marking schemes or grading rules based on analytics.

## Agent workflow

1.  Read `AGENTS.md`, `project-doc.md`, `requirements.md`, and the
    relevant phase specification.
2.  Inspect the existing question bank, attempt snapshots, answer
    records, and grading services before designing the analytics.
3.  Post an implementation plan of no more than 15 lines.
4.  Confirm the eligible attempt states, formulas, denominators, and
    aggregation rules before implementation.
5.  Build in this order:
    -   Analytics workspace and examination selector.
    -   Examination-level overview.
    -   Per-question performance metrics.
    -   Answer distributions.
    -   Filtering and comparison.
    -   Insufficient-data and privacy safeguards.
6.  Complete the work in the agreed sequence; do not begin unrelated
    later-phase work.
7.  After each subpart, run:
    -   `npm run lint`
    -   `npm run typecheck`
    -   `npm test`
8.  Respect frozen files and shared-file ownership rules defined by the
    project.
9.  Verify the acceptance checks using real test records, including edge
    cases and authorization failures.
10. Report:
    -   **Done:** what was implemented.
    -   **Verified:** commands and checks that passed.
    -   **Gaps and spec questions:** anything incomplete or requiring
        clarification.
    -   **Handoff notes:** relevant implementation details for the next
        phase.

## Deliverable

A functional question analytics module that provides examination
summaries, per-question performance metrics, answer distributions,
observed difficulty, and filtering/comparison tools using authorized,
real examination data.
