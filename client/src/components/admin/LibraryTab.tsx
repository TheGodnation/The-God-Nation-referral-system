import { schoolWebsiteUrl, whatsappChatUrl } from '../../lib/followUp';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../lib/api';
import { SearchPicker } from './SearchPicker';
import { PaymentsAndGrace, TrainingPaymentSettings } from './TrainingPaymentsAdmin';
import { PaymentAgentsAdmin } from './PaymentAgentsAdmin';
import { ReferralPayoutsAdmin } from './ReferralPayoutsAdmin';
import { BookDetailsAdmin } from './BookDetailsAdmin';
import { TrainingOrganizer } from './TrainingOrganizer';
import { CertificatesAdmin } from './CertificatesAdmin';
import { ApprovalsInbox } from './ApprovalsInbox';
import { WalkTodayPanel } from './WalkTodayPanel';
import { CreditTokensPanel, WhatsAppCredit } from './WhatsAppCredit';
import { putPdf, type PutResult } from '../../lib/libraryUpload';
import { reportClientError } from '../../lib/reportError';
import { readPdfCover } from '../../lib/bookCover';

interface BookRow {
  id: string;
  kind: 'DEVOTIONAL' | 'TRAINING';
  titleEn: string;
  titleFr: string | null;
  descriptionEn?: string | null;
  descriptionFr?: string | null;
  trainingOrder: number | null;
  devotional: { id: string; titleEn: string } | null;
  hasFile: boolean;
  byteSize: number | null;
  pageCount?: number | null;
  // The French copy of the same book.
  hasFileFr?: boolean;
  byteSizeFr?: number | null;
  pageCountFr?: number | null;
  coverUrl?: string | null;
  coverSource?: 'AUTO' | 'MANUAL' | null;
  chapterCount?: number;
  exam: {
    id: string;
    titleEn: string;
    status: string;
    passMark: number;
    questionCount: number;
    sets?: { setNumber: number; questions: number }[];
  } | null;
}

interface RetakeRow {
  id: string;
  requestedAt: string;
  person: { id: string; name: string; whatsappNumber: string };
  assessmentId: string;
  bookNumber: number | null;
  bookTitleEn: string;
  tries: number;
  lastPercentage: number | null;
  unusedSets: number;
}

interface DevotionalRow {
  id: string;
  titleEn: string;
  status: string;
  startDate: string;
  endDate: string;
  book: { id: string; hasFile: boolean; hasFileFr?: boolean } | null;
  weeklyExams: { id: string; weekNumber: number; status: string; questionCount: number }[];
  offeringCount: number;
}

interface TraineeRow {
  personId: string;
  name: string;
  whatsappNumber: string;
  status: 'REQUESTED' | 'ACTIVE' | 'REVOKED';
  requestedAt: string | null;
  activatedAt: string | null;
  note: string | null;
  graceBooks?: number;
  owedBooks?: number;
  language?: 'en' | 'fr';
  websiteInvitedAt?: string | null;
  approvedByAdmin?: boolean;
  agreedAt?: string | null;
  lastProgressReminderAt?: string | null;
  progress?: StudentProgressRow | null;
}

/** How far a student has gone (worked out by the server from the pages read, the books opened and the exam tries). */
interface StudentProgressRow {
  booksPassed: number;
  totalBooks: number;
  currentBook: { order: number } | null;
  page: number | null;
  pageCount: number | null;
  percentRead: number | null;
  lastReadAt: string | null;
  readiness: 'NOT_STARTED' | 'READING' | 'READY' | 'FAILED' | 'WAITING_NEXT';
  lastScore: { percentage: number; passed: boolean; bookOrder: number } | null;
  finished: boolean;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const daysSince = (iso: string) => Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / DAY_MS));

