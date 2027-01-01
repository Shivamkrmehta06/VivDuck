# VivDuck

**Rubric-based assessment and follow-up vivas for written answers**

[Project walkthrough (PDF)](docs/VivDuck-How-It-Works.pdf) · [Architecture and scoring](docs/Architecture.md) · [Flutter setup](app/BUILD.md)

## Abstract

A student can write that binary search runs in logarithmic time without being able to explain why the input must be sorted. VivDuck pairs an initial written answer with a short viva so a teacher can see both the original reasoning and what the student clarified later.

Students type an answer or upload handwriting or a document. Gemini proposes a label and a supporting quotation for each rubric point. The server checks whether each quotation appears in the student's work and calculates the weighted score. Teachers can inspect the evidence, review uncertain cases and compare the initial score with their own marks.

## Problem and objectives

A single total can hide missing concepts. Reviewing every written answer and asking individual follow-up questions also takes time. VivDuck explores three ways to support that review.

1. Show which parts of the answer earned credit and which concepts need more work.
2. Ask the student to explain a weak point, apply the idea to a different situation and evaluate a false claim.
3. Give teachers a review queue, per-question reports and a class summary. Teachers can also check transcriptions of multi-question answer sheets before grading.

## Screens from the demo

| Student view | Teacher view |
| --- | --- |
| [![Binary search question and answer editor](docs/screenshots/student.png)](docs/screenshots/student.png) | [![Sample class summary and review queue](docs/screenshots/teacher.png)](docs/screenshots/teacher.png) |
| Open a subject, select a question and submit an explanation. | Inspect flagged responses and compare scores with teacher marks. |

The screenshots use fictional accounts and sample answers. The agreement percentage illustrates the dashboard and does not measure the system's accuracy on real exams.

## Try it without an API key

Use Flutter with Dart 3.12.1 or later in the 3.x series and Chrome. The Docker build pins Flutter 3.44.1. Start in the repository root.

~~~sh
cd app
flutter pub get
flutter run -d chrome --dart-define=API_BASE_URL=mock
~~~

1. Choose **Demo student**. Under **Algorithms**, open **Binary search**.
2. Explain how a sorted list lets you discard half of the search range. Submit the answer, then complete the three follow-ups.
3. Compare the initial and final reports. Sign out and choose **Demo teacher** to inspect the sample review queue.

Mock mode uses bundled examples and simulated responses. It needs no backend. For live rubric generation, handwriting transcription or a shared class database, use the server setup below.

## Run the full application

Use Node.js 20 or later, npm and Flutter. From the repository root, install dependencies and create a local configuration if one does not exist.

~~~sh
(cd backend && npm ci && cp -n .env.example .env)
(cd app && flutter pub get && flutter build web --release --dart-define=API_BASE_URL=same-origin)
~~~

In `backend/.env`, set `LLM_API_KEY` for Gemini and set a private `TEACHER_INVITE_CODE` before enabling access for others. For a local keyword-grading demo, leave the model keys empty and set `OFFLINE_GRADER=true`. Without either option the server starts but grading returns HTTP 503.

~~~sh
(cd backend && npm start)
~~~

