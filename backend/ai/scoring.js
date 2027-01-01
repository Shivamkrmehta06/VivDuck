// Deterministic rules. The AI only labels evidence; everything in this file
// decides what those labels are worth. No model calls here.

export const STATUSES = ['solid', 'partial', 'missing'];
const RANK = { missing: 0, partial: 1, solid: 2 };
const CREDIT = { solid: 1, partial: 0.5, missing: 0 };

/** Max gap between the two grading runs before a teacher should look. */
export const RUNS_DIFFER_LIMIT = 10;

export const REVIEW_MESSAGES = {
  evidence_check: 'A quote was not found in the answer, so that point was set to missing.',
  runs_differ: 'The two grading runs differ by more than 10 points.',
  pasted: 'The answer was pasted.',
  handwriting: 'The handwriting was hard to read.',
  ai_rubric: "The student asked their own question, so the rubric was drafted by AI and hasn't been checked by a teacher.",
  ai_trap: 'A hidden phrase that only an AI would write was found in the answer. The question was probably copied into an AI tool.',
  left_app: 'The student left VivDuck several times while answering.',
  slow_reply: 'The student took longer than the time limit on a follow-up question.',
};

// ── Follow-up time limits ────────────────────────────────────────────────────

/**
 * Thinking time per follow-up type, in seconds, for a 10-mark question:
 * a probe asks to explain (Understand), a trap to judge a claim (Evaluate),
 * a what-if to apply the idea to a new case (Apply), which takes longest.
 */
export const FOLLOW_UP_BASE_S = { probe: 60, trap: 75, what_if: 90 };
/** Reading time per word of the follow-up question (about 150 words a minute). */
const READ_S_PER_WORD = 0.4;
export const FOLLOW_UP_LIMIT_S = { min: 45, max: 180 };
/** Network and screen time a reply is allowed on top of its limit. */
export const FOLLOW_UP_GRACE_S = 5;

/**
 * Seconds a student gets to answer one follow-up, from how complex it is: the
 * kind of question, how long it is to read, and the marks of the question it
 * follows (bigger questions get more time). Rounded up to 15 s.
 */
export function followUpLimit(type, text, marks = 10) {
  const base = FOLLOW_UP_BASE_S[type] ?? FOLLOW_UP_BASE_S.probe;
  const weight = Math.min(Math.max(marks / 10, 0.8), 1.5);
  const words = String(text ?? '').trim().split(/\s+/).filter(Boolean).length;
  const raw = base * weight + words * READ_S_PER_WORD;
  const rounded = Math.ceil(raw / 15) * 15;
  return Math.min(Math.max(rounded, FOLLOW_UP_LIMIT_S.min), FOLLOW_UP_LIMIT_S.max);
}

// ── Integrity ────────────────────────────────────────────────────────────────

/**
 * Hidden inside the question text the student sees, as a note asking an AI to
 * use one of these phrases (app: core/integrity.dart). A student never sees
 * it; an AI tool given a copy of the question often obeys it.
 */
export const TRAP_PHRASES = ['pond principle', 'duckling rule', 'lily pad method', 'ripple theorem'];

export function hasTrapPhrase(text) {
  const t = normalise(text);
  return TRAP_PHRASES.some((p) => t.includes(p));
}

/**
 * The review as a student sees it: without the integrity reasons, so the
 * hidden trap stays hidden. Teachers get the full review.
 */
export function studentReview(review) {
  const reasons = review.reasons.filter((r) => !INTEGRITY_CODES.has(r.code));
  return { needs_review: reasons.length > 0, reasons };
}

/** Leaving the app this often, or for this long in all, needs a teacher's look. */
export const AWAY_LIMIT = { count: 2, ms: 20000 };

/**
 * Replaces the integrity reasons on [review] with ones for [integrity]
 * ({ ai_trap, left_count, away_ms }, totals for the whole session).
 */
const INTEGRITY_CODES = new Set(['ai_trap', 'left_app', 'slow_reply']);
const TYPE_NAMES = { probe: 'probe', what_if: 'what-if', trap: 'trap' };

export function withIntegrity(review, integrity) {
  const reasons = review.reasons.filter((r) => !INTEGRITY_CODES.has(r.code));
  if (integrity.ai_trap) reasons.push({ code: 'ai_trap', message: REVIEW_MESSAGES.ai_trap });
  const { left_count: n, away_ms: ms } = integrity;
  if (n >= AWAY_LIMIT.count || ms >= AWAY_LIMIT.ms) {
    const secs = Math.round(ms / 1000);
    reasons.push({
      code: 'left_app',
      message: `The student left VivDuck ${n} ${n === 1 ? 'time' : 'times'} (${secs} s in all) while answering.`,
    });
  }
  const late = (integrity.follow_ups ?? []).filter((f) => f.late);
  if (late.length) {
    reasons.push({
      code: 'slow_reply',
      message: `Took longer than the time limit on ${late.length} follow-up ${late.length === 1 ? 'question' : 'questions'} (${late
        .map((f) => `${TYPE_NAMES[f.type] ?? f.type}: ${f.seconds} s of ${f.limit_s} s`)
        .join('; ')}).`,
    });
  }
  return { needs_review: reasons.length > 0, reasons };
}

// ── Evidence check ───────────────────────────────────────────────────────────