/** The short progress lines under a student's name in the Students list: where they are, when they last read, the last exam, the last reminder. */
function StudentProgressLines({ tr }: { tr: TraineeRow }) {
  const { t } = useTranslation();
  const p = tr.progress;
  if (!p) return null;
  const idle = p.lastReadAt ? daysSince(p.lastReadAt) : null;
  const idleLong = idle !== null ? idle >= 7 : Boolean(tr.activatedAt && daysSince(tr.activatedAt) >= 7);
  const where = p.currentBook
    ? p.page && p.pageCount
      ? t('library.pr_book', { n: p.currentBook.order, page: p.page, total: p.pageCount, pct: p.percentRead ?? 0 })
      : t('library.pr_book_new', { n: p.currentBook.order })
    : p.finished
      ? t('library.pr_finished')
      : t('library.pr_waiting_next');
  return (
    <span className="mt-0.5 block text-xs text-slate-600" data-testid={`trainee-progress-${tr.personId}`}>
      <span className="block">
        {where} · {t('library.pr_passed', { a: p.booksPassed, b: p.totalBooks })}
        {p.readiness === 'READY' && <b className="ml-1 text-green-700">· {t('library.pr_ready')}</b>}
        {p.readiness === 'FAILED' && <b className="ml-1 text-red-700">· {t('library.pr_failed')}</b>}
      </span>
      <span className={`block ${idleLong ? 'font-semibold text-amber-800' : ''}`}>
        {idle === null ? t('library.pr_never_read') : idle === 0 ? t('library.pr_read_today') : t('library.pr_last_read', { count: idle })}
        {p.lastScore && ` · ${t('library.pr_score', { score: p.lastScore.percentage, n: p.lastScore.bookOrder })} ${p.lastScore.passed ? '✓' : '✗'}`}
        {tr.lastProgressReminderAt && ` · ${t('library.pr_reminded', { count: daysSince(tr.lastProgressReminderAt) })}`}
      </span>
    </span>
  );
}

const MAX_PDF_BYTES = 50 * 1024 * 1024;

/**
 * "Upload PDF" button: authorize → send straight to storage → confirm.
 * Meanwhile this browser reads the PDF's page count and draws page 1 as
 * the book's cover (kept unless the admin chose a cover picture).
 */
function PdfUpload({
  bookId,
  hasFile,
  language = 'en',
  makeCover = true,
  onDone,
}: {
  bookId: string;
  hasFile: boolean;
  /** Which copy of the book this uploads: the English or the French one. */
  language?: 'en' | 'fr';
  /** Draw page 1 of this PDF as that language's cover (kept unless the admin chose a picture). */
  makeCover?: boolean;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [percent, setPercent] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const languageName = t(`library.language_${language}`);

  async function upload(file: File | undefined) {
    if (!file) return;
    setError(null);
    if (file.type !== 'application/pdf') return setError(t('library.pdf_only'));
    if (file.size > MAX_PDF_BYTES) return setError(t('library.pdf_too_large'));
    setBusy(true);
    setPercent(0);
    try {
      const reading = readPdfCover(file);
      // A weak connection often drops a big file once: ask for a fresh link and try again, once.
      let auth: { storageKey: string; uploadUrl: string } | null = null;
      let last: PutResult = { ok: false, status: 0 };
      for (let attempt = 0; attempt < 2 && !last.ok; attempt += 1) {
        auth = await api.post<{ storageKey: string; uploadUrl: string }>(`/api/admin/library/books/${bookId}/file/authorize`, {
          mimeType: 'application/pdf',
          byteSize: file.size,
        });
        setPercent(0);
        last = await putPdf(auth.uploadUrl, file, (f) => setPercent(Math.round(f * 100)));
      }
      if (!last.ok || !auth) {
        // Say what storage answered (or that nothing came back), and tell the server log too.
        reportClientError('upload', new Error(`Book PDF upload failed: storage status ${last.status}, ${file.size} bytes`));
        setError(t('library.upload_failed_detail', { detail: last.status ? `storage ${last.status}` : t('library.upload_no_answer') }));
        return;
      }
      const info = await reading;
      await api.post(`/api/admin/library/books/${bookId}/file`, { storageKey: auth.storageKey, byteSize: file.size, pageCount: info?.pageCount, language });
      if (makeCover && info?.cover) await api.put(`/api/admin/library/books/${bookId}/cover`, { image: info.cover, source: 'AUTO', language }).catch(() => {});
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('library.upload_failed'));
    } finally {
      setBusy(false);
      setPercent(null);
      if (input.current) input.current.value = '';
    }
  }

  return (
    <span className="inline-flex flex-col gap-1">
      <span className="flex items-center gap-2">
        <span className={hasFile ? 'text-green-700' : 'text-amber-700'}>{hasFile ? `✓ ${t('library.pdf_ready_lang', { language: languageName })}` : t('library.no_pdf_lang', { language: languageName })}</span>
        <button type="button" className="btn-secondary px-2 py-1 text-xs" disabled={busy} onClick={() => input.current?.click()}>
          {busy
            ? `${t('library.uploading')}${percent !== null ? ` ${percent}%` : ''}`
            : hasFile
              ? t('library.replace_pdf_lang', { language: languageName })
              : t('library.upload_pdf_lang', { language: languageName })}
        </button>
      </span>
      <input ref={input} type="file" accept="application/pdf" className="hidden" aria-label={t('library.upload_pdf_lang', { language: languageName }) ?? ''} onChange={(e) => upload(e.target.files?.[0])} />
      {error && <span className="text-xs text-red-700">{error}</span>}
    </span>
  );
}

