import type { Language, TranslationRetryKind } from '@prisma/client';
import { prisma } from './prisma';
import { getObjectStream } from './storage';
import { callClaudeJson, isClaudeConfigured, textOnlyPrompt } from './claude';
import { transcribeOnServer } from './asrServer';

// Auto-translation (Gemini) — text translation on Updates posts, teachings
// (title, text and quiz) and Community group-chat messages, and voice-note transcription+translation in
// group chat. Never PrivateMessage, never Prayer Requests — those features
// never call into this file at all, which is what actually keeps that
// content from ever being sent to Gemini (not a flag or a check here).
//
// Same "best-effort, never throw into the request that triggered it, and
// the app behaves identically whether or not configured" rule as push.ts's
// own VAPID keys: every function here degrades to returning null on any
// failure (missing key, network error, malformed response), and callers
// must already handle "no translation yet" today (it's also the state
// every row is in for the first moment after it's created).
//
// The app only has two languages (en/fr), so there is only ever one
// translation to produce: whichever of the two a piece of text is NOT.

const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';
// A "-latest" alias rather than a dated model name: Google retires and
// restricts dated names often (gemini-2.0-flash and gemini-2.5-flash both
// 404ed here), and repoints the alias at whichever model is current. Lite
// rather than full Flash because this key is on Gemini's free tier, where
// full Flash allows only 20 requests a day ("limit: 20" in its 429) and
// Flash-Lite allows far more. If it ever 404s, logAvailableModels below
// logs the real options straight from Gemini.
const GEMINI_MODEL = 'gemini-flash-lite-latest';
// The wording itself (translation, cleaning up a transcript) is done by a
// stronger model, which reads far more naturally than Flash-Lite. If it is
// not available (a free key's small daily allowance used up, a retired name,
// Google busy) the same job falls back to Flash-Lite, so translation never
// stops. Set GEMINI_QUALITY_MODEL to try another (e.g. gemini-pro-latest),
// or to an empty value to use Flash-Lite only.
// A comma-separated list, best first, then Flash-Lite as the last backup. On the free tier the best model that
// answers is Flash (Pro has no free allowance at all: "limit: 0"), so that is the default. Once billing is on,
// set GEMINI_QUALITY_MODEL=gemini-pro-latest,gemini-flash-latest on Render to ask Pro first. A model that is not
// available to the key answers at once with an error and the next one is tried.
const QUALITY_MODELS = (process.env.GEMINI_QUALITY_MODEL ?? 'gemini-flash-latest')
  .split(',')
  .map((m) => m.trim())
  .filter((m, i, all) => m && m !== 'gemini-flash-lite-latest' && all.indexOf(m) === i);
// The stronger model gets at most this long, so that its fallback still fits
// in the time a retry claims an item for (translationRetry.ts CLAIM_MS).
const QUALITY_TIMEOUT_MS = 90000;
const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';
const TEXT_TIMEOUT_MS = 30000;
// Translating a long post (texts can now be up to 65,536 characters) takes
// Gemini much longer than a few lines: 20s cut longer French posts off, so
// nothing was translated. Allow more time the longer the text, up to 3 min.
// It all runs in the background, so nobody waits on it.
const MAX_TEXT_TIMEOUT_MS = 180000;
export function textTimeoutMs(text: string): number {
  return Math.min(MAX_TEXT_TIMEOUT_MS, TEXT_TIMEOUT_MS + Math.ceil(text.length / 100) * 1000);
}
// Transcribing audio takes Gemini far longer than translating a few lines
// of text; 20s cut longer voice notes off mid-transcription.
const AUDIO_TIMEOUT_MS = 60000;
// Gemini occasionally answers 503 "This model is currently experiencing
// high demand" — a transient capacity issue on Google's side, not a bug
// here. One short-delay retry absorbs that without ever doubling the
// user-visible latency on an outright failure.
const RETRY_DELAY_MS = 1500;
const DEFAULT_ATTEMPTS = 2;

export interface GeminiCallOptions {
  /** Which Gemini model to ask (default: the Flash-Lite one). */
  model?: string;
  /** Immediate tries for this one call (the later, spaced-out retries in
   * translationRetry.ts pass 1 — they are already the "try again"). */
  attempts?: number;
  timeoutMs?: number;
  /** Told the HTTP status when Gemini answers with an error (used to notice a model whose allowance is used up). */
  onStatus?: (status: number) => void;
}

/** What one try at translating/transcribing an item came to:
 * - done: stored (or nothing left to do for it);
 * - retry: failed in a way that may succeed later (timeout, network,
 *   Gemini overloaded or quota reached) — worth queuing a retry;
 * - skip: can never succeed (not configured, nothing to translate, file
 *   missing or too large) — don't queue anything. */
export type TranslationOutcome = 'done' | 'retry' | 'skip';

export function isTranslationConfigured(): boolean {
  return Boolean(GEMINI_API_KEY) || isClaudeConfigured();
}

let warnedUnconfigured = false;

// A conservative cutoff for inline audio (base64 adds ~33% to the raw
// byte size) — comfortably under Gemini's inline-request size limit. A
// voice note larger than this (attachmentPolicy.ts already caps audio at
// 20MB) simply never gets transcribed — a safe, silent degrade, same as
// any other failure here.
const MAX_INLINE_AUDIO_BYTES = 15 * 1024 * 1024;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * POSTs JSON to Gemini with a per-attempt timeout, retrying once (after a
 * short delay) on a 503 "high demand" response or a thrown network/timeout
 * error. Returns whatever the final attempt produced — callers still handle
 * a non-OK response or a thrown error exactly as before, retry or not.
 */