Open [the app](http://localhost:8000) and register an account. Check [the health endpoint](http://localhost:8000/health) for the active grading and storage modes. Keep secrets and student records outside version control.

## Architecture

| Component | Responsibility |
| --- | --- |
| [Flutter client](app/lib) | Answer entry, timed viva, reports and teacher dashboard |
| [Three.js scene](app/scene) | Interactive web pond with a Flutter fallback |
| [Express API](backend/server) | Authentication, sessions, answer sheets and storage |
| [Grading engine](backend/ai) | Model calls, evidence checks, scoring and offline grading |
| [Shared contracts](shared/contracts) and [rubrics](shared/rubrics) | Request and response examples and weighted sample questions |

See the [data flow and worked scoring example](docs/Architecture.md) for a step-by-step explanation.

## Tests

Run each command from the repository root. The backend suite includes an embedded PostgreSQL test run. The mock tests do not require Gemini credentials.

~~~sh
(cd backend && npm ci && npm test)
(cd app && flutter pub get && flutter analyze && flutter test --dart-define=API_BASE_URL=mock)
(cd app/scene && npm ci && npm test)
~~~

## Limitations and future work

```bash
docker build -t vivduck .
docker run -p 8000:8000 -e LLM_API_KEY=your-key -e MAIL_USER=you@gmail.com -e MAIL_APP_PASSWORD=your-app-password -v vivduck-data:/data vivduck
```
- Evidence checks verify that a quotation exists. A model can still misinterpret its meaning. Teachers should check the rubric, transcription and flagged responses.
- Timing, copied text and app-switching signals need context. They cannot establish misconduct on their own.
- Uploads are limited to 3 MB per request. Use fictional or approved, de-identified data for demonstrations.
- Future evaluation should compare results with independent teacher ratings across subjects and languages, measure transcription errors and examine false positives in review flags.

## Deployment

1. Storage: add a Postgres database (Neon) and connect it, which sets `DATABASE_URL`.
2. Settings > Environment Variables: add `LLM_API_KEY`, `TEACHER_INVITE_CODE`, `MAIL_USER` and `MAIL_APP_PASSWORD` (see Email codes).
3. Redeploy, then open `/health`. It should show `"ai":"gemini"` and `"store":"postgres"`.
Build the Docker image from the repository root. The following example expects `LLM_API_KEY` and `TEACHER_INVITE_CODE` in your shell environment.

~~~sh
docker build -t vivduck .
docker run -p 8000:8000 -e LLM_API_KEY -e TEACHER_INVITE_CODE -v vivduck-data:/data vivduck
~~~

**Render:** push to GitHub, then New > Blueprint and pick the repo. `render.yaml` sets everything up; paste your Gemini key and Gmail settings and pick a teacher invite code when asked. The same image runs on Google Cloud Run, Fly.io or Railway; set `LLM_API_KEY`, and mount a volume at `/data` if you want sessions to survive restarts.
For Vercel, use [vercel.json](vercel.json) and set `DATABASE_URL` for PostgreSQL, the model key and the teacher invite code. For Render, use [render.yaml](render.yaml) and configure persistent storage if sessions must survive restarts. Leave sample sessions and demo accounts disabled on shared deployments.

See [the environment template](backend/.env.example) for server settings and [the client build guide](app/BUILD.md) for Android and iOS setup.

### Email codes

Signing up, logging in and resetting a password each need a 6-digit code sent by email. Gmail sends them, about 500 a day:

1. Use a Gmail account made for VivDuck and turn on 2-Step Verification.
2. Create an app password at https://myaccount.google.com/apppasswords.
3. Set `MAIL_USER` to the address and `MAIL_APP_PASSWORD` to the app password.

Without them, a local server prints each code in its terminal, and a deployed one refuses signups and logins.

### Settings

| Variable | Default | |
|----------|---------|-|
| `LLM_API_KEY` | (empty) | Gemini API key. Required for grading. `GEMINI_API_KEY` also works. |
| `TEACHER_INVITE_CODE` | (empty) | When set, registering as a teacher needs this code. Students never do. Empty means anyone can register as a teacher. |
| `MAIL_USER`, `MAIL_APP_PASSWORD` | (empty) | Gmail address and app password that send the sign-in codes. Required on a deployed server. |
| `LLM_MODEL` | `gemini-flash-lite-latest` | Any Gemini model with structured output. The lite model has the most free-tier headroom. |
| `LLM_FALLBACK_MODELS` | `gemini-3.5-flash-lite,gemini-flash-latest` | Tried in turn when a model is busy (503) or out of quota (429). |
| `DATABASE_URL` | (empty) | Postgres address. When set, everything is saved there instead of `DATA_DIR`. Required on Vercel. `POSTGRES_URL` also works. |
| `DATA_DIR` | `/data` in Docker | Where accounts and sessions are saved. Empty means memory only. |
| `PUBLIC_DIR` | `/srv/public` in Docker | The Flutter web build to serve at `/`. |
| `SEED_SAMPLES` | `false` | `true` adds 14 made-up sample sessions to the dashboard. |
| `SEED_DEMO_ACCOUNTS` | `false` | `true` adds the demo logins above. |
| `OFFLINE_GRADER` | `false` | `true` grades by keyword matching instead of Gemini. |
| `AI_RATE_PER_MINUTE` | `40` | Per-IP limit on the AI routes. |
## Development note

AI coding tools assisted with development and documentation. The application's runtime use of Gemini is described separately in the [architecture notes](docs/Architecture.md).