function OfferingSettings() {
  const { t } = useTranslation();
  const [en, setEn] = useState('');
  const [fr, setFr] = useState('');
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    api
      .get<{ instructionsEn: string; instructionsFr: string }>('/api/admin/library/offering-settings')
      .then((r) => {
        setEn(r.instructionsEn);
        setFr(r.instructionsFr);
      })
      .catch(() => {});
  }, []);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaved(false);
    await api.put('/api/admin/library/offering-settings', { instructionsEn: en, instructionsFr: fr });
    setSaved(true);
  }
  return (
    <form onSubmit={save} className="card space-y-2">
      <h3 className="font-semibold text-brand-900">{t('library.offering_heading')}</h3>
      <p className="text-sm text-slate-600">{t('library.offering_help')}</p>
      <textarea className="input" rows={3} aria-label={t('library.offering_en') ?? ''} placeholder={t('library.offering_en') ?? ''} value={en} onChange={(e) => setEn(e.target.value)} />
      <textarea className="input" rows={3} aria-label={t('library.offering_fr') ?? ''} placeholder={t('library.offering_fr') ?? ''} value={fr} onChange={(e) => setFr(e.target.value)} />
      <div className="flex items-center gap-3">
        <button type="submit" className="btn-primary">
          {t('library.save')}
        </button>
        {saved && <span className="text-sm text-green-700">{t('library.saved')}</span>}
      </div>
    </form>
  );
}

function Offerings({ devotionalId }: { devotionalId: string }) {
  const { t } = useTranslation();
  const [data, setData] = useState<{ total: number; count: number; items: { id: string; name: string | null; amount: number | null; createdAt: string }[] } | null>(null);
  useEffect(() => {
    api.get<typeof data>(`/api/admin/library/devotionals/${devotionalId}/offerings`).then(setData).catch(() => {});
  }, [devotionalId]);
  if (!data) return <p className="text-xs text-slate-400">{t('library.loading')}</p>;
  return (
    <div className="mt-2 rounded bg-slate-50 p-2 text-xs">
      <p className="font-semibold">{t('library.offerings_total', { count: data.count, total: data.total.toLocaleString() })}</p>
      <ul className="mt-1 space-y-0.5">
        {data.items.map((o) => (
          <li key={o.id}>
            {o.name ?? '—'}: {o.amount !== null ? `${o.amount.toLocaleString()} XAF` : t('library.amount_not_given')} · {new Date(o.createdAt).toLocaleDateString()}
          </li>
        ))}
      </ul>
    </div>
  );
}

type Tab = 'waiting' | 'students' | 'books' | 'money' | 'certificates';