async function postGeminiJson(url: string, body: unknown, opts: GeminiCallOptions = {}): Promise<Response> {
  const maxAttempts = opts.attempts ?? DEFAULT_ATTEMPTS;
  const timeoutMs = opts.timeoutMs ?? TEXT_TIMEOUT_MS;
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (res.status === 503 && attempt < maxAttempts) {
        console.warn('[translation] Gemini reported high demand (503) — retrying once', { attempt });
        await sleep(RETRY_DELAY_MS);
        continue;
      }
      return res;
    } catch (err) {
      lastError = err;
      if (attempt < maxAttempts) {
        console.warn('[translation] Gemini call failed — retrying once', { attempt, error: err instanceof Error ? err.message : String(err) });
        await sleep(RETRY_DELAY_MS);
        continue;
      }
      throw err;
    } finally {
      clearTimeout(timeout);
    }
  }
  throw lastError;
}

export async function callGemini(contents: unknown[], schema: unknown, opts: GeminiCallOptions = {}): Promise<any | null> {
  if (!GEMINI_API_KEY) {
    if (!warnedUnconfigured) {
      warnedUnconfigured = true;
      console.warn('[translation] GEMINI_API_KEY not configured — translation/transcription disabled');
    }
    return null;
  }
  try {
    const res = await postGeminiJson(`${GEMINI_BASE_URL}/${opts.model ?? GEMINI_MODEL}:generateContent?key=${GEMINI_API_KEY}`, {
      contents,
      generationConfig: { responseMimeType: 'application/json', responseSchema: schema },
    }, opts);
    if (!res.ok) {
      const bodyText = await res.text().catch(() => '');
      opts.onStatus?.(res.status);
      console.error('[translation] Gemini responded with a non-OK status', { status: res.status, body: bodyText.slice(0, 500) });
      if (res.status === 404) {
        void logAvailableModels();
      }
      return null;
    }
    const data: any = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (typeof text !== 'string') {
      console.error('[translation] Gemini response had no text part', { data: JSON.stringify(data).slice(0, 500) });
      return null;
    }
    try {
      return JSON.parse(text);
    } catch (err) {
      console.error('[translation] could not parse Gemini\'s JSON text', { text: text.slice(0, 500), error: err instanceof Error ? err.message : String(err) });
      return null;
    }
  } catch (err) {
    console.error('[translation] Gemini call threw', { error: err instanceof Error ? err.message : String(err) });
    return null;
  }
}

/**
 * Like callGemini, but asks the stronger model first and, when that gives
 * nothing usable, asks Flash-Lite instead.
 */
export async function callGeminiBest(contents: unknown[], schema: unknown, opts: GeminiCallOptions = {}): Promise<any | null> {
  const prompt = isClaudeConfigured() ? textOnlyPrompt(contents) : null;
  if (prompt) {
    const fromClaude = await callClaudeJson(prompt, schema, { timeoutMs: opts.timeoutMs });
    if (fromClaude) return fromClaude;
    console.warn('[translation] Claude gave nothing — using Gemini');
  }
  const started = Date.now();
  for (const model of QUALITY_MODELS) {
    // All the stronger models together get at most QUALITY_TIMEOUT_MS, so the lighter fallback still fits in the
    // time a retry claims an item for (translationRetry.ts CLAIM_MS).
    const remaining = QUALITY_TIMEOUT_MS - (Date.now() - started);
    if (remaining < 5000) break;
    const result = await callGemini(contents, schema, { ...opts, model, timeoutMs: Math.min(opts.timeoutMs ?? QUALITY_TIMEOUT_MS, remaining), attempts: 1 });
    if (result) return result;
    console.warn('[translation] this model gave nothing — trying the next one', { model });
  }
  return callGemini(contents, schema, opts);
}

/**
 * For jobs somebody is waiting on (drafting quiz questions): when Google says "high demand" the
 * answer is usually back within seconds, so ask again, alternating between the stronger and the
 * lighter model, with a growing pause, before giving up. Returns null only after every try failed.
 */
export async function callGeminiPersistent(
  contents: unknown[],
  schema: unknown,
  opts: GeminiCallOptions & { tries?: number; pauseMs?: number; budgetMs?: number } = {},
): Promise<any | null> {
  const prompt = isClaudeConfigured() ? textOnlyPrompt(contents) : null;
  if (prompt) {
    const fromClaude = await callClaudeJson(prompt, schema, { timeoutMs: Math.min(opts.timeoutMs ?? 60000, opts.budgetMs ?? 70000) });
    if (fromClaude) return fromClaude;
    console.warn('[translation] Claude gave nothing — using Gemini');
  }
  if (!GEMINI_API_KEY) return callGemini(contents, schema, opts);
  const tries = opts.tries ?? 8;
  const pauseMs = opts.pauseMs ?? 2000;
  // The person waiting is never kept longer than this in total, whatever Google does.
  const budgetMs = opts.budgetMs ?? 70000;
  const started = Date.now();
  // Each model is a separate pool of capacity on Google's side. GEMINI_DRAFT_MODELS can add others, comma
  // separated (for example gemini-pro-latest once billing is on; the free tier gives Pro no allowance).
  const extra = (process.env.GEMINI_DRAFT_MODELS ?? '').split(',').map((m) => m.trim());
  let models = [...QUALITY_MODELS, GEMINI_MODEL, ...extra].filter((m, i, all): m is string => Boolean(m) && all.indexOf(m) === i);
  for (let i = 0; i < tries; i++) {
    const remaining = budgetMs - (Date.now() - started);
    if (remaining < 4000) break;
    const model = models[i % models.length];
    let status = 0;
    const result = await callGemini(contents, schema, {
      ...opts,
      model,
      attempts: 1,
      timeoutMs: Math.min(opts.timeoutMs ?? TEXT_TIMEOUT_MS, remaining),
      onStatus: (code) => { status = code; },
    });
    if (result) return result;
    // 429 = this model's allowance (free tier) is used up: asking it again only wastes the time, so use the others.
    if (status === 429 && models.length > 1) models = models.filter((m) => m !== model);
    if (i < tries - 1) await sleep(pauseMs * Math.min(i + 1, 4));
  }
  return null;
}

