// HTTP routes for every contract in shared/contracts/, plus the Flutter web
// build when PUBLIC_DIR exists (one service serves both).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import { z } from 'zod';

import { createEngine, AiError, AiBillingError, AiKeyError, AiNotConfigured } from '../ai/index.js';
import { rubrics as defaultRubrics, questionOf, rubricFromDraft } from '../ai/rubrics.js';
import { agreement, marksOf, verifyPoints, hasTrapPhrase, withIntegrity, studentReview, followUpLimit, FOLLOW_UP_GRACE_S } from '../ai/scoring.js';
import { Store } from './store.js';
import { makeCodes, CodeError } from './codes.js';
import { makeMailer } from './mail.js';
import {
  attachUser,
  requireTeacher,
  hashPassword,
  checkPassword,
  newId,
  newToken,
  publicUser,
  DEMO_ACCOUNTS,
  DEMO_PASSWORD,
} from './auth.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const SAMPLES_FILE = path.resolve(here, '../../shared/contracts/04_teacher_summary.json');
const DEFAULT_PUBLIC_DIR = path.resolve(here, '../../app/build/web');

const FOLLOW_UPS = 3;
/** Longer than any request may take (300 s on Vercel), so a lock only runs out when its request died. */
const LOCK_MS = 330_000;
/** One upload (photos or PDFs) for one answer or one answer sheet. */
const MAX_PAGES = 10;
// Base64 adds a third, and Vercel refuses requests over 4.5 MB.
const MAX_UPLOAD_BYTES = 3 * 1024 * 1024;
/** Questions on one answer sheet. */
const MAX_SHEET_QUESTIONS = 10;
const UPLOAD_PATHS = new Set(['/transcribe', '/teacher/sheets/read']);

const TAKEN = 'An account with this email already exists.';
const ERR = {
  invalid: 'request body is invalid',
  notFound: 'session not found',
  inProgress: 'viva is still in progress',
  duck: 'The duck is having trouble thinking. Please try again.',
  photo: 'Please upload a JPEG or PNG photo under 3 MB.',
  document: 'Please upload up to 10 JPEG or PNG pages or a PDF, under 3 MB in all.',
  notAQuestion:
    "That doesn't look like a question the duck can grade. Write a question that asks for an explanation in a few sentences or paragraphs.",
  noWriting: "We couldn't find any writing in that photo. Try again with the page filling the frame.",
  noAnswers: "We couldn't find answers to any of the chosen questions on that sheet. Check the questions and the pages, then try again.",
};

// ── Request bodies ───────────────────────────────────────────────────────────