// Admin "Library & training" tab for Exam World: five big buttons, one short page each.
export function LibraryTab() {
  const { t } = useTranslation();
  const [books, setBooks] = useState<BookRow[]>([]);
  const [devotionals, setDevotionals] = useState<DevotionalRow[]>([]);
  const [trainees, setTrainees] = useState<TraineeRow[]>([]);
  const [retakes, setRetakes] = useState<RetakeRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [openOfferings, setOpenOfferings] = useState<string | null>(null);
  const [openDetails, setOpenDetails] = useState<string | null>(null);
  const [invitesWaiting, setInvitesWaiting] = useState<number | null>(null);
  const [inviteNote, setInviteNote] = useState<string | null>(null);
  const [inviteBusy, setInviteBusy] = useState(false);
  const [messageOpen, setMessageOpen] = useState<string | null>(null);
  const [messageText, setMessageText] = useState('');
  const [messageNote, setMessageNote] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('waiting');
  const [waiting, setWaiting] = useState(0);

  const trainingBooks = books.filter((b) => b.kind === 'TRAINING');

  function load() {
    Promise.all([
      api.get<{ items: BookRow[] }>('/api/admin/library/books'),
      api.get<{ items: DevotionalRow[] }>('/api/admin/library/devotionals'),
      api.get<{ items: TraineeRow[] }>('/api/admin/library/trainees'),
      api.get<{ items: RetakeRow[] }>('/api/admin/library/retakes'),
    ])
      .then(([b, d, tr, rt]) => {
        setBooks(b.items);
        setDevotionals(d.items);
        setTrainees(tr.items);
        setRetakes(rt.items);
      })
      .catch(() => setError(t('library.load_failed')));
  }
  function loadInvites() {
    api.get<{ waiting: number }>('/api/admin/library/website-invites').then((r) => setInvitesWaiting(r.waiting)).catch(() => {});
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(load, []);
  useEffect(loadInvites, []);

  async function sendInvites() {
    setInviteBusy(true);
    setInviteNote(null);
    try {
      const r = await api.post<{ sent: number; failed: number; remaining: number; notConfigured: boolean }>('/api/admin/library/website-invites/send', { limit: 100 });
      setInviteNote(r.notConfigured ? t('library.invites_not_configured') : t('library.invites_result', { sent: r.sent, failed: r.failed, remaining: r.remaining }));
      setInvitesWaiting(r.remaining);
      load();
    } catch (err) {
      setInviteNote(err instanceof ApiError ? err.message : t('library.action_failed'));
    } finally {
      setInviteBusy(false);
    }
  }

  async function sendMessage(personId: string) {
    setMessageNote(null);
    try {
      await api.post(`/api/admin/library/trainees/${personId}/message`, { body: messageText });
      setMessageText('');
      setMessageOpen(null);
      setMessageNote(t('library.trainee_message_sent'));
    } catch (err) {
      setMessageNote(err instanceof ApiError ? err.message : t('library.action_failed'));
    }
  }

  async function act(fn: () => Promise<unknown>) {
    setError(null);
    try {
      await fn();
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('library.action_failed'));
    }
  }

  const examLabel = (exam: { status: string; questionCount: number }) =>
    exam.status === 'DRAFT' ? t('library.exam_draft', { count: exam.questionCount }) : t('library.exam_open', { count: exam.questionCount });

  const tabs: { id: Tab; icon: string; label: string; count?: number }[] = [
    { id: 'waiting', icon: '✅', label: t('library.tab_waiting'), count: waiting },
    { id: 'students', icon: '👥', label: t('library.tab_students') },
    { id: 'books', icon: '📚', label: t('library.tab_books') },
    { id: 'money', icon: '💰', label: t('library.tab_money') },
    { id: 'certificates', icon: '🎓', label: t('library.tab_certificates') },
  ];

  return (
    <div className="space-y-4">
      <nav className="grid grid-cols-2 gap-2 sm:grid-cols-5" aria-label={t('library.tabs_label') ?? ''} data-testid="library-tabs">
        {tabs.map((x) => (
          <button
            key={x.id}
            type="button"
            onClick={() => setTab(x.id)}
            aria-pressed={tab === x.id}
            data-testid={`library-tab-${x.id}`}
            className={`relative rounded-xl border-2 px-2 py-3 text-center text-sm font-bold ${tab === x.id ? 'border-brand-700 bg-brand-700 text-white' : 'border-slate-200 bg-white text-slate-800 hover:border-brand-300'}`}
          >
            <span className="block text-2xl">{x.icon}</span>
            {x.label}
            {x.count ? <span className="absolute right-1 top-1 rounded-full bg-amber-400 px-2 text-xs text-amber-950">{x.count}</span> : null}
          </button>
        ))}
      </nav>
      {error && <p className="text-sm text-red-700">{error}</p>}

      <div hidden={tab !== 'waiting'} className="space-y-6">
        <ApprovalsInbox key={`inbox-${tab === 'waiting'}`} onChanged={load} onCount={setWaiting} />
      </div>

      <div hidden={tab !== 'students'} className="space-y-6">
        <p className="text-sm text-slate-600">{t('library.tab_students_help')}</p>
      <section className="card space-y-3">
        <h3 className="font-semibold text-brand-900">
          {t('library.retakes_heading')} {retakes.length > 0 && <span className="ml-1 rounded-full bg-amber-100 px-2 text-sm text-amber-800">{retakes.length}</span>}
        </h3>
        <p className="text-sm text-slate-600">{t('library.retakes_help')}</p>
        {retakes.length === 0 ? (
          <p className="text-sm text-slate-400">{t('library.retakes_none')}</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {retakes.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <span className="min-w-0">
                  <span className="font-semibold">{r.person.name}</span> <span className="text-slate-500">{r.person.whatsappNumber}</span>
                  <span className="block text-xs text-slate-600">
                    {t('library.book', { number: r.bookNumber ?? '' })}: {r.bookTitleEn} ·{' '}
                    {t('library.retake_tries', { count: r.tries, score: Math.round(r.lastPercentage ?? 0) })}
                  </span>
                  {r.unusedSets === 0 && <span className="block text-xs font-medium text-red-700">{t('library.retake_no_sets')}</span>}
                </span>
                <span className="flex gap-2">
                  <button type="button" className="btn-primary px-3 py-1 text-xs" onClick={() => act(() => api.post(`/api/admin/library/retakes/${r.id}`, { decision: 'GRANT' }))}>
                    {t('library.retake_grant')}
                  </button>
                  <button type="button" className="text-xs text-slate-500 underline" onClick={() => act(() => api.post(`/api/admin/library/retakes/${r.id}`, { decision: 'DECLINE' }))}>
                    {t('library.retake_decline')}
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

        <WhatsAppCredit onChanged={load} />
        <CreditTokensPanel />
        <WalkTodayPanel />
      <section className="card space-y-3">
        <h3 className="font-semibold text-brand-900">{t('library.trainees_heading')}</h3>
        <p className="text-sm text-slate-600">{t('library.trainees_help')}</p>
        <SearchPicker
          placeholder={t('library.search_person') ?? ''}
          searchPath="/api/admin/people?search="
          renderLabel={(p) => `${p.name} (${p.whatsappNumber})`}
          actionLabel={t('library.mark_paid')}
          searchButtonLabel={t('library.search')}
          onPick={(p) => act(() => api.post('/api/admin/library/trainees', { personId: p.id }))}
        />
        <div className="space-y-2 rounded-lg bg-slate-50 p-3" data-testid="website-invites">
          <p className="text-sm font-semibold text-slate-800">{t('library.invites_title')}</p>
          <p className="text-xs text-slate-600">{t('library.invites_help')}</p>
          {invitesWaiting !== null && (
            <p className="text-sm text-slate-700" data-testid="invites-waiting">
              {invitesWaiting > 0 ? t('library.invites_waiting', { count: invitesWaiting }) : t('library.invites_none')}
            </p>
          )}
          {invitesWaiting !== null && invitesWaiting > 0 && (
            <button type="button" className="btn-secondary px-3 py-1.5 text-sm" disabled={inviteBusy} onClick={() => void sendInvites()} data-testid="invites-send">
              {t('library.invites_send', { count: Math.min(100, invitesWaiting) })}
            </button>
          )}
          {inviteNote && <p className="text-sm text-slate-700" role="status">{inviteNote}</p>}
        </div>
        {messageNote && <p className="text-sm text-slate-700" role="status">{messageNote}</p>}
        <ul className="divide-y divide-slate-100">
          {trainees.map((tr) => (
            <li key={tr.personId} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <span>
                <span className="font-semibold">{tr.name}</span> <span className="text-slate-500">{tr.whatsappNumber}</span>
                <span className={`ml-2 rounded px-2 py-0.5 text-xs ${tr.status === 'ACTIVE' ? 'bg-green-100 text-green-800' : tr.status === 'REQUESTED' ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-600'}`}>
                  {t(`library.status_${tr.status.toLowerCase()}`)}
                </span>
                {tr.status === 'ACTIVE' && (
                  <span className="block text-xs text-slate-600">
                    {t('library.trainee_owed', { count: tr.owedBooks ?? 0 })}
                    {(tr.graceBooks ?? 0) > 0 && ` · ${t('library.trainee_grace', { count: tr.graceBooks })}`}
                  </span>
                )}
                {tr.status === 'ACTIVE' && <StudentProgressLines tr={tr} />}
              </span>
              {tr.status === 'ACTIVE' ? (
                <span className="flex items-center gap-3">
                  <select
                    className="input w-auto py-1 text-xs"
                    aria-label={t('library.grace_set', { name: tr.name }) ?? ''}
                    value={tr.graceBooks ?? 0}
                    onChange={(e) => act(() => api.post(`/api/admin/library/trainees/${tr.personId}/grace`, { books: parseInt(e.target.value, 10) }))}
                  >
                    {[0, 1, 2, 3, 4, 5].map((n) => (
                      <option key={n} value={n}>
                        {n === 0 ? t('library.grace_none_option') : t('library.grace_option', { count: n })}
                      </option>
                    ))}
                  </select>
                  <button type="button" className="text-xs text-slate-500 underline" onClick={() => window.confirm(t('library.confirm_revoke') ?? '') && act(() => api.post(`/api/admin/library/trainees/${tr.personId}/revoke`))}>
                    {t('library.revoke')}
                  </button>
                </span>
              ) : (
                <button type="button" className="btn-primary px-3 py-1 text-xs" onClick={() => act(() => api.post('/api/admin/library/trainees', { personId: tr.personId }))}>
                  {tr.status === 'REQUESTED' ? t('library.approve_start') : t('library.mark_paid')}
                </button>
              )}
              <span className="flex w-full flex-wrap items-center gap-2">
                <button type="button" className="btn-secondary px-3 py-1 text-xs" onClick={() => { setMessageOpen(messageOpen === tr.personId ? null : tr.personId); setMessageText(''); setMessageNote(null); }} data-testid={`trainee-message-${tr.personId}`}>
                  {t('library.trainee_message')}
                </button>
                <a
                  href={whatsappChatUrl(tr.whatsappNumber, t('library.wa_continue_text', { lng: tr.language ?? 'en', url: schoolWebsiteUrl(tr.language ?? 'en') }))}
                  target="_blank"
                  rel="noreferrer"
                  className="rounded-lg bg-green-600 px-3 py-1 text-xs font-semibold text-white no-underline hover:bg-green-700"
                  data-testid={`trainee-whatsapp-${tr.personId}`}
                >
                  {t('library.trainee_whatsapp')}
                </a>
              </span>
              {messageOpen === tr.personId && (
                <span className="flex w-full flex-col gap-2">
                  <textarea className="input min-h-[4rem]" value={messageText} maxLength={4000} placeholder={t('library.trainee_message_placeholder', { name: tr.name }) ?? ''} aria-label={t('library.trainee_message_placeholder', { name: tr.name }) ?? ''} onChange={(e) => setMessageText(e.target.value)} />
                  <button type="button" className="btn-primary self-start px-3 py-1 text-xs" disabled={!messageText.trim()} onClick={() => void sendMessage(tr.personId)} data-testid={`trainee-message-send-${tr.personId}`}>
                    {t('library.trainee_message_send')}
                  </button>
                </span>
              )}
            </li>
          ))}
        </ul>
      </section>
      </div>

      <div hidden={tab !== 'books'} className="space-y-6">
        <p className="text-sm text-slate-600">{t('library.intro')}</p>
      <section className="card space-y-3">
        <h3 className="font-semibold text-brand-900">🎓 {t('library.training_heading')}</h3>
        <TrainingOrganizer onChanged={load} />
        <ul className="divide-y divide-slate-100">
          {trainingBooks.map((b) => (
            <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <span className="min-w-0">
                <span className="block font-semibold text-slate-800">
                  {t('library.book', { number: b.trainingOrder })}: {b.titleEn}
                </span>
                <span className="block text-xs text-slate-500">
                  {[b.pageCount ? t('school.pages', { count: b.pageCount }) : null, t('school.chapters', { count: b.chapterCount ?? 0 }), b.coverUrl ? t('library.has_cover') : null]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
                <button type="button" className="text-xs text-brand-700 underline" onClick={() => setOpenDetails(openDetails === b.id ? null : b.id)}>
                  {openDetails === b.id ? t('library.details_close') : t('library.details_open')}
                </button>
              </span>
              <span className="flex flex-wrap items-center gap-3">
                <PdfUpload bookId={b.id} hasFile={b.hasFile} language="en" onDone={load} />
                <PdfUpload bookId={b.id} hasFile={Boolean(b.hasFileFr)} language="fr" onDone={load} />
                {b.exam && (
                  <span className="text-xs text-slate-600">
                    {examLabel(b.exam)} · {t('library.pass_mark', { mark: b.exam.passMark })}
                    {b.exam.sets && b.exam.sets.length > 0 && (
                      <> · {b.exam.sets.map((x) => t('library.set_short', { number: x.setNumber, count: x.questions })).join(', ')}</>
                    )}
                  </span>
                )}
              </span>
              {openDetails === b.id && <BookDetailsAdmin book={b} onChanged={load} />}
            </li>
          ))}
        </ul>
        <p className="text-xs text-slate-500">{t('library.questions_hint')}</p>
      </section>

      <section className="card space-y-3">
        <h3 className="font-semibold text-brand-900">📖 {t('library.devotionals_heading')}</h3>
        {devotionals.length === 0 && <p className="text-sm text-slate-500">{t('library.no_devotionals')}</p>}
        <ul className="divide-y divide-slate-100">
          {devotionals.map((d) => {
            const nextWeek = d.weeklyExams.reduce((max, w) => Math.max(max, w.weekNumber), 0) + 1;
            return (
              <li key={d.id} className="space-y-2 py-3 text-sm">
                <p className="font-semibold text-slate-800">
                  {d.titleEn} <span className="font-normal text-slate-400">({d.status})</span>
                </p>
                <div>
                  {d.book ? (
                    <span className="flex flex-wrap items-center gap-3">
                      <PdfUpload bookId={d.book.id} hasFile={d.book.hasFile} language="en" onDone={load} />
                      <PdfUpload bookId={d.book.id} hasFile={Boolean(d.book.hasFileFr)} language="fr" onDone={load} />
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="btn-secondary px-2 py-1 text-xs"
                      onClick={() => act(() => api.post('/api/admin/library/books', { kind: 'DEVOTIONAL', titleEn: d.titleEn, devotionalId: d.id }))}
                    >
                      ＋ {t('library.add_devotional_book')}
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {d.weeklyExams.map((w) => (
                    <span key={w.id} className="rounded bg-slate-100 px-2 py-1 text-xs">
                      {t('library.week', { number: w.weekNumber })}: {examLabel(w)}
                    </span>
                  ))}
                  {nextWeek <= 6 && (
                    <button
                      type="button"
                      className="btn-secondary px-2 py-1 text-xs"
                      onClick={() => act(() => api.post(`/api/admin/library/devotionals/${d.id}/weekly-exams`, { weekNumber: nextWeek }))}
                    >
                      ＋ {t('library.add_week_exam', { number: nextWeek })}
                    </button>
                  )}
                </div>
                <button type="button" className="text-xs text-brand-700 underline" onClick={() => setOpenOfferings(openOfferings === d.id ? null : d.id)}>
                  {t('library.offerings_link', { count: d.offeringCount })}
                </button>
                {openOfferings === d.id && <Offerings devotionalId={d.id} />}
              </li>
            );
          })}
        </ul>
        <p className="text-xs text-slate-500">{t('library.questions_hint')}</p>
      </section>

      </div>

      <div hidden={tab !== 'money'} className="space-y-6">
        <p className="text-sm text-slate-600">{t('library.tab_money_help')}</p>
        <PaymentsAndGrace key={`pay-${tab === 'money'}`} books={trainingBooks} onChanged={load} />
        <TrainingPaymentSettings />
        <PaymentAgentsAdmin />
        <OfferingSettings />
        <ReferralPayoutsAdmin />
      </div>

      <div hidden={tab !== 'certificates'} className="space-y-6">
        <p className="text-sm text-slate-600">{t('library.tab_certificates_help')}</p>
        <CertificatesAdmin key={`cert-${tab === 'certificates'}`} />
      </div>
    </div>
  );
}