function isLanguage(v: unknown): v is Language {
  return v === 'en' || v === 'fr';
}

const textSchema = {
  type: 'object',
  properties: {
    detectedLanguage: { type: 'string', enum: ['en', 'fr'] },
    translated: { type: 'string' },
  },
  required: ['detectedLanguage', 'translated'],
};

export interface TextTranslationResult {
  detectedLanguage: Language;
  translatedBody: string;
}

// What the translator is told about who is speaking, so the French (and the
// English) sounds like a pastor speaking to his congregation, not a machine.
const CONTEXT =
  'Context: this comes from The God Nation, an evangelical, Pentecostal-style Christian ministry and online ' +
  'community in Cameroon with English- and French-speaking members. The speaker is a pastor or evangelist ' +
  'teaching and encouraging ordinary church members. Translate the way a gifted bilingual pastor would say it ' +
  'aloud to a congregation: natural, warm and idiomatic, never word for word, in the same register as the ' +
  'speaker (do not make it more formal or more polished than it is). Use the vocabulary the church really ' +
  'uses in the target language (for example "assembly" = "assemblée", "born again" = "né de nouveau", ' +
  '"the anointing" = "l\'onction", "fellowship" = "communion fraternelle", "Leadership Academy" = ' +
  '"Académie de Leadership"). In French, quote Bible verses in the Louis Segond version; in English use a ' +
  'familiar English version. Keep names of people, places and the ministry as they are. ';

// Long texts are hard to read on a phone as one block, and a spoken sermon
// has no paragraphs at all, so every translation (and voice-note transcript)
// is also set out for easy reading. Short texts are left exactly as they are.
const READABLE =
  'Make it easy to read on a phone: when the text is longer than about 100 words, break it into short ' +
  'paragraphs of two or three sentences with a blank line between them (add the punctuation a spoken text ' +
  'is missing), and put every Bible verse that is quoted on its own line starting with "> ". When the text ' +
  'is longer than about 300 words and covers several points, also add a short heading for each part on its ' +
  'own line written as "# Heading" with a blank line before and after it, but only where the text keeps ' +
  'its own order. Never add, remove or reorder any of the speaker\'s words or ideas. ';

/**
 * Detects whether `text` is English or French and translates it into
 * whichever of the two it is NOT. Returns null if translation is not
 * configured, the text is empty, or the call fails for any reason.
 */
export async function translateText(text: string, opts: GeminiCallOptions = {}): Promise<TextTranslationResult | null> {
  if (!text.trim()) return null;
  const prompt =
    CONTEXT +
    'Detect whether the following message is written in English or French, then translate it into ' +
    'the other of those two languages. Keep the tone, emoji and meaning natural. The message may use ' +
    'formatting symbols: *bold*, _italic_, ~strikethrough~, and lines starting with "- ", "1. ", "> " or ' +
    '"# ". A table is written as lines like "| a | b |", with a line "| --- | --- |" under its first row: keep every bar and that line exactly, and translate only the words inside the cells. ' +
    'Keep every symbol exactly where it belongs around the translated words, keep line breaks, ' +
    'and never translate or change web addresses. ' +
    READABLE +
    'Reply with the translation only, no commentary.\n\nMessage:\n"""' +
    text +
    '"""';
  const result = await callGeminiBest([{ role: 'user', parts: [{ text: prompt }] }], textSchema, { timeoutMs: textTimeoutMs(text), ...opts });
  if (!result || !isLanguage(result.detectedLanguage) || typeof result.translated !== 'string') return null;
  return { detectedLanguage: result.detectedLanguage, translatedBody: result.translated };
}

/** The name of a program (the title of a live), English to French or French to English. Only the name is sent, and to Google only. */
export async function translateName(name: string, opts: GeminiCallOptions = {}): Promise<TextTranslationResult | null> {
  if (!name.trim()) return null;
  const prompt =
    CONTEXT +
    'Below is the name of a church program. Detect whether it is written in English or French, then translate the name into the other ' +
    'of those two languages, as a short natural name. Reply with the name only.\n\nName:\n"""' +
    name +
    '"""';
  const result = await callGemini([{ role: 'user', parts: [{ text: prompt }] }], textSchema, opts);
  if (!result || !isLanguage(result.detectedLanguage) || typeof result.translated !== 'string') return null;
  return { detectedLanguage: result.detectedLanguage, translatedBody: result.translated };
}

const teachingSchema = {
  type: 'object',
  properties: {
    detectedLanguage: { type: 'string', enum: ['en', 'fr'] },
    title: { type: 'string' },
    text: { type: 'string' },
    questions: {
      type: 'array',
      items: {
        type: 'object',
        properties: { text: { type: 'string' }, options: { type: 'array', items: { type: 'string' } } },
        required: ['text', 'options'],
      },
    },
  },
  required: ['detectedLanguage', 'title', 'text', 'questions'],
};

export interface TeachingTranslationInput {
  title: string;
  text: string | null;
  questions: { text: string; options: string[] }[];
}

export interface TeachingTranslationResult {
  detectedLanguage: Language;
  title: string;
  text: string | null;
  questions: { text: string; options: string[] }[];
}

/**
 * Detects whether a teaching is written in English or French and translates
 * its title, text and quiz into the other one — a single Gemini call so the
 * whole teaching costs one request. Returns null on any failure, or when the
 * answer doesn't line up with what was sent (a wrong count of questions or
 * answers would put the wrong words on the wrong answer).
 */