const TranscriptionInfo = z.object({
  legibility: z.enum(['clear', 'unclear']),
  confidence: z.number().min(0).max(1),
  edited: z.boolean().default(false),
});
const CustomQuestion = z.object({
  prompt: z.string().trim().min(10).max(3000),
  subject: z.string().trim().max(60).nullish(),
});
/** Times the student left the app while answering (each 2 s or more), and for how long in all. */
const Away = z.object({
  count: z.number().int().min(0).max(10000),
  ms: z.number().int().min(0).max(86400000),
});
const CreateSession = z.object({
  student_name: z.string().trim().min(1).max(100),
  question_id: z.string().nullish(),
  custom_question: CustomQuestion.nullish(),
  answer_text: z.string().trim().min(1).max(12000),
  source: z.enum(['typed', 'photo', 'document']).default('typed'),
  pasted: z.boolean().default(false),
  transcription: TranscriptionInfo.nullish(),
  away: Away.nullish(),
});
const DraftRequest = z.object({
  prompt: z.string().trim().min(10).max(3000),
  subject: z.string().trim().max(60).nullish(),
  marks: z.number().int().min(1).max(100).default(10),
  model_answer: z.string().trim().max(8000).nullish(),
});
/** The rubric as the teacher edits it; rubricFromDraft turns it into the stored shape. */
const QuestionDraft = z.object({
  title: z.string().trim().min(1).max(80),
  subject: z.string().trim().max(60).default(''),
  prompt: z.string().trim().min(10).max(3000),
  marks: z.number().int().min(1).max(100).default(10),
  points: z
    .array(
      z.object({
        statement: z.string().trim().min(3).max(400),
        weight: z.number().int().min(1).max(3),
        hint: z.string().trim().max(300).default(''),
        probe: z.string().trim().max(400).default(''),
      }),
    )
    .min(2)
    .max(10),
  trap: z.object({ false_claim: z.string().trim().min(5).max(400), truth: z.string().trim().min(5).max(500) }),
  what_if: z.string().trim().min(5).max(400),
});
const Turn = z.object({ text: z.string().trim().min(1).max(6000), pasted: z.boolean().default(false), away: Away.nullish() });
const Register = z.object({
  name: z.string().trim().min(1).max(100),
  email: z.string().trim().email(),
  password: z.string().min(8).max(200),
  role: z.enum(['student', 'teacher']),
  invite_code: z.string().trim().max(200).nullish(),
});
const Login = z.object({ email: z.string().trim().min(1), password: z.string().min(1) });
const Code = z.string().transform((s) => s.replace(/\s/g, '')).pipe(z.string().regex(/^\d{6}$/));
const Verify = z.object({ challenge_id: z.string().min(1).max(100), code: Code });
const Resend = z.object({ challenge_id: z.string().min(1).max(100) });
const Forgot = z.object({ email: z.string().trim().email() });
const Reset = Verify.extend({ new_password: z.string().min(8).max(200) });
const ProfileUpdate = z.object({ name: z.string().trim().min(1).max(100) });
const PasswordChange = z.object({ current_password: z.string().min(1), new_password: z.string().min(8).max(200) });
const TeacherScore = z.object({
  score: z.number().int().min(0).max(100),
  note: z.string().max(2000).nullish(),
});
const Upload = z.object({
  image_base64: z.string().min(1),
  mime_type: z.enum(['image/jpeg', 'image/png', 'application/pdf']),
});
/** One photo (image_base64 + mime_type), or several pages / a PDF (pages). */
const Transcribe = z.object({
  question_id: z.string().nullish(),
  /** The student's own question, if typed; without either, it is read from the page. */
  question_text: z.string().trim().max(3000).nullish(),
  image_base64: z.string().min(1).nullish(),
  mime_type: z.enum(['image/jpeg', 'image/png']).nullish(),
  pages: z.array(Upload).min(1).max(MAX_PAGES).nullish(),
});
const SheetRead = z.object({
  question_ids: z.array(z.string()).min(1).max(MAX_SHEET_QUESTIONS),
  pages: z.array(Upload).min(1).max(MAX_PAGES),
});
const SheetGrade = z.object({
  student_name: z.string().trim().min(1).max(100),
  answers: z
    .array(
      z.object({
        question_id: z.string(),
        text: z.string().trim().max(12000).default(''),
        transcription: TranscriptionInfo.nullish(),
      }),
    )
    .min(1)
    .max(MAX_SHEET_QUESTIONS),
});

// ── Small helpers ────────────────────────────────────────────────────────────

/** Fixed-window limit per IP, to keep a public demo from burning the AI quota. */
function rateLimit({ perMinute }) {
  const hits = new Map();
  return (req, res, next) => {
    const now = Date.now();
    const key = req.ip;
    const h = hits.get(key);
    if (!h || now - h.start > 60_000) {
      hits.set(key, { start: now, n: 1 });
      if (hits.size > 5000) hits.clear();
      return next();
    }
    if (++h.n > perMinute) return res.status(429).json({ error: 'Too many requests. Please wait a minute and try again.' });
    next();
  };
}

/**
 * Decodes uploaded pages for the model, or null when one is empty or they are
 * too big together.
 */
function filesOf(pages) {
  let total = 0;
  const files = [];
  for (const p of pages) {
    const data = p.image_base64.replace(/^data:[^,]*,/, '');
    const n = Buffer.from(data, 'base64').length;
    if (n === 0) return null;
    total += n;
    files.push({ data, mimeType: p.mime_type });
  }
  return total <= MAX_UPLOAD_BYTES ? files : null;
}

async function seedSamples(store) {
  if (!fs.existsSync(SAMPLES_FILE)) return;
  const rows = JSON.parse(fs.readFileSync(SAMPLES_FILE, 'utf8')).response.sessions;
  for (const row of rows) {
    const { teacher_score, ...summary } = row;
    await store.addSession({ id: row.session_id, sample: true, done: true, row: summary, teacher_score });
  }
}

async function seedDemoAccounts(store) {
  for (const a of DEMO_ACCOUNTS) {
    if (!(await store.userByEmail(a.email))) await store.addUser({ ...a, password: hashPassword(DEMO_PASSWORD) });
  }
}

/** Adds the optional sample sessions and demo logins. Safe to run again. */
export async function seedStore(
  store,
  { samples, demoAccounts } = { samples: process.env.SEED_SAMPLES === 'true', demoAccounts: process.env.SEED_DEMO_ACCOUNTS === 'true' },
) {
  if (samples) await seedSamples(store);
  if (demoAccounts) await seedDemoAccounts(store);
}

// ── App ──────────────────────────────────────────────────────────────────────