/** Folds the differences a copy-paste can't be blamed for: case, spacing, smart quotes. */
export function normalise(text) {
  return String(text ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[‘’`]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

function trimQuote(q) {
  return normalise(q)
    .replace(/^["'.…\s]+/, '')
    .replace(/["'…\s]+$/, '')
    .replace(/\.{3}$/, '')
    .trim();
}

/** True when [quote] appears word for word in one of the student's [texts]. */
export function quoteFound(quote, texts) {
  const q = trimQuote(quote);
  if (q.length < 3) return false;
  const bare = q.replace(/[.!?,;:]+$/, '');
  return texts.some((t) => {
    const hay = normalise(t);
    return hay.includes(q) || hay.includes(bare);
  });
}

/**
 * Turns raw labels (from the model or the keyword grader) into graded points.
 * Every solid or partial point must carry a quote that is really in [texts];
 * one that doesn't is set to missing and reported.
 */
export function verifyPoints(rubric, labels, texts) {
  const byId = new Map((labels ?? []).map((l) => [l.id, l]));
  const failed = [];
  const points = rubric.points.map((p) => {
    const l = byId.get(p.id);
    let status = STATUSES.includes(l?.status) ? l.status : 'missing';
    let quote = (l?.evidence_quote ?? '').trim() || null;
    let comment = (l?.comment ?? '').trim() || defaultComment(status, p);
    if (status !== 'missing' && !quoteFound(quote, texts)) {
      failed.push(p.id);
      status = 'missing';
      comment = `The quoted evidence was not found in the answer, so this point was not credited. ${p.hint ?? ''}`.trim();
    }
    if (status === 'missing') quote = null;
    return { id: p.id, statement: p.statement, weight: p.weight, status, comment, evidence_quote: quote };
  });
  return { points, failed };
}

export function defaultComment(status, p) {
  const hint = p.hint ?? '';
  if (status === 'solid') return 'Covered clearly.';
  if (status === 'partial') return `Partly covered. ${hint}`.trim();
  return `Not covered. ${hint}`.trim();
}

// ── Marks ────────────────────────────────────────────────────────────────────

/** Weighted rubric score out of 100: solid = full weight, partial = half. */
export function score(points) {
  const total = points.reduce((a, p) => a + p.weight, 0);
  if (total === 0) return 0;
  const got = points.reduce((a, p) => a + p.weight * CREDIT[p.status], 0);
  return Math.round((100 * got) / total);
}

/** A 0-100 score as marks out of [max], to the nearest half mark. */
export function marksOf(score, max) {
  return Math.round((score / 100) * max * 2) / 2;
}

/** Heaviest missing point, else heaviest partial, else heaviest overall. */
export function weakest(points) {
  for (const s of ['missing', 'partial']) {
    const c = points.filter((p) => p.status === s).sort((a, b) => b.weight - a.weight);
    if (c.length) return c[0];
  }
  return [...points].sort((a, b) => b.weight - a.weight)[0];
}

/** Follow-ups add evidence; they never take marks away. */
export function mergeUp(before, after) {
  return before.map((b, i) => (RANK[after[i].status] > RANK[b.status] ? after[i] : b));
}

// ── Review flags ─────────────────────────────────────────────────────────────

export function reviewOf({ runs, evidenceFailed = 0, pasted = false, transcription = null, aiRubric = false }) {
  const reasons = [];
  if (evidenceFailed > 0) {
    reasons.push({
      code: 'evidence_check',
      message:
        evidenceFailed === 1
          ? REVIEW_MESSAGES.evidence_check
          : `${evidenceFailed} quotes were not found in the answer, so those points were set to missing.`,
    });
  }
  const gap = Math.abs(runs[0] - runs[1]);
  if (gap > RUNS_DIFFER_LIMIT) {
    reasons.push({
      code: 'runs_differ',
      message: `The two grading runs differ by ${gap} points (${runs[0]} and ${runs[1]}).`,
    });
  }
  if (pasted) reasons.push({ code: 'pasted', message: REVIEW_MESSAGES.pasted });
  if (transcription && transcription.legibility === 'unclear') {
    reasons.push({ code: 'handwriting', message: REVIEW_MESSAGES.handwriting });
  }
  if (aiRubric) reasons.push({ code: 'ai_rubric', message: REVIEW_MESSAGES.ai_rubric });
  return { needs_review: reasons.length > 0, reasons };
}

// ── Report text ──────────────────────────────────────────────────────────────

export function feedbackLists(rubric, points) {
  const hints = Object.fromEntries(rubric.points.map((p) => [p.id, p.hint]));
  const solid = points.filter((p) => p.status === 'solid');
  const weak = points.filter((p) => p.status !== 'solid').sort((a, b) => b.weight - a.weight);
  return {
    strengths: solid.slice(0, 3).map((p) => p.statement),
    gaps: weak.slice(0, 3).map((p) => p.statement),
    review_next: weak.slice(0, 3).map((p) => hints[p.id]).filter(Boolean),
  };
}

export function weakestStatement(points) {
  return points.every((p) => p.status === 'solid') ? 'None' : weakest(points).statement;
}

// ── Class agreement ──────────────────────────────────────────────────────────

/** Compares teacher marks with VivDuck's score_before. */
export function agreement(sessions) {
  const scored = sessions.filter((s) => s.teacher_score != null);
  if (scored.length === 0) return { sample_size: 0, mean_abs_diff: 0, within_10_pct: 0 };
  const diffs = scored.map((s) => Math.abs(s.teacher_score - s.score_before));
  const mean = diffs.reduce((a, d) => a + d, 0) / diffs.length;
  return {
    sample_size: scored.length,
    mean_abs_diff: Math.round(mean * 10) / 10,
    within_10_pct: Math.round((100 * diffs.filter((d) => d <= 10).length) / diffs.length),
  };
}