export async function translateTeaching(input: TeachingTranslationInput, opts: GeminiCallOptions = {}): Promise<TeachingTranslationResult | null> {
  const payload = JSON.stringify({ title: input.title, text: input.text ?? '', questions: input.questions });
  const prompt =
    CONTEXT +
    'Below is a teaching from a church community, as JSON: a title, a written text (may be empty) and quiz ' +
    'questions each with their answer choices. Detect whether it is written in English or French, then ' +
    'translate everything into the other of those two languages. Keep the meaning, tone and any Bible ' +
    'references natural (use the usual book names of the target language). The text may use formatting ' +
    'symbols: *bold*, _italic_, ~strikethrough~, and lines starting with "- ", "1. ", "> " or "# ". Keep every ' +
    'symbol exactly where it belongs around the translated words, keep line breaks, and never translate or ' +
    'change web addresses. Return the same structure: the same number of questions, in the same order, ' +
    'each with the same number of answer choices in the same order. Empty text stays empty. For the ' +
    'written text only (not the title or the quiz): ' +
    READABLE +
    'Reply with the translation only, no commentary.\n\nTeaching:\n"""' +
    payload +
    '"""';
  const result = await callGeminiBest([{ role: 'user', parts: [{ text: prompt }] }], teachingSchema, { timeoutMs: textTimeoutMs(payload), ...opts });
  if (!result || !isLanguage(result.detectedLanguage) || typeof result.title !== 'string' || typeof result.text !== 'string') return null;
  const questions: unknown = result.questions;
  if (!Array.isArray(questions) || questions.length !== input.questions.length) return null;
  const out: { text: string; options: string[] }[] = [];
  for (let i = 0; i < questions.length; i++) {
    const q: any = questions[i];
    if (!q || typeof q.text !== 'string' || !Array.isArray(q.options) || q.options.length !== input.questions[i].options.length) return null;
    if (!q.options.every((o: unknown) => typeof o === 'string')) return null;
    out.push({ text: q.text, options: q.options });
  }
  if (!result.title.trim()) return null;
  return { detectedLanguage: result.detectedLanguage, title: result.title, text: input.text?.trim() ? result.text : null, questions: out };
}

const listenSchema = {
  type: 'object',
  properties: {
    detectedLanguage: { type: 'string', enum: ['en', 'fr'] },
    transcript: { type: 'string' },
  },
  required: ['detectedLanguage', 'transcript'],
};

const audioSchema = {
  type: 'object',
  properties: {
    transcript: { type: 'string' },
    translated: { type: 'string' },
  },
  required: ['transcript', 'translated'],
};

export interface AudioTranslationResult {
  detectedLanguage: Language;
  transcript: string;
  translatedTranscript: string;
}

/**
 * Turns a voice note into its transcript and the transcript translated into
 * whichever of English/French it was NOT spoken in. Two steps, each better
 * done on its own: the model listens and writes down what was said, then (as
 * plain text, with the ministry context) the writing is lightly corrected
 * where a word was clearly misheard and translated naturally. Returns null on
 * any failure (including an audio file over MAX_INLINE_AUDIO_BYTES).
 */
export async function transcribeAndTranslateAudio(
  audioBase64: string,
  mimeType: string,
  opts: GeminiCallOptions = {},
): Promise<AudioTranslationResult | null> {
  // Rough check: base64 is ~4/3 the raw size.
  if (audioBase64.length * 0.75 > MAX_INLINE_AUDIO_BYTES) return null;
  const listenPrompt =
    CONTEXT +
    'Write down this voice message exactly as it is spoken, in the language spoken (English or French), ' +
    'adding the punctuation and capital letters that speech does not show. Do not summarise, translate or ' +
    'leave anything out. If it is silent or has no speech, return an empty transcript.';
  const heard = await callGeminiBest(
    [{ role: 'user', parts: [{ text: listenPrompt }, { inlineData: { mimeType, data: audioBase64 } }] }],
    listenSchema,
    { timeoutMs: AUDIO_TIMEOUT_MS, ...opts },
  );
  if (!heard || !isLanguage(heard.detectedLanguage) || typeof heard.transcript !== 'string') return null;
  return writeAndTranslate(heard.transcript.trim(), heard.detectedLanguage, opts);
}

/** The second step of a voice note: the words as heard are corrected and translated (by Claude when it is set up). */
export async function writeAndTranslate(raw: string, detectedLanguage: Language, opts: GeminiCallOptions = {}): Promise<AudioTranslationResult | null> {
  if (!raw) return { detectedLanguage, transcript: '', translatedTranscript: '' };

  const from = detectedLanguage === 'fr' ? 'French' : 'English';
  const to = detectedLanguage === 'fr' ? 'English' : 'French';
  const writePrompt =
    CONTEXT +
    `Below is the transcript of a voice message spoken in ${from}, written by speech recognition. Do two things. ` +
    `1) "transcript": correct it — fix words that were clearly misheard (use the context of a church teaching, ` +
    `Bible names and verses), spelling, punctuation and capital letters — but keep the speaker's own words and ` +
    `style, and never add, remove or reorder ideas. 2) "translated": translate that corrected transcript into ${to}. ` +
    'Set both out the same way. ' +
    READABLE +
    'Reply with these two texts only, no commentary.\n\nTranscript:\n"""' +
    raw +
    '"""';
  const written = await callGeminiBest([{ role: 'user', parts: [{ text: writePrompt }] }], audioSchema, { timeoutMs: textTimeoutMs(raw), ...opts });
  if (!written || typeof written.transcript !== 'string' || typeof written.translated !== 'string' || !written.transcript.trim() || !written.translated.trim()) return null;
  return { detectedLanguage, transcript: written.transcript, translatedTranscript: written.translated };
}