export function createApp({
  engine = createEngine(),
  store = new Store(process.env.DATA_DIR || null),
  rubrics = defaultRubrics,
  publicDir = process.env.PUBLIC_DIR ?? DEFAULT_PUBLIC_DIR,
  limits = { aiPerMinute: Number(process.env.AI_RATE_PER_MINUTE ?? 40), emailsPerMinute: 60 },
  teacherInviteCode = process.env.TEACHER_INVITE_CODE || null,
  /** Told about work that goes on after the response, so a serverless host keeps running for it. */
  background = () => {},
  /** Sends the email codes; null when this server has no email set up. */
  mailer = makeMailer(),
  now = Date.now,
} = {}) {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(cors());
  app.use(express.json({ limit: '5mb' }));
  app.use(attachUser(store));
  const aiLimit = rateLimit({ perMinute: limits.aiPerMinute });
  // A whole class may share one address, so this is only against floods.
  const mailLimit = rateLimit({ perMinute: limits.emailsPerMinute });
  const codes = makeCodes({ store, mailer, background, now });

  const parse = (schema, body) => {
    const r = schema.safeParse(body ?? {});
    return r.success ? r.data : null;
  };

  /** A preset rubric, or one a teacher or student wrote (kept after deletion for old sessions). */
  const rubricOf = async (id) => (id ? (rubrics.get(id) ?? (await store.question(id))?.rubric ?? null) : null);

  /**
   * Questions students can pick, newest teacher questions first. For a signed-in
   * user each one carries best_score: their best finished result on it, or null
   * when they haven't finished it yet.
   */
  async function questionList(user = null) {
    const teacher = (await store.questions())
      .filter((q) => q.origin === 'teacher' && !q.archived)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((q) => ({ ...questionOf(q.rubric), origin: 'teacher', author: q.author_name ?? null }));
    const samples = [...rubrics.values()].map((r) => ({ ...questionOf(r), origin: 'sample', author: null }));
    const best = new Map();
    if (user) {
      for (const s of await store.sessionsOf(user.id)) {
        if (!s.done || s.sample) continue;
        const sc = s.report?.score_after ?? s.grade.score;
        best.set(s.question_id, Math.max(best.get(s.question_id) ?? 0, sc));
      }
    }
    return [...teacher, ...samples].map((q) => (user ? { ...q, best_score: best.get(q.id) ?? null } : q));
  }

  // Reports being written by this server, so one isn't written twice here.
  const finalising = new Map();

  /** The session's report, written now if it has none. The first one saved stays. */
  function finalise(s) {
    if (s.report) return Promise.resolve(s.report);
    if (!finalising.has(s.id)) {
      const job = (async () => {
        const rubric = await rubricOf(s.question_id);
        const report = await engine
          // Older sessions have no trap of their own: they were asked the rubric's.
          .finalise(rubric, { answer: s.answer_text, replies: s.replies.map((r) => r.text), grade: s.grade, trap: s.trap ?? rubric.trap });
        return (await store.patchSession(s.id, { report }, { ifNull: 'report' })).report;
      })().finally(() => finalising.delete(s.id));
      finalising.set(s.id, job);
    }
    return finalising.get(s.id);
  }

  /** Starts the report without waiting for it. If it fails, asking for the report tries again. */
  const finaliseLater = (s) => background(finalise(s).catch(() => {}));

  async function reportOf(s) {
    const rubric = await rubricOf(s.question_id);
    return {
      session_id: s.id,
      question_id: s.question_id,
      title: rubric.title,
      question_prompt: rubric.prompt,
      answer_text: s.answer_text,
      source: s.source,
      score_before: s.grade.score,
      score_after: s.report.score_after,
      grading_runs: s.grade.runs,
      review: s.grade.review,
      bloom_reached: s.report.bloom_reached,
      trap_caught: s.report.trap_caught,
      trap_explanation: s.report.trap_explanation,
      weakest_key_point: s.report.weakest_key_point,
      key_points: s.report.key_points,
      strengths: s.report.strengths,
      gaps: s.report.gaps,
      review_next: s.report.review_next,
      paste_flags: s.paste_flags,
      integrity: { follow_ups: [], ...(s.integrity ?? { ai_trap: false, left_count: 0, away_ms: 0 }) },
    };
  }

  function summaryRow(s, titles) {
    if (s.sample) return { ...s.row, teacher_score: s.teacher_score ?? null, sample: true };
    return {
      session_id: s.id,
      student: s.student_name,
      question_id: s.question_id,
      question_title: titles.get(s.question_id) ?? s.question_id,
      score_before: s.grade.score,
      score_after: s.report.score_after,
      bloom_reached: s.report.bloom_reached,
      trap_caught: s.report.trap_caught,
      weakest_key_point: s.report.weakest_key_point,
      source: s.source,
      needs_review: s.grade.review.needs_review,
      review_reasons: s.grade.review.reasons,
      teacher_score: s.teacher_score ?? null,
      sample: false,
      finished_at: s.finished_at,
    };
  }

  async function classRows() {
    const [sessions, questions] = await Promise.all([store.sessions(), store.questions()]);
    const titles = new Map([...questions.map((q) => [q.id, q.rubric.title]), ...[...rubrics.values()].map((q) => [q.id, q.title])]);
    const rows = [];
    for (const s of sessions) {
      if (!s.done) continue;
      if (!s.sample && !s.report) {
        finaliseLater(s);
        continue;
      }
      rows.push(summaryRow(s, titles));
    }
    return rows.sort((a, b) => b.finished_at.localeCompare(a.finished_at));
  }

  // ── Health & questions ─────────────────────────────────────────────────────

  app.get('/health', (_req, res) => {
    res.json({ ok: true, ai: engine.mode, model: engine.model, store: store.kind });
  });

  app.get('/questions', async (req, res) => {
    res.json({ questions: await questionList(req.user) });
  });

  app.post('/questions/draft', requireTeacher, aiLimit, async (req, res) => {
    const b = parse(DraftRequest, req.body);
    if (!b) return res.status(400).json({ error: ERR.invalid });
    const draft = await engine.draftRubric({
      prompt: b.prompt,
      subject: b.subject ?? '',
      marks: b.marks,
      modelAnswer: b.model_answer ?? '',
    });
    if (!draft) return res.status(422).json({ error: ERR.notAQuestion });
    res.json({ draft });
  });

  app.post('/questions', requireTeacher, async (req, res) => {
    const b = parse(QuestionDraft, req.body);
    if (!b) return res.status(400).json({ error: ERR.invalid });
    const id = newId('q', 4);
    const q = await store.putQuestion({
      id,
      origin: 'teacher',
      author_id: req.user.id,
      author_name: req.user.name,
      archived: false,
      created_at: new Date().toISOString(),
      rubric: rubricFromDraft(id, b),
    });
    res.status(201).json({ question: { ...questionOf(q.rubric), origin: 'teacher', author: q.author_name } });
  });

  app.delete('/questions/:id', requireTeacher, async (req, res) => {
    const q = await store.question(req.params.id);
    if (!q || q.origin !== 'teacher' || q.archived) return res.status(404).json({ error: 'question not found' });
    await store.putQuestion({ ...q, archived: true });
    res.json({ ok: true });
  });

  // ── Auth ───────────────────────────────────────────────────────────────────

  const DEMO_IDS = new Set(DEMO_ACCOUNTS.map((a) => a.id));

  /** Runs a route that emails or checks a code, answering a CodeError as JSON. */
  const withCodes = (route) => async (req, res) => {
    try {
      await route(req, res);
    } catch (e) {
      if (!(e instanceof CodeError)) throw e;
      res.status(e.status).json({ error: e.message });
    }
  };
  async function signIn(res, user, status = 200) {
    const token = newToken();
    await store.addToken(token, user.id);
    res.status(status).json({ token, user: publicUser(user) });
  }

  app.post('/auth/register', mailLimit, withCodes(async (req, res) => {
    const b = parse(Register, req.body);
    if (!b) return res.status(400).json({ error: ERR.invalid });
    if (b.role === 'teacher' && teacherInviteCode && b.invite_code !== teacherInviteCode) {
      return res.status(403).json({
        error: b.invite_code ? "That teacher invite code isn't right." : 'Teacher accounts need an invite code from your school admin.',
      });
    }
    const email = b.email.toLowerCase();
    if (await store.userByEmail(email)) return res.status(409).json({ error: TAKEN });
    // The account is made when the code comes back, so nobody can take an email that isn't theirs.
    const pending = { name: b.name, role: b.role, password: hashPassword(b.password) };
    res.status(202).json(await codes.start({ purpose: 'register', email, pending }));
  }));

  app.post('/auth/login', mailLimit, withCodes(async (req, res) => {
    const b = parse(Login, req.body);
    if (!b) return res.status(400).json({ error: ERR.invalid });
    const user = await store.userByEmail(b.email);
    if (!user || !checkPassword(b.password, user.password)) {
      return res.status(401).json({ error: "That email and password don't match." });
    }
    // Nobody reads the shared demo logins' email.
    if (DEMO_IDS.has(user.id)) return signIn(res, user);
    res.status(202).json(await codes.start({ purpose: 'login', email: user.email, user_id: user.id }));
  }));

  // ── Email codes (contract 12) ──────────────────────────────────────────────

  app.post('/auth/verify', withCodes(async (req, res) => {
    const b = parse(Verify, req.body);
    if (!b) return res.status(400).json({ error: 'The code has 6 digits.' });
    const c = await codes.finish(b.challenge_id, b.code, ['register', 'login']);
    if (c.purpose === 'login') {
      const user = await store.userByEmail(c.email);
      if (!user) return res.status(410).json({ error: 'That account no longer exists.' });
      return signIn(res, user);
    }
    const user = await store.addUser({ id: newId('u', 4), email: c.email, ...c.pending });
    if (!user) return res.status(409).json({ error: TAKEN });
    return signIn(res, user, 201);
  }));

  app.post('/auth/resend', mailLimit, withCodes(async (req, res) => {
    const b = parse(Resend, req.body);
    if (!b) return res.status(400).json({ error: ERR.invalid });
    res.status(202).json(await codes.resend(b.challenge_id));
  }));

  /** Answers the same whether or not there is such an account. */
  app.post('/auth/forgot', mailLimit, withCodes(async (req, res) => {
    const b = parse(Forgot, req.body);
    if (!b) return res.status(400).json({ error: 'Please enter your email.' });
    const email = b.email.toLowerCase();
    const user = await store.userByEmail(email);
    const decoy = !user || DEMO_IDS.has(user.id);
    res.status(202).json(await codes.start({ purpose: 'reset', email, user_id: user?.id, decoy, quiet: true }));
  }));

  app.post('/auth/reset', withCodes(async (req, res) => {
    const b = parse(Reset, req.body);
    if (!b) return res.status(400).json({ error: 'Enter the 6-digit code and a new password of at least 8 characters.' });
    const c = await codes.finish(b.challenge_id, b.code, ['reset']);
    const user = await store.patchUser(c.user_id, { password: hashPassword(b.new_password) });
    if (!user) return res.status(410).json({ error: 'That account no longer exists.' });
    await store.dropTokens(user.id);
    return signIn(res, user);
  }));

  // ── Profile (contract 11) ──────────────────────────────────────────────────

  /** Demo logins are shared with judges, so nobody can lock the others out. */
  function editableUser(req, res) {
    if (!req.user) {
      res.status(401).json({ error: 'Please sign in first.' });
      return null;
    }
    if (DEMO_IDS.has(req.user.id)) {
      res.status(403).json({ error: "Demo accounts are shared, so their name and password can't be changed." });
      return null;
    }
    return req.user;
  }

  app.get('/auth/me', (req, res) => {
    if (!req.user) return res.status(401).json({ error: 'Please sign in first.' });
    res.json({ user: publicUser(req.user) });
  });

  app.patch('/auth/me', async (req, res) => {
    const b = parse(ProfileUpdate, req.body);
    if (!b) return res.status(400).json({ error: 'Please enter your name.' });
    const user = editableUser(req, res);
    if (!user) return;
    res.json({ user: publicUser(await store.patchUser(user.id, { name: b.name })) });
  });

  app.post('/auth/password', async (req, res) => {
    const b = parse(PasswordChange, req.body);
    if (!b) return res.status(400).json({ error: 'The new password needs at least 8 characters.' });
    const user = editableUser(req, res);
    if (!user) return;
    if (!checkPassword(b.current_password, user.password)) {
      return res.status(401).json({ error: "Your current password isn't right." });
    }
    await store.patchUser(user.id, { password: hashPassword(b.new_password) });
    // Other devices signed in with the old password are signed out.
    const token = /^Bearer\s+(.+)$/i.exec(req.get('authorization') ?? '')[1].trim();
    await store.dropTokens(user.id, token);
    res.json({ ok: true });
  });

  // ── Transcription ──────────────────────────────────────────────────────────

  app.post('/transcribe', aiLimit, async (req, res) => {
    const b = parse(Transcribe, req.body);
    const pages = b?.pages ?? (b?.image_base64 && b.mime_type ? [{ image_base64: b.image_base64, mime_type: b.mime_type }] : null);
    const files = pages && filesOf(pages);
    if (!files) return res.status(400).json({ error: b?.pages || req.body?.pages ? ERR.document : ERR.photo });
    const result = await engine.transcribe(await rubricOf(b.question_id), files, { questionText: b.question_text });
    if (!result) return res.status(422).json({ error: ERR.noWriting });
    res.json(result);
  });

  // ── Viva ───────────────────────────────────────────────────────────────────

  app.post('/sessions', aiLimit, async (req, res) => {
    const b = parse(CreateSession, req.body);
    if (!b || !!b.question_id === !!b.custom_question) return res.status(400).json({ error: ERR.invalid });
    let rubric = await rubricOf(b.question_id);
    if (b.custom_question) {
      // The student's own question: draft a rubric for it, and keep it so the
      // report and the teacher can see exactly what it was graded against.
      const draft = await engine.draftRubric({ prompt: b.custom_question.prompt, subject: b.custom_question.subject ?? '' });
      if (!draft) return res.status(422).json({ error: ERR.notAQuestion });
      const id = newId('q', 4);
      rubric = rubricFromDraft(id, draft);
      await store.putQuestion({
        id,
        origin: 'student',
        author_id: req.user?.id ?? null,
        author_name: b.student_name,
        created_at: new Date().toISOString(),
        rubric,
      });
    }
    if (!rubric) return res.status(400).json({ error: ERR.invalid });
    const grade = await engine.gradeAnswer(rubric, b.answer_text, {
      pasted: b.pasted,
      transcription: b.source === 'typed' ? null : b.transcription,
      aiRubric: !!b.custom_question,
    });
    const integrity = { ai_trap: hasTrapPhrase(b.answer_text), left_count: b.away?.count ?? 0, away_ms: b.away?.ms ?? 0, follow_ups: [] };
    grade.review = withIntegrity(grade.review, integrity);
    const question = await engine.probeQuestion(rubric, b.answer_text, grade);
    const s = await store.addSession({
      id: newId('s', 8),
      user_id: req.user?.id ?? null,
      student_name: b.student_name,
      question_id: rubric.id,
      answer_text: b.answer_text,
      source: b.source,
      pasted: b.pasted,
      transcription: b.transcription ?? null,
      grade,
      // asked_at is the server's clock, so a reply's time can't be faked. The
      // probe's clock starts when the student opens the follow-ups (/start),
      // not while they read their grade.
      questions: [{ type: 'probe', text: question, asked_at: null, limit_s: followUpLimit('probe', question, rubric.marks) }],
      replies: [],
      paste_flags: b.pasted ? 1 : 0,
      integrity,
      done: false,
      created_at: new Date().toISOString(),
      finished_at: null,
      report: null,
      teacher_score: null,
      teacher_note: null,
    });
    // Integrity reasons are for the teacher only (studentReview).
    res.status(201).json({
      session_id: s.id,
      grade: { ...grade, review: studentReview(grade.review) },
      question,
      question_type: 'probe',
      time_limit_s: s.questions[0].limit_s,
      round: 0,
      question_info: questionOf(rubric),
    });
  });

  // The student opened the follow-ups: the first question's clock starts now.
  // Only the first call counts, so reopening a viva can't reset the clock.
  app.post('/sessions/:id/start', async (req, res) => {
    let s = await store.session(req.params.id);
    if (!s || s.sample) return res.status(404).json({ error: ERR.notFound });
    const waiting = () => s.questions[0] && !s.questions[0].asked_at && s.replies.length === 0;
    const key = waiting() ? await store.lockSession(s.id, LOCK_MS) : null;
    if (key) {
      try {
        s = await store.session(s.id);
        if (waiting()) {
          const [q, ...rest] = s.questions;
          s = await store.patchSession(s.id, { questions: [{ ...q, asked_at: new Date(Date.now()).toISOString() }, ...rest] });
        }
      } finally {
        await store.unlockSession(s.id, key);
      }
    }
    const first = s.questions[0];
    res.json({ time_limit_s: first?.limit_s ?? null, started_at: first?.asked_at ?? null });
  });

  app.post('/sessions/:id/turn', aiLimit, async (req, res) => {
    const b = parse(Turn, req.body);
    if (!b) return res.status(400).json({ error: ERR.invalid });
    let s = await store.session(req.params.id);
    if (!s || s.sample) return res.status(404).json({ error: ERR.notFound });
    if (s.done) return res.status(409).json({ error: 'This viva is already finished.' });
    const key = await store.lockSession(s.id, LOCK_MS);
    if (!key) return res.status(409).json({ error: 'The duck is still thinking about your last answer.' });
    try {
      // Read again now that no other request can change it.
      s = await store.session(s.id);
      if (s.done) return res.status(409).json({ error: 'This viva is already finished.' });
      const rubric = await rubricOf(s.question_id);
      // How long the student took on the question being answered.
      const asked = s.questions[s.replies.length];
      const seconds = asked?.asked_at ? Math.round((Date.now() - Date.parse(asked.asked_at)) / 1000) : null;
      const timing =
        seconds == null || !asked.limit_s ? {} : { seconds, limit_s: asked.limit_s, late: seconds > asked.limit_s + FOLLOW_UP_GRACE_S };
      const replies = [...s.replies, { text: b.text, pasted: b.pasted, ...timing }];
      const round = replies.length;
      let next = null;
      if (round === 1) next = { type: 'what_if', text: await engine.whatIfQuestion(rubric, [s.answer_text, b.text]) };
      if (round === 2) {
        const trap = await engine.trapQuestion(rubric, [s.answer_text, ...replies.map((r) => r.text)]);
        s.trap = { false_claim: trap.false_claim, truth: trap.truth, source: trap.source };
        next = { type: 'trap', text: trap.text };
      }
      s.replies = replies;
      if (b.pasted) s.paste_flags += 1;
      const was = s.integrity ?? { ai_trap: false, left_count: 0, away_ms: 0 };
      s.integrity = {
        ai_trap: was.ai_trap || hasTrapPhrase(b.text),
        left_count: was.left_count + (b.away?.count ?? 0),
        away_ms: was.away_ms + (b.away?.ms ?? 0),
        follow_ups: [
          ...(was.follow_ups ?? []),
          ...(timing.limit_s ? [{ type: asked.type, seconds: timing.seconds, limit_s: timing.limit_s, late: timing.late }] : []),
        ],
      };
      s.grade.review = withIntegrity(s.grade.review, s.integrity);
      if (next) s.questions.push({ ...next, asked_at: new Date(Date.now()).toISOString(), limit_s: followUpLimit(next.type, next.text, rubric.marks) });
      if (round >= FOLLOW_UPS) {
        s.done = true;
        s.finished_at = new Date().toISOString();
      }
      const { replies: r, questions, paste_flags, integrity, grade, done, finished_at, trap } = s;
      await store.patchSession(s.id, { replies: r, questions, paste_flags, integrity, grade, done, finished_at, ...(trap ? { trap } : {}) });
      if (s.done) finaliseLater(s); // report is ready by the time the app asks
      res.json({
        question: next?.text ?? null,
        question_type: next?.type ?? null,
        time_limit_s: next ? s.questions[s.questions.length - 1].limit_s : null,
        round,
        done: s.done,
      });
    } finally {
      await store.unlockSession(s.id, key);
    }
  });

  app.get('/sessions/:id/report', async (req, res) => {
    let s = await store.session(req.params.id);
    if (!s || s.sample) return res.status(404).json({ error: ERR.notFound });
    if (!s.done) return res.status(409).json({ error: ERR.inProgress });
    s.report = await finalise(s);
    const report = await reportOf(s);
    if (req.user?.role === 'teacher') return res.json(report);
    const { integrity: _hidden, ...forStudent } = report;
    res.json({ ...forStudent, review: studentReview(report.review) });
  });

  // ── Teacher ────────────────────────────────────────────────────────────────

  app.get('/teacher/summary', requireTeacher, async (_req, res) => {
    const sessions = await classRows();
    const counts = new Map();
    for (const r of sessions) {
      if (!r.weakest_key_point || r.weakest_key_point === 'None') continue;
      counts.set(r.weakest_key_point, (counts.get(r.weakest_key_point) ?? 0) + 1);
    }
    const weak_concepts = [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([concept, count]) => ({ concept, count, total: sessions.length }));
    res.json({ assignment: 'All questions', sessions, agreement: agreement(sessions), weak_concepts });
  });

  app.post('/sessions/:id/teacher_score', requireTeacher, async (req, res) => {
    const b = parse(TeacherScore, req.body);
    if (!b) return res.status(400).json({ error: 'Score must be a whole number from 0 to 100.' });
    let s = await store.session(req.params.id);
    if (!s || !s.done) return res.status(404).json({ error: ERR.notFound });
    await store.patchSession(s.id, { teacher_score: b.score, teacher_note: b.note ?? null });
    res.json({ session_id: s.id, teacher_score: b.score, agreement: agreement(await classRows()) });
  });

  // ── Answer sheets (contract 10) ────────────────────────────────────────────

  /** The rubrics for [ids], or null when one is unknown or repeated. */
  async function sheetRubrics(ids) {
    if (new Set(ids).size !== ids.length) return null;
    const list = await Promise.all(ids.map(rubricOf));
    return list.every(Boolean) ? list : null;
  }

  function sheetSummary(sh) {
    return {
      sheet_id: sh.id,
      student: sh.student_name,
      graded_by: sh.teacher_name,
      total_marks: sh.total_marks,
      max_marks: sh.max_marks,
      questions: sh.questions.length,
      answered: sh.questions.filter((q) => q.answered).length,
      needs_review: sh.needs_review,
      created_at: sh.created_at,
    };
  }

  app.post('/teacher/sheets/read', requireTeacher, aiLimit, async (req, res) => {
    const b = parse(SheetRead, req.body);
    const rubricList = b && (await sheetRubrics(b.question_ids));
    if (!rubricList) return res.status(400).json({ error: b ? ERR.invalid : ERR.document });
    const files = filesOf(b.pages);
    if (!files) return res.status(400).json({ error: ERR.document });
    const answers = await engine.readSheet(rubricList, files);
    if (!answers) return res.status(422).json({ error: ERR.noAnswers });
    res.json({ answers });
  });

  app.post('/teacher/sheets', requireTeacher, aiLimit, async (req, res) => {
    const b = parse(SheetGrade, req.body);
    const rubricList = b && (await sheetRubrics(b.answers.map((a) => a.question_id)));
    if (!rubricList) return res.status(400).json({ error: ERR.invalid });
    const questions = [];
    // One question at a time: each is two model calls, and the free tier
    // allows only a few calls at once.
    for (const [i, a] of b.answers.entries()) {
      const rubric = rubricList[i];
      const max = rubric.marks ?? 10;
      let grade;
      if (a.text) {
        grade = await engine.gradeAnswer(rubric, a.text, { transcription: a.transcription ?? null });
      } else {
        const points = verifyPoints(rubric, [], []).points.map((p) => ({ ...p, comment: 'No answer to this question was found on the sheet.' }));
        grade = { score: 0, runs: [0, 0], points, review: { needs_review: false, reasons: [] } };
      }
      questions.push({
        question_id: rubric.id,
        title: rubric.title,
        prompt: rubric.prompt,
        answered: !!a.text,
        answer_text: a.text,
        transcription: a.transcription ?? null,
        score: grade.score,
        marks: marksOf(grade.score, max),
        max_marks: max,
        grade,
      });
    }
    const sh = await store.putSheet({
      id: newId('sh', 8),
      student_name: b.student_name,
      teacher_id: req.user.id,
      teacher_name: req.user.name,
      created_at: new Date().toISOString(),
      total_marks: questions.reduce((t, q) => t + q.marks, 0),
      max_marks: questions.reduce((t, q) => t + q.max_marks, 0),
      needs_review: questions.some((q) => q.grade.review.needs_review),
      questions,
    });
    res.status(201).json({ ...sheetSummary(sh), items: sh.questions });
  });

  app.get('/teacher/sheets', requireTeacher, async (_req, res) => {
    const sheets = (await store.sheets())
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map(sheetSummary);
    res.json({ sheets });
  });

  app.get('/teacher/sheets/:id', requireTeacher, async (req, res) => {
    const sh = await store.sheet(req.params.id);
    if (!sh) return res.status(404).json({ error: 'answer sheet not found' });
    res.json({ ...sheetSummary(sh), items: sh.questions });
  });

  // ── Web app ────────────────────────────────────────────────────────────────

  if (publicDir && fs.existsSync(path.join(publicDir, 'index.html'))) {
    const noCache = /(index\.html|flutter_bootstrap\.js|flutter_service_worker\.js|version\.json|manifest\.json)$/;
    app.use(
      express.static(publicDir, {
        setHeaders: (res, file) => {
          if (noCache.test(file)) res.setHeader('Cache-Control', 'no-cache');
        },
      }),
    );
    app.use((req, res, next) => {
      if (req.method !== 'GET' || !req.accepts('html')) return next();
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(publicDir, 'index.html'));
    });
  }

  // ── Errors ─────────────────────────────────────────────────────────────────

  app.use((_req, res) => res.status(404).json({ error: 'not found' }));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, _next) => {
    if (err instanceof AiBillingError) {
      return res.status(503).json({ error: "Grading is paused: the AI service's credits have run out. Ask the admin to top up the Gemini project." });
    }
    if (err instanceof AiKeyError) {
      return res.status(503).json({ error: 'Grading is unavailable: the AI key was rejected. Ask the admin to check the Gemini API key.' });
    }
    if (err instanceof AiError) return res.status(502).json({ error: ERR.duck });
    if (err instanceof AiNotConfigured) {
      return res.status(503).json({ error: 'Grading is not set up on this server yet. Ask the admin to add a Gemini API key.' });
    }
    if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: ERR.invalid });
    if (err?.type === 'entity.too.large') {
      return UPLOAD_PATHS.has(req.path) ? res.status(400).json({ error: ERR.document }) : res.status(413).json({ error: ERR.invalid });
    }
    console.error(err);
    res.status(500).json({ error: 'Something went wrong on our side. Please try again.' });
  });

  return app;
}
