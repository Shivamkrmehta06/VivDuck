# How VivDuck evaluates an answer

A student submits a written explanation. VivDuck records an initial score, asks three follow-up questions and shows what changed. A teacher can inspect the answer and record an independent score.

```mermaid
flowchart TD
    A[Flutter client] -->|Live requests| B[Express API]
    A -->|Mock mode| C[Bundled examples]
    B --> D{Grading mode}
    D -->|Live| E[Gemini]
    D -->|Local demo| F[Keyword matching]
    E --> G[Check quotes and calculate marks]
    F --> G
    G --> H[Three viva questions]
    H --> I[Report and teacher review]
    B <--> J[(Session and account storage)]
```

## What earns a mark?

The rubric defines the expected points and their relative weights. The model proposes a label and quotes the student's answer. The [scoring code](../backend/ai/scoring.js) checks the quote against the submitted text after normalizing case, spacing and punctuation. If it cannot find the quote, it removes the credit and records the reason.

A solid point receives its full weight, a partial point receives half, and a missing point receives zero. The score is the earned weight divided by the total weight, rounded to a whole percentage. The app converts that percentage to marks in half-mark increments.

For example, the [binary search rubric](../shared/rubrics/binary_search.json) has six criteria worth 13 weight units in total. Imagine the student explains the sorting prerequisite and midpoint comparison fully, partially explains how the range shrinks and omits the remaining criteria. That earns 3 + 3 + 1 = 7 units. The result is 54%, or 5.5 out of 10. This is a worked example, not a measured student result.

## Why ask follow-up questions?

A student may know that the list must be sorted without understanding why. A probe asks for the reasoning. A what-if question changes the conditions. A third question asks the student to identify a false claim. The report distinguishes the initial answer from the additional evidence provided during the viva.

Two grading runs can disagree. A difference above 10 percentage points triggers review. Pasting, time away from the app, late replies and matches to markers embedded in copied questions can also trigger review. These signals can have innocent explanations. Teachers should review the underlying work before drawing conclusions.

## Where to look in the code

| Responsibility | Implementation |
|---|---|
| Answer entry and viva state | [Flutter viva screens](../app/lib/viva) |
| Teacher reports and review | [Teacher screens](../app/lib/report_teacher) |
| API routes and role checks | [Express application](../backend/server/app.js) |
| Rubric generation and model calls | [Grading engine](../backend/ai/index.js) |
| Offline grading | [Keyword grader](../backend/ai/keyword.js) |
| Memory or file persistence | [Local store](../backend/server/store.js) |
| PostgreSQL persistence | [Database store](../backend/server/pg_store.js) |
| Request and response examples | [Shared contracts](../shared/contracts) |

## Data and evaluation boundaries

Mock mode uses local examples. Live grading and transcription send submitted content to the configured model service. Use synthetic or approved, de-identified work for demonstrations. Avoid real student identifiers and private exam material. Configure a teacher invite code before allowing public registration.

The dashboard compares the teacher's marks with the initial score for sessions that have a teacher score. The agreement metric counts pairs within ten percentage points. A small example dataset cannot establish grading accuracy across courses or languages.