/** Only the first step: what was said, written down in the language spoken (for the teacher to read and correct). Null on any failure. */
export async function transcribeAudioOnly(audioBase64: string, mimeType: string, opts: GeminiCallOptions = {}): Promise<{ detectedLanguage: Language; transcript: string } | null> {
  if (audioBase64.length * 0.75 > MAX_INLINE_AUDIO_BYTES) return null;
  // Used for the teachings: TinyASR hears them too, and Claude corrects the words.
  if (asrWhere() === 'all') {
    const heard = await transcribeOnServer(Buffer.from(audioBase64, 'base64'));
    const written = heard?.text ? await writeAndTranslate(heard.text, heard.lang, opts) : null;
    if (written) return { detectedLanguage: written.detectedLanguage, transcript: written.transcript };
  }
  const listenPrompt =
    CONTEXT +
    'Write down this voice message exactly as it is spoken, in the language spoken (English or French), ' +
    'adding the punctuation and capital letters that speech does not show. Do not summarise, translate or ' +
    'leave anything out. If it is silent or has no speech, return an empty transcript. ' +
    READABLE;
  const heard = await callGeminiBest(
    [{ role: 'user', parts: [{ text: listenPrompt }, { inlineData: { mimeType, data: audioBase64 } }] }],
    listenSchema,
    { timeoutMs: AUDIO_TIMEOUT_MS, ...opts },
  );
  if (!heard || !isLanguage(heard.detectedLanguage) || typeof heard.transcript !== 'string') return null;
  return { detectedLanguage: heard.detectedLanguage, transcript: heard.transcript.trim() };
}

const clipSchema = {
  type: 'object',
  properties: {
    detectedLanguage: { type: 'string', enum: ['en', 'fr'] },
    transcript: { type: 'string' },
    translated: { type: 'string' },
  },
  required: ['detectedLanguage', 'transcript', 'translated'],
};

/**
 * One short clip of a live event (a few seconds) written down and translated in ONE quick call (live captions need speed, so the light
 * model and a single step, unlike the two-step version above). Returns null when nothing usable came back; an empty transcript means
 * there was no speech in the clip.
 */
export async function transcribeAndTranslateClip(audioBase64: string, mimeType: string): Promise<AudioTranslationResult | null> {
  if (audioBase64.length * 0.75 > 2 * 1024 * 1024) return null;
  const prompt =
    CONTEXT +
    'This is a short clip (a few seconds) of a LIVE church meeting, spoken in English or in French. Do two things. ' +
    '1) "transcript": write down exactly what is said, in the language spoken, with punctuation and capital letters; if there is no ' +
    'speech (silence, breathing, noise), return an empty transcript and an empty "translated". Never invent words that were not said. ' +
    '2) "translated": translate it into the other language (French if it was English, English if it was French), natural and short, as ' +
    'a subtitle. Keep names (Evangelist, King\'s Tokens, The God Nation, Bible names) as they are. Reply with the JSON only.';
  const result = await callGemini([{ role: 'user', parts: [{ text: prompt }, { inlineData: { mimeType, data: audioBase64 } }] }], clipSchema, { timeoutMs: 20000, attempts: 1 });
  if (!result || !isLanguage(result.detectedLanguage) || typeof result.transcript !== 'string' || typeof result.translated !== 'string') return null;
  return { detectedLanguage: result.detectedLanguage, transcript: result.transcript.trim(), translatedTranscript: result.translated.trim() };
}

let loggedAvailableModels = false;

/**
 * Calls Gemini's ListModels endpoint and logs every model whose
 * supportedGenerationMethods includes generateContent, so when Gemini 404s
 * on GEMINI_MODEL the real options can be read straight from production
 * logs instead of guessed. Best-effort and silent on its own failure.
 */
async function logAvailableModels(): Promise<void> {
  if (loggedAvailableModels) return;
  loggedAvailableModels = true;
  try {
    const res = await fetch(`${GEMINI_BASE_URL}?pageSize=200&key=${GEMINI_API_KEY}`);
    if (!res.ok) {
      console.error('[translation] ListModels responded with a non-OK status', { status: res.status });
      return;
    }
    const data: any = await res.json();
    const models: any[] = Array.isArray(data?.models) ? data.models : [];
    const generateContentModels = models
      .filter((m) => Array.isArray(m?.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
      .map((m) => m.name);
    console.error('[translation] Gemini models supporting generateContent (looking for a real model name)', { generateContentModels });
  } catch (err) {
    console.error('[translation] ListModels call threw', { error: err instanceof Error ? err.message : String(err) });
  }
}

// The first retry is due this long after the first attempt fails; see
// translationRetry.ts for the rest of the schedule.
export const FIRST_RETRY_DELAY_MS = 5 * 60 * 1000;

/** Queues an item for a later retry. Idempotent: an item already queued
 * keeps its place (one row per item, see TranslationRetry). */
export async function scheduleTranslationRetry(kind: TranslationRetryKind, targetId: string): Promise<void> {
  await prisma.translationRetry
    .upsert({
      where: { kind_targetId: { kind, targetId } },
      create: { kind, targetId, nextAttemptAt: new Date(Date.now() + FIRST_RETRY_DELAY_MS) },
      update: {},
    })
    .catch((err) => {
      console.error('[translation] could not queue a retry', { kind, targetId, error: err instanceof Error ? err.message : String(err) });
    });
}

async function storeOutcome(write: Promise<unknown>): Promise<TranslationOutcome> {
  return write.then(
    () => 'done' as const,
    // The item was deleted in the meantime (P2025) — nothing left to do.
    (err) => (err?.code === 'P2025' ? 'skip' : 'retry'),
  );
}

/** One try at translating an Updates post and storing the result. */
export async function attemptUpdatePostTranslation(postId: string, body: string, opts: GeminiCallOptions = {}): Promise<TranslationOutcome> {
  if (!isTranslationConfigured() || !body.trim()) return 'skip';
  const result = await translateText(body, opts);
  if (!result) return 'retry';
  return storeOutcome(
    prisma.updatePost.update({
      where: { id: postId },
      data: { detectedLanguage: result.detectedLanguage, translatedBody: result.translatedBody, translatedAt: new Date() },
    }),
  );
}

type FrenchFillKind = 'HEADQUARTERS_POST' | 'ANNOUNCEMENT';
interface FrenchFillRow { titleEn: string; titleFr: string | null; bodyEn: string; bodyFr: string | null }
interface FrenchFillDelegate {
  findUnique(args: { where: { id: string }; select: Record<string, true> }): Promise<FrenchFillRow | null>;
  updateMany(args: { where: Record<string, unknown>; data: Record<string, unknown> }): Promise<{ count: number }>;
}

/**
 * One try at filling in the French of a Headquarters post or an announcement. Each has an English
 * and a French box; when the French one is empty, the English is translated into it (title and text
 * separately). If the "English" box was written in French, the French goes in the French box and the
 * English is the translation. Only an EMPTY language is ever filled: what a person wrote is never
 * overwritten.
 */
async function fillMissingFrench(kind: FrenchFillKind, id: string, opts: GeminiCallOptions): Promise<TranslationOutcome> {
  if (!isTranslationConfigured()) return 'skip';
  const delegate = (kind === 'ANNOUNCEMENT' ? prisma.announcement : prisma.headquartersPost) as unknown as FrenchFillDelegate;
  const post = await delegate.findUnique({ where: { id }, select: { titleEn: true, titleFr: true, bodyEn: true, bodyFr: true } });
  if (!post) return 'skip';
  const needBody = !post.bodyFr?.trim() && post.bodyEn.trim() !== '';
  const needTitle = !post.titleFr?.trim() && post.titleEn.trim() !== '';
  if (!needBody && !needTitle) return 'skip';
  const data: { titleEn?: string; titleFr?: string; bodyEn?: string; bodyFr?: string; frAutoTranslated?: boolean } = { frAutoTranslated: true };
  if (needBody) {
    const r = await translateText(post.bodyEn, opts);
    if (!r) return 'retry';
    if (r.detectedLanguage === 'fr') {
      data.bodyFr = post.bodyEn;
      data.bodyEn = r.translatedBody;
    } else data.bodyFr = r.translatedBody;
  }
  if (needTitle) {
    const r = await translateText(post.titleEn, opts);
    if (!r) return 'retry';
    if (r.detectedLanguage === 'fr') {
      data.titleFr = post.titleEn;
      data.titleEn = r.translatedBody;
    } else data.titleFr = r.translatedBody;
  }
  // Written only if the French is still empty (the admin may have filled it in meanwhile).
  const done = await delegate.updateMany({
    where: { id, ...(needBody ? { bodyFr: null } : {}), ...(needTitle ? { titleFr: null } : {}) },
    data,
  });
  return done.count === 1 ? 'done' : 'skip';
}

/**
 * One try at translating a leader instruction (title and text, each on its own, so one long text never holds up the
 * other). Whatever succeeds is saved straight away and an empty side is the only thing ever filled in; if a part
 * failed the outcome is 'retry' and the next try only does what is still missing.
 */
export async function attemptInstructionTranslation(id: string, opts: GeminiCallOptions = {}): Promise<TranslationOutcome> {
  if (!isTranslationConfigured()) return 'skip';
  const i = await prisma.leaderInstruction.findUnique({ where: { id }, select: { title: true, body: true, titleTr: true, bodyTr: true, language: true } });
  if (!i) return 'skip';
  const needBody = !i.bodyTr?.trim() && i.body.trim() !== '';
  const needTitle = !i.titleTr?.trim() && i.title.trim() !== '';
  if (!needBody && !needTitle) return 'skip';
  const [b, t] = await Promise.all([
    needBody ? translateText(i.body, opts).catch(() => null) : Promise.resolve(null),
    needTitle ? translateText(i.title, opts).catch(() => null) : Promise.resolve(null),
  ]);
  const language = i.language ?? b?.detectedLanguage ?? t?.detectedLanguage ?? null;
  try {
    if (b?.translatedBody?.trim()) await prisma.leaderInstruction.updateMany({ where: { id, bodyTr: null }, data: { bodyTr: b.translatedBody, ...(language ? { language } : {}) } });
    if (t?.translatedBody?.trim()) await prisma.leaderInstruction.updateMany({ where: { id, titleTr: null }, data: { titleTr: t.translatedBody, ...(language ? { language } : {}) } });
  } catch {
    return 'retry';
  }
  const bodyOk = !needBody || !!b?.translatedBody?.trim();
  const titleOk = !needTitle || !!t?.translatedBody?.trim();
  return bodyOk && titleOk ? 'done' : 'retry';
}

/**
 * Right after an instruction is saved: gives the translation a few seconds so it goes out already in both languages.
 * A part that is not ready by then keeps going in the background and is retried on the usual schedule (5 min, 15 min,
 * 1 hour), so a slow or busy translator never loses it. Never throws.
 */
export async function translateInstructionBeforeSending(id: string, waitMs = 20000): Promise<void> {
  const work = (async () => {
    try {
      if ((await attemptInstructionTranslation(id, {})) === 'retry') await scheduleTranslationRetry('INSTRUCTION', id);
    } catch {
      await scheduleTranslationRetry('INSTRUCTION', id);
    }
  })();
  await Promise.race([work, new Promise<void>((resolve) => setTimeout(resolve, waitMs))]);
}

/**
 * Safety net: queues the recent instructions that still lack a translation (older ones that failed before this
 * existed, or a retry that gave up while the translator was down). Run when the server starts. Returns how many were queued.
 */
export async function queueUntranslatedInstructions(limit = 50): Promise<number> {
  if (!isTranslationConfigured()) return 0;
  // At most once a day, however many times the app restarts. The day is claimed first, so two servers starting together do not both run it.
  const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
  await prisma.settings.upsert({ where: { id: 'singleton' }, create: { id: 'singleton' }, update: {} }).catch(() => {});
  const claimed = await prisma.settings.updateMany({
    where: { id: 'singleton', OR: [{ instructionTranslationSweptAt: null }, { instructionTranslationSweptAt: { lt: dayAgo } }] },
    data: { instructionTranslationSweptAt: new Date() },
  });
  if (claimed.count !== 1) return 0;
  const since = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000);
  const rows = await prisma.leaderInstruction.findMany({
    where: { createdAt: { gte: since }, OR: [{ titleTr: null }, { bodyTr: null }] },
    orderBy: { createdAt: 'desc' },
    take: limit,
    select: { id: true },
  });
  let k = 0;
  for (const r of rows) {
    await prisma.translationRetry
      .upsert({
        where: { kind_targetId: { kind: 'INSTRUCTION', targetId: r.id } },
        create: { kind: 'INSTRUCTION', targetId: r.id, nextAttemptAt: new Date(Date.now() + 30_000 + k * 20_000) },
        update: {},
      })
      .catch(() => {});
    k++;
  }
  return rows.length;
}

export const attemptHeadquartersPostTranslation = (postId: string, opts: GeminiCallOptions = {}) => fillMissingFrench('HEADQUARTERS_POST', postId, opts);
export const attemptAnnouncementTranslation = (announcementId: string, opts: GeminiCallOptions = {}) => fillMissingFrench('ANNOUNCEMENT', announcementId, opts);

/** One try; a failure that may pass later is queued for the retry schedule (translationRetry.ts). Never throws. */
async function tryThenQueue(kind: FrenchFillKind, id: string): Promise<void> {
  try {
    if ((await fillMissingFrench(kind, id, {})) === 'retry') await scheduleTranslationRetry(kind, id);
  } catch {
    // Best effort: the post itself is already saved.
  }
}

/** In the background, after saving: never holds up the request that triggered it. */
export function translateHeadquartersPostInBackground(postId: string): void {
  void tryThenQueue('HEADQUARTERS_POST', postId);
}
export function translateAnnouncementInBackground(id: string): void {
  void tryThenQueue('ANNOUNCEMENT', id);
}

/**
 * When publishing: give the translation a few seconds so the post goes out in both languages. If it
 * is not done by then, publishing carries on and the translation finishes (or is retried) in the background.
 */
export async function translateBeforePublish(kind: FrenchFillKind, id: string, waitMs = 15000): Promise<void> {
  await Promise.race([tryThenQueue(kind, id), new Promise<void>((resolve) => setTimeout(resolve, waitMs))]);
}

/** One try at translating a group-chat message and storing the result. */
export async function attemptMessageTranslation(messageId: string, body: string, opts: GeminiCallOptions = {}): Promise<TranslationOutcome> {
  if (!isTranslationConfigured() || !body.trim()) return 'skip';
  const result = await translateText(body, opts);
  if (!result) return 'retry';
  return storeOutcome(
    prisma.message.update({
      where: { id: messageId },
      data: { detectedLanguage: result.detectedLanguage, translatedBody: result.translatedBody, translatedAt: new Date() },
    }),
  );
}

/**
 * One try at translating a teaching: its title and text, plus every quiz
 * question or answer that doesn't have its other-language version yet. The
 * quiz columns are textEn/textFr: if the teaching is in French, what the
 * author typed (stored in textEn) moves to textFr and the English goes in
 * textEn, so members of either language read the quiz in their own.
 */
export async function attemptTeachingTranslation(teachingId: string, opts: GeminiCallOptions = {}): Promise<TranslationOutcome> {
  if (!isTranslationConfigured()) return 'skip';
  const teaching = await prisma.teaching.findUnique({
    where: { id: teachingId },
    include: {
      assessment: {
        select: {
          questions: {
            orderBy: { order: 'asc' },
            select: { id: true, textEn: true, textFr: true, options: { orderBy: { order: 'asc' }, select: { id: true, textEn: true, textFr: true } } },
          },
        },
      },
    },
  });
  if (!teaching || teaching.translatedAt) return 'skip';
  const questions = teaching.assessment.questions;
  const result = await translateTeaching(
    { title: teaching.title, text: teaching.text, questions: questions.map((q) => ({ text: q.textEn, options: q.options.map((o) => o.textEn) })) },
    opts,
  );
  if (!result) return 'retry';
  // Each quiz text is filled once; one the author already wrote in both
  // languages is left exactly as written.
  const french = result.detectedLanguage === 'fr';
  const fill = (written: string, other: string) => (french ? { textEn: other, textFr: written } : { textFr: other });
  return storeOutcome(
    prisma.$transaction([
      prisma.teaching.update({
        where: { id: teachingId },
        data: { detectedLanguage: result.detectedLanguage, titleTranslated: result.title, textTranslated: result.text, translatedAt: new Date() },
      }),
      // The chat card shows the title as the message's own text.
      prisma.message.updateMany({
        where: { id: teaching.messageId, translatedAt: null },
        data: { detectedLanguage: result.detectedLanguage, translatedBody: result.title, translatedAt: new Date() },
      }),
      ...questions.flatMap((q, qi) => [
        ...(q.textFr === null ? [prisma.question.update({ where: { id: q.id }, data: fill(q.textEn, result.questions[qi].text) })] : []),
        ...q.options.flatMap((o, oi) =>
          o.textFr === null ? [prisma.option.update({ where: { id: o.id }, data: fill(o.textEn, result.questions[qi].options[oi]) })] : [],
        ),
      ]),
    ]),
  );
}

async function streamToBuffer(stream: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

/** Where TinyASR hears the recordings (the founder, 1 January 2027: everything but live). ASR_GROUPS=test or off on the server. */
const asrWhere = () => String(process.env.ASR_GROUPS ?? 'all').trim().toLowerCase();

/**
 * A voice message or teaching in a group: TinyASR on this server hears it, and Claude corrects and translates the words. Live stays
 * with the usual service, and so does anything TinyASR cannot do just now or is not sure of. In test groups the text is marked 🧪,
 * to tell which service heard it.
 */
async function heardHere(messageId: string, audio: Buffer, opts: GeminiCallOptions): Promise<AudioTranslationResult | null> {
  const where = asrWhere();
  if (where === 'off') return null;
  const m = await prisma.message.findUnique({ where: { id: messageId }, select: { conversation: { select: { community: { select: { name: true } } } } } });
  const test = /\btest\b/i.test(m?.conversation.community.name ?? '');
  if (!m || (where === 'test' && !test)) return null;
  const heard = await transcribeOnServer(audio);
  if (!heard?.text) return null;
  const written = await writeAndTranslate(heard.text, heard.lang, opts);
  const mark = test ? '🧪 ' : '';
  return written && { detectedLanguage: written.detectedLanguage, transcript: mark + written.transcript, translatedTranscript: mark + written.translatedTranscript };
}

/** One try at transcribing+translating a voice note and storing the
 * result. Downloads the object from storage server-side (never exposed to
 * the client). */
export async function attemptMessageAudioTranscription(
  messageId: string,
  storageKey: string,
  mimeType: string,
  opts: GeminiCallOptions = {},
): Promise<TranslationOutcome> {
  // Skip the storage download entirely when unconfigured — no point
  // fetching audio we can't transcribe. callGemini's own warning covers the
  // text-translation path; this one is separate since a pure voice note has
  // no body for that path to ever run.
  if (!isTranslationConfigured()) {
    if (!warnedUnconfigured) {
      warnedUnconfigured = true;
      console.warn('[translation] GEMINI_API_KEY not configured — translation/transcription disabled');
    }
    return 'skip';
  }
  let readFailed = false;
  const object = await getObjectStream({ storageKey }).catch((err) => {
    readFailed = true;
    console.error('[translation] failed to read voice note from storage', { storageKey, error: err instanceof Error ? err.message : String(err) });
    return null;
  });
  if (!object) return readFailed ? 'retry' : 'skip';
  if (object.contentLength && object.contentLength > MAX_INLINE_AUDIO_BYTES) {
    console.warn('[translation] voice note too large to transcribe inline', { storageKey, contentLength: object.contentLength });
    return 'skip';
  }
  const buffer = await streamToBuffer(object.body).catch(() => null);
  if (!buffer) return 'retry';
  const result = (await heardHere(messageId, buffer, opts)) ?? (await transcribeAndTranslateAudio(buffer.toString('base64'), mimeType, opts));
  if (!result) return 'retry';
  return storeOutcome(
    prisma.message.update({
      where: { id: messageId },
      data: {
        transcribedLanguage: result.detectedLanguage,
        transcribedBody: result.transcript,
        translatedTranscript: result.translatedTranscript,
        transcribedAt: new Date(),
      },
    }),
  );
}

// Fire-and-forget from the post/message creation routes — see their call
// sites. A first attempt that fails in a retryable way is queued for later.

export async function translateAndStoreUpdatePost(postId: string, body: string): Promise<void> {
  if ((await attemptUpdatePostTranslation(postId, body)) === 'retry') await scheduleTranslationRetry('UPDATE_POST', postId);
}

export async function translateAndStoreTeaching(teachingId: string): Promise<void> {
  if ((await attemptTeachingTranslation(teachingId)) === 'retry') await scheduleTranslationRetry('TEACHING', teachingId);
}

/** One try at translating a leaders' room message and storing the result. */
export async function attemptRoomMessageTranslation(messageId: string, body: string, opts: GeminiCallOptions = {}): Promise<TranslationOutcome> {
  if (!isTranslationConfigured() || !body.trim()) return 'skip';
  const result = await translateText(body, opts);
  if (!result) return 'retry';
  return storeOutcome(
    prisma.leadershipCollaborationMessage.update({
      where: { id: messageId },
      data: { detectedLanguage: result.detectedLanguage, translatedBody: result.translatedBody, translatedAt: new Date() },
    }),
  );
}

export async function translateAndStoreRoomMessage(messageId: string, body: string): Promise<void> {
  if ((await attemptRoomMessageTranslation(messageId, body)) === 'retry') await scheduleTranslationRetry('LEADERSHIP_ROOM_MESSAGE', messageId);
}

export async function translateAndStoreMessage(messageId: string, body: string): Promise<void> {
  if ((await attemptMessageTranslation(messageId, body)) === 'retry') await scheduleTranslationRetry('MESSAGE_TEXT', messageId);
}

export async function transcribeAndStoreMessageAudio(messageId: string, storageKey: string, mimeType: string): Promise<void> {
  if ((await attemptMessageAudioTranscription(messageId, storageKey, mimeType)) === 'retry') {
    await scheduleTranslationRetry('MESSAGE_AUDIO', messageId);
  }
}
