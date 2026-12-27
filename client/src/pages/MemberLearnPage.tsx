import { useEffect, useRef, useState, type ReactNode } from 'react';
import { TokenText } from '../components/TokenText';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { PageShell } from '../components/PageShell';
import { MyLeaderCard, StudyNowCard } from '../components/learn/MyStudy';
import { JourneyDots, journeyOf } from '../components/learn/JourneyDots';
import { type SchoolBook, type SchoolSummary, programmeTotal, useTr } from '../components/learn/schoolBits';
import { BookCover } from '../components/learn/BookCover';
import { DiplomaArticle } from '../components/learn/DiplomaArticle';
import { CertificateInfo, MemberCertificateCard } from '../components/certificate/MemberCertificateCard';
import { prepareIntro } from '../lib/curriculumText';
import { usePublicSettings } from '../lib/usePublicSettings';
import { useOpenLeadershipChat } from '../components/contact/ContactLeadership';
import { Avatar } from '../components/Avatar';
import { ClayIcon } from '../components/avatar3d';
import { NotificationBell } from '../components/NotificationBell';
import { MemberNav } from '../components/member/MemberNav';
import { api } from '../lib/api';
import { cachedFirst } from '../lib/cachedGet';
import { useStoreApp } from '../lib/storeApp';
import { useMemberAuth } from '../lib/MemberAuthContext';

interface WeeklyExam {
  id: string;
  weekNumber: number;
  titleEn: string;
  titleFr: string | null;
  passMark: number;
  open: boolean;
  // When this exam opens (the Dominion Clinic rhythm).
  opensAt?: string;
  firstScore: number | null;
  firstPassed: boolean | null;
  tries: number;
}

interface DevotionalRow {
  id: string;
  titleEn: string;
  titleFr: string | null;
  descriptionEn: string | null;
  descriptionFr: string | null;
  startDate: string;
  endDate: string;
  bookId: string | null;
  // Whether the monthly book was sent to this member (older servers: assume yes).
  bookSent?: boolean;
  iGaveOffering: boolean;
  exams: WeeklyExam[];
}

interface ExamWorld {
  offering?: { instructionsEn: string | null; instructionsFr: string | null };
  devotionals: DevotionalRow[];
  training: SchoolSummary;
}

// The free-will offering for the month's book: the ministry's numbers, then the way to the Support page, where the member writes
// to a representative after giving (the representative confirms once they have received it).
function OfferingBox({ instructions }: { instructions: string | null }) {
  const { t } = useTranslation();
  const store = useStoreApp();
  if (!instructions || store) return null;
  return (
    <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
      <p className="font-semibold">🙏 {t('learn.offering_title')}</p>
      <p className="mt-1 whitespace-pre-wrap">{instructions}</p>
      <p className="mt-1 text-xs text-amber-800">{t('learn.offering_optional')}</p>
      <Link to="/member/give" className="mt-2 inline-block font-semibold underline" data-testid="learn-offering-support">
        {t('learn.offering_after')}
      </Link>
    </div>
  );
}

// "Learn" (redesigned with the founder, 12 December 2026): two tabs, the Leadership Academy and the Dominion Clinic. The Academy is all
// on one page, so a newcomer understands everything without looking for another page: the founder's welcome with "Start Book 1" and
// "Talk to …", chips that jump to each part, the diploma at a glance (and the full introduction), how it works, the books level by
// level (each opens in place), the certificate, the cost (never in the Play Store app), what comes after, and common questions.
type Tab = 'academy' | 'clinic';

interface Founder {
  personId: string;
  name: string;
  photoUrl: string | null;
}

function useFounder(): Founder | null {
  const { member } = useMemberAuth();
  const [founder, setFounder] = useState<Founder | null>(null);
  useEffect(() => {
    cachedFirst<{ founder: Founder | null }>('/api/member/contact/founder', `founder:${member?.personId ?? ''}`, (r) => setFounder(r.founder)).catch(() => setFounder(null));
  }, [member?.personId]);
  return founder;
}

/** Where someone stands with a book, in a few words (the same words as the book list always used). */
function useBookLine() {
  const { t } = useTranslation();
  return (b: SchoolBook, nowId: string | undefined) => {
    const done = Boolean(b.exam?.passed || b.credited);
    if (done) return { text: b.credited ? t('learn.credited_whatsapp') : t('learn.passed_with', { score: Math.round(b.exam?.bestPercentage ?? 0) }), tone: 'done' as const };
    if (b.id === nowId) return { text: b.unlocked ? t('study.ladder_now') : t('learn.badge_first'), tone: 'now' as const };
    if (b.unlocked) return { text: t('school.open_for_you'), tone: 'open' as const };
    if (b.lockedBecause === 'PAYMENT') return { text: t('learn.locked_payment', { number: b.trainingOrder - 1 }), tone: 'later' as const };
    if (b.lockedBecause === 'PREVIOUS_EXAM') return { text: t('learn.locked_exam', { number: b.trainingOrder - 1 }), tone: 'later' as const };
    return { text: t('study.ladder_later'), tone: 'later' as const };
  };
}

const TONE: Record<'done' | 'now' | 'open' | 'later', string> = {
  done: 'bg-emerald-100 text-emerald-800',
  now: 'bg-amber-100 text-amber-900',
  open: 'bg-brand-100 text-brand-800',
  later: 'bg-slate-100 text-slate-600',
};

function Heading({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <h2 id={id} className="scroll-mt-16 pt-3 font-serif text-[19px] font-bold text-brand-900">
      {children}
    </h2>
  );
}

/** The stored book description has stray emphasis marks (_like this_); show it as plain words. */
const plain = (text: string) => text.replace(/[*_]+/g, '').trim();

function BookRow({ b, nowId, open, onToggle }: { b: SchoolBook; nowId: string | undefined; open: boolean; onToggle: () => void }) {
  const { t } = useTranslation();
  const tr = useTr();
  const line = useBookLine()(b, nowId);
  const title = tr(b.titleEn, b.titleFr);
  const description = plain(tr(b.descriptionEn ?? '', b.descriptionFr));
  // The book being read now: a progress line and a button to carry on, right on its card.
  const reading = line.tone === 'now' && b.unlocked && b.canRead;
  const page = b.lastPage ?? 0;
  const pct = b.pageCount && page > 0 ? Math.min(100, Math.round((page / b.pageCount) * 100)) : 0;
  return (
    <li className="rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-[0_1px_3px_rgba(15,34,96,0.08),0_8px_20px_rgba(15,34,96,0.06)]">
      <button type="button" onClick={onToggle} aria-expanded={open} className="flex w-full items-start gap-3.5 text-left" data-testid={`learn-book-${b.trainingOrder}`}>
        {/* A big cover, easy to see on a phone. */}
        <span className="w-28 shrink-0" aria-hidden="true">
          <BookCover compact number={b.trainingOrder} title={title} coverUrl={b.coverUrl ?? null} coverUrlFr={b.coverUrlFr ?? null} className="shadow-[0_8px_18px_rgba(11,42,111,0.35)]" />
        </span>
        <span className="min-w-0 flex-1">
          <small className="block text-[11.5px] font-extrabold uppercase tracking-[0.12em] text-amber-700">{t('learn.book', { number: b.trainingOrder })}</small>
          <b className="mt-0.5 block font-serif text-[19px] font-bold leading-tight text-brand-900">{title}</b>
          <span className={`mt-1.5 inline-block rounded-full px-2.5 py-0.5 text-[12px] font-extrabold ${TONE[line.tone]}`}>
            {line.tone === 'later' ? '🔒 ' : line.tone === 'done' ? '✓ ' : ''}
            {line.text}
          </span>
          {reading && b.pageCount ? (
            <span className="mt-2 block" data-testid={`learn-book-progress-${b.trainingOrder}`}>
              <span className="block h-[7px] rounded-full bg-slate-200"><i className="block h-[7px] rounded-full bg-gold-400" style={{ width: `${pct}%` }} /></span>
              <span className="mt-1 block text-[12.5px] text-slate-500">{page > 0 ? `${t('meHome.page_of', { page, total: b.pageCount })} · ${pct}%` : t('meHome.not_started')}</span>
            </span>
          ) : null}
          {/* A short taste only; the whole text opens on a tap. */}
          {description && !open && !(reading && b.pageCount) && (
            <span className="mt-1.5 line-clamp-3 text-[14px] leading-snug text-slate-600" data-testid={`learn-book-short-${b.trainingOrder}`}>{description}</span>
          )}
          <span className="mt-1.5 flex items-center gap-1 text-[14px] font-extrabold text-brand-700">
            {open ? t('learn.book_less') : t('learn.book_more')}
            <span className={`transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true">⌄</span>
          </span>
        </span>
      </button>
      {reading && (
        <Link to={`/member/read/${b.id}`} className="mt-3 block rounded-xl bg-brand-900 py-3 text-center text-[15.5px] font-extrabold text-white no-underline" data-testid={`learn-book-continue-${b.trainingOrder}`}>
          {page > 0 ? t('study.continue_reading') : t('study.start_reading')}
        </Link>
      )}
      {open && (
        <div className="mt-3 space-y-3 border-t border-slate-100 pt-3 text-[15px] leading-relaxed text-slate-700" data-testid={`learn-book-open-${b.trainingOrder}`}>
          {description && <p data-testid={`learn-book-full-${b.trainingOrder}`}>{description}</p>}
          {(b.pageCount || b.chapterCount) && (
            <p className="text-[13px] font-semibold text-slate-500">
              {[b.pageCount ? t('academy.pages', { n: b.pageCount }) : null, b.chapterCount ? t('academy.chapters', { n: b.chapterCount }) : null].filter(Boolean).join(' · ')}
            </p>
          )}
          <div className="flex flex-col gap-2">
            {b.canRead && (
              <Link to={`/member/read/${b.id}`} className="rounded-xl bg-brand-900 py-3 text-center text-[15px] font-extrabold text-white no-underline">
                ▶ {t('academy.read')}
              </Link>
            )}
            <Link to={`/member/school/${b.id}`} className="rounded-xl bg-brand-50 py-3 text-center text-[15px] font-extrabold text-brand-700 no-underline">
              {t('academy.book_page')}
            </Link>
          </div>
        </div>
      )}
    </li>
  );
}

function AcademyTab({ training, pending, waitingChat, onChanged }: { training: SchoolSummary; pending: boolean; waitingChat: string | null; onChanged: () => void }) {
  const { t } = useTranslation();
  const tr = useTr();
  const store = useStoreApp();
  const { member } = useMemberAuth();
  const { content } = usePublicSettings();
  const founder = useFounder();
  const chat = useOpenLeadershipChat();
  const journey = journeyOf(training);
  const [moreAfter, setMoreAfter] = useState(false);
  const [openBook, setOpenBook] = useState<string | null>(null);
  const [cert, setCert] = useState<CertificateInfo | null>(null);
  const nowRef = useRef<HTMLDivElement>(null);
  const lang = tr('En', 'Fr');
  const custom = (key: string) => (content?.[`${key}${lang}`] ?? '').trim();
  // His title and name as members know him; the photo comes from his profile.
  const founderName = t('academy.founder_default');

  function loadCertificate(again = true) {
    cachedFirst<CertificateInfo>('/api/member/certificate', `certificate:${member?.personId ?? ''}`, setCert, again).catch(() => setCert(null));
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => loadCertificate(false), []);

  const books = [...training.books].sort((a, b) => a.trainingOrder - b.trainingOrder);
  const total = programmeTotal(training) || books.length;
  const levels = (training.levels ?? []).map((l) => ({ level: l, books: books.filter((b) => b.levelId === l.id) })).filter((g) => g.books.length > 0);
  const known = new Set(levels.map((g) => g.level.id));
  const loose = books.filter((b) => !b.levelId || !known.has(b.levelId));
  const groups = [...levels.map((g) => ({ id: g.level.id, title: tr(g.level.titleEn, g.level.titleFr), books: g.books })), ...(loose.length ? [{ id: 'none', title: '', books: loose }] : [])];
  const nowId = books.find((b) => b.unlocked && !b.exam?.passed && !b.credited)?.id ?? (training.enrollment !== 'ACTIVE' ? books[0]?.id : undefined);
  const price = (training.price ?? 1200).toLocaleString(tr('en-GB', 'fr-FR'));
  const introRaw = training.intro ? tr(training.intro.en, training.intro.fr) : '';
  const introText = introRaw ? prepareIntro(introRaw, { store, books: total, levels: levels.length, price: training.price ?? 1200 }) : '';
  const newcomer = training.enrollment !== 'ACTIVE';
  const payment = tr(training.paymentInstructionsEn ?? '', training.paymentInstructionsFr);

  const chips: { id: string; label: string }[] = [
    { id: 'academy-overview', label: t('academy.chip_overview') },
    { id: 'academy-how', label: t('academy.chip_how') },
    { id: 'academy-books', label: t('academy.chip_books') },
    { id: 'academy-certificate', label: t('academy.chip_certificate') },
    ...(store ? [] : [{ id: 'academy-cost', label: t('academy.chip_cost') }]),
    { id: 'academy-questions', label: t('academy.chip_questions') },
  ];
  const jump = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const fact = (icon: string, k: string, v: string) => (
    <div className="rounded-2xl border border-slate-200/80 bg-white p-3">
      <span className="text-xl" aria-hidden="true">
        {icon}
      </span>
      <small className="mt-0.5 block text-[10.5px] font-black tracking-[0.08em] text-amber-700">{k}</small>
      <b className="block text-[13px] leading-snug text-brand-900">{v}</b>
    </div>
  );
  const faqs = [1, 2, 3, 4].map((i) => ({ q: custom(`academyFaq${i}Q`) || t(`academy.q${i}`), a: custom(`academyFaq${i}A`) || t(`academy.a${i}`) }));

  return (
    <div className="space-y-4 pt-4" data-testid="learn-school">
      {/* 1. The founder's welcome (for someone who has not begun), then the one card that says what to do now. */}
      {newcomer && (
        <section className="rounded-3xl border border-slate-200/70 bg-white p-4 shadow-[0_8px_20px_rgba(15,34,96,0.07)]" data-testid="academy-welcome">
          <div className="flex items-center gap-3">
            <Avatar name={founderName} photoUrl={founder?.photoUrl} personId={founder?.personId} size={52} noLink />
            <span>
              <b className="block text-[15px] text-brand-900">{founderName}</b>
              <small className="text-[11px] font-black tracking-[0.1em] text-amber-700">{t('academy.founder_role')}</small>
            </span>
          </div>
          <p className="mt-3 border-l-[3px] border-gold-400 pl-3 font-serif text-[14px] italic leading-relaxed text-slate-700">“{custom('academyWelcome') || (store ? t('academy.welcome_store') : t('academy.welcome'))}”</p>
          <button type="button" onClick={() => void chat.open()} disabled={chat.busy} className="mt-3 flex w-full items-center justify-center gap-2 rounded-2xl border-2 border-brand-200 bg-white px-3 py-2.5 text-[14.5px] font-extrabold text-brand-700" data-testid="academy-talk">
            <ClayIcon name="chats" size={24} />
            {t('academy.talk', { name: founderName })}
          </button>
          {chat.error && <p role="alert" className="mt-1 text-sm text-red-700">{chat.error}</p>}
        </section>
      )}
      {/* Someone studying: the founder walks with them, one tap opens their chat with him. */}
      {journey && (
        <section className="rounded-3xl border-[1.5px] border-gold-400 bg-amber-50 p-3.5" data-testid="academy-walking">
          <button type="button" onClick={() => void chat.open()} disabled={chat.busy} className="flex w-full items-center gap-3 text-left">
            <Avatar name={founderName} photoUrl={founder?.photoUrl} personId={founder?.personId} size={46} noLink />
            <span className="min-w-0 flex-1">
              <b className="block text-[14.5px] leading-snug text-brand-900">{t('walk.with_you', { name: founderName })}</b>
              <small className="block text-[12px] font-semibold text-amber-800">
                {journey.current ? t('walk.line', { n: journey.current, done: journey.done, total: journey.total }) : t('walk.line_done', { done: journey.done, total: journey.total })}
              </small>
            </span>
            <span aria-hidden="true" className="text-xl font-black text-brand-700">›</span>
          </button>
          <JourneyDots journey={journey} className="mt-2.5" />
        </section>
      )}
      <div ref={nowRef} className="scroll-mt-16">
        <StudyNowCard summary={training} pending={pending} chatId={waitingChat} onChanged={onChanged} />
      </div>
      {training.enrollment === 'ACTIVE' && <MyLeaderCard />}

      {/* After the books: the invitation to the team, short, with "Read more". */}
      <section className="rounded-2xl border border-slate-200/80 bg-white p-3.5" data-testid="academy-after">
        <b className="block text-[14px] text-brand-900">🌍 {t('academy.after_team')}</b>
        <p className="mt-1 text-[13.5px] leading-relaxed text-slate-700">{t('academy.after_team_v')}</p>
        {moreAfter && <p className="mt-2 text-[13.5px] leading-relaxed text-slate-700" data-testid="academy-after-more">{t('academy.after_v')}</p>}
        <button type="button" onClick={() => setMoreAfter((v) => !v)} className="mt-1.5 text-[13px] font-extrabold text-brand-700 underline" data-testid="academy-after-toggle">
          {moreAfter ? t('academy.read_less') : t('academy.read_more')}
        </button>
      </section>

      {/* 2. Chips that jump to each part of the page. */}
      <nav className="sticky top-0 z-10 -mx-4 flex gap-1.5 overflow-x-auto bg-slate-50/95 px-4 py-2 backdrop-blur" aria-label={t('academy.title') ?? ''} data-testid="academy-chips">
        {chips.map((c) => (
          <button key={c.id} type="button" onClick={() => jump(c.id)} className="shrink-0 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-[12.5px] font-extrabold text-slate-700">
            {c.label}
          </button>
        ))}
      </nav>

      {/* 3. The diploma at a glance, and the founder's full introduction. */}
      <section aria-labelledby="academy-overview" className="space-y-2">
        <Heading id="academy-overview">{t('academy.glance')}</Heading>
        <div className="grid grid-cols-2 gap-2" data-testid="academy-facts">
          {fact('🎓', t('academy.f_award'), t('academy.f_award_v'))}
          {fact('📚', t('academy.f_programme'), levels.length > 1 ? t('academy.f_programme_v', { books: total, levels: levels.length }) : t('academy.f_programme_flat', { books: total }))}
          {fact('👥', t('academy.f_who'), t('academy.f_who_v'))}
          {fact('⏱️', t('academy.f_pace'), t('academy.f_pace_v'))}
          {fact('📝', t('academy.f_exams'), t('academy.f_exams_v'))}
          {fact('📱', t('academy.f_where'), t('academy.f_where_v'))}
        </div>
        {introText && (
          <details className="rounded-2xl border border-slate-200/80 bg-white px-3.5 py-2.5" data-testid="academy-intro-fold">
            <summary className="cursor-pointer list-none font-extrabold text-brand-700">📜 {t('academy.read_intro')} ⌄</summary>
            <div className="pt-3">
              <DiplomaArticle text={introText} banner={false} />
            </div>
          </details>
        )}
      </section>

      {/* 4. How it works. */}
      <section aria-labelledby="academy-how" className="space-y-2">
        <Heading id="academy-how">{t('academy.how')}</Heading>
        <ol className="divide-y divide-slate-100 rounded-2xl border border-slate-200/80 bg-white px-3" data-testid="academy-steps">
          {[
            { icon: <ClayIcon name="chats" size={28} />, title: t('academy.s1'), text: t('academy.s1_v', { name: founderName }) },
            { icon: <ClayIcon name="learn" size={28} />, title: t('academy.s2'), text: t('academy.s2_v') },
            { icon: <span className="text-2xl">✍️</span>, title: t('academy.s3'), text: t('academy.s3_v') },
            { icon: <span className="text-2xl">🔓</span>, title: t('academy.s4'), text: t('academy.s4_v') },
          ].map((s, i) => (
            <li key={i} className="flex items-center gap-3 py-2.5">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-900 text-[12px] font-black text-gold-400">{i + 1}</span>
              <span className="flex w-8 shrink-0 justify-center" aria-hidden="true">
                {s.icon}
              </span>
              <span>
                <b className="block text-[14px] text-brand-900">{s.title}</b>
                <span className="text-[12.5px] text-slate-600">{s.text}</span>
              </span>
            </li>
          ))}
        </ol>
      </section>

      {/* 5. The books: a shelf of covers, then level by level; each book opens in place. */}
      <section aria-labelledby="academy-books" className="space-y-2" data-testid="academy-books">
        <Heading id="academy-books">{t('academy.books')}</Heading>
        <p className="text-[12.5px] text-slate-600">{t('academy.books_hint')}</p>
        <div className="-mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-1" data-testid="academy-shelf">
          {books.map((b) => (
            <button
              key={b.id}
              type="button"
              onClick={() => {
                setOpenBook(b.id);
                window.setTimeout(() => document.querySelector(`[data-testid="learn-book-${b.trainingOrder}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
              }}
              className="w-24 shrink-0 snap-start text-left"
            >
              <BookCover number={b.trainingOrder} title={tr(b.titleEn, b.titleFr)} coverUrl={b.coverUrl ?? null} coverUrlFr={b.coverUrlFr ?? null} />
              <b className="mt-1 block text-[12px] text-brand-900">{t('learn.book', { number: b.trainingOrder })}</b>
            </button>
          ))}
        </div>
        {groups.map((g) => (
          <div key={g.id}>
            {g.title && <p className="mb-1 mt-3 text-[11px] font-black uppercase tracking-[0.12em] text-slate-500">{g.title}</p>}
            <ol className="space-y-3">
              {g.books.map((b) => (
                <BookRow key={b.id} b={b} nowId={nowId} open={openBook === b.id} onToggle={() => setOpenBook((o) => (o === b.id ? null : b.id))} />
              ))}
            </ol>
          </div>
        ))}
      </section>

      {/* 6. The certificate. */}
      <section aria-labelledby="academy-certificate" className="space-y-2">
        <Heading id="academy-certificate">{t('academy.certificate')}</Heading>
        {cert && <MemberCertificateCard info={cert} onChanged={loadCertificate} />}
      </section>

      {/* 7. The cost (never in the Play Store app). */}
      {!store && (
        <section aria-labelledby="academy-cost" className="space-y-2" data-testid="learn-price">
          <Heading id="academy-cost">{t('academy.cost')}</Heading>
          <div className="rounded-2xl border border-slate-200/80 bg-white p-3.5 text-[13.5px] leading-relaxed text-slate-700">
            <p>{t('academy.cost_v', { price })}</p>
            {payment && <p className="mt-2 whitespace-pre-wrap text-[13px] text-slate-600">{payment}</p>}
          </div>
        </section>
      )}

      {/* 9. Questions. */}
      <section aria-labelledby="academy-questions" className="space-y-2" data-testid="academy-faq">
        <Heading id="academy-questions">{t('academy.questions')}</Heading>
        <div className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200/80 bg-white">
          {faqs.map((f, i) => (
            <details key={i} className="group px-3.5 py-3">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-[13.5px] font-bold text-brand-900">
                {f.q}
                <span className="text-slate-400 transition-transform group-open:rotate-180">⌄</span>
              </summary>
              <p className="mt-2 whitespace-pre-wrap text-[13px] leading-relaxed text-slate-600">{f.a}</p>
            </details>
          ))}
        </div>
      </section>

      {/* 10. Ready? (for someone who has not begun). */}
      {newcomer && (
        <section className="rounded-3xl bg-[radial-gradient(120%_120%_at_100%_0%,#2f54d8_0%,#0f2260_60%)] p-4 text-center text-white" data-testid="academy-ready">
          <b className="font-serif text-[18px]">{t('academy.ready')}</b>
          <p className="mb-3 mt-1 text-[12.5px] text-indigo-200">{t('academy.ready_v', { name: founderName })}</p>
          <button type="button" onClick={() => nowRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })} className="w-full rounded-2xl bg-white py-2.5 text-[15px] font-extrabold text-brand-900">
            ▶ {t('academy.ready_btn')}
          </button>
        </section>
      )}
    </div>
  );
}

function ClinicTab({ data, instructions }: { data: ExamWorld; instructions: string | null }) {
  const { t, i18n } = useTranslation();
  const isFr = i18n.language.startsWith('fr');
  const tr = (en: string, fr: string | null) => (isFr ? fr || en : en);
  const [clinicOpen, setClinicOpen] = useState(false);
  const current = data.devotionals[0];
  const exams = current?.exams ?? [];
  const done = exams.filter((e) => e.firstScore !== null);
  const avg = done.length ? Math.round(done.reduce((n, e) => n + (e.firstScore ?? 0), 0) / done.length) : null;
  return (
    <div className="space-y-4 pt-4">
      <section className="space-y-3 rounded-3xl border-2 border-gold-400/70 bg-amber-50/60 p-4" data-testid="learn-clinic">
        <h2 className="font-serif text-[21px] font-bold text-brand-900">📖 {t('learn.devotional_heading')}</h2>
        <p className="text-slate-700"><TokenText text={t('learn.clinic_intro')} /></p>
        {current && <p className="text-sm font-medium text-slate-600">{tr(current.titleEn, current.titleFr)}</p>}
        <div className="grid grid-cols-2 gap-2">
          <Link to="/member/daily" className="btn-primary px-3 py-2 text-center no-underline" data-testid="learn-clinic-today">{t('learn.clinic_today')}</Link>
          {current?.bookId && current.bookSent !== false ? (
            <Link to={`/member/read/${current.bookId}`} className="btn-secondary px-3 py-2 text-center no-underline">{t('learn.clinic_book')}</Link>
          ) : (
            <span className="rounded-lg bg-white/70 px-3 py-2 text-center text-xs text-slate-500">{current?.bookId ? t('clinic.not_sent_yet') : t('learn.no_devotional')}</span>
          )}
        </div>
      </section>

      {exams.length > 0 && (
        <section className="space-y-2" data-testid="clinic-month">
          <Heading>{t('academy.clinic_month')}</Heading>
          <p className="rounded-2xl border border-slate-200/80 bg-white p-3.5 text-[13.5px] font-semibold text-slate-700">
            ✅ {avg === null ? t('academy.clinic_month_none', { done: done.length, total: exams.length }) : t('academy.clinic_month_v', { done: done.length, total: exams.length, avg })}
          </p>
        </section>
      )}

      <section className="space-y-2">
        <Heading>{t('academy.clinic_how')}</Heading>
        <ol className="divide-y divide-slate-100 rounded-2xl border border-slate-200/80 bg-white px-3">
          {[1, 2, 3].map((i) => (
            <li key={i} className="flex items-center gap-3 py-2.5">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-900 text-[12px] font-black text-gold-400">{i}</span>
              <span>
                <b className="block text-[14px] text-brand-900">{t(`academy.c${i}`)}</b>
                <span className="text-[12.5px] text-slate-600">{t(`academy.c${i}_v`)}</span>
              </span>
            </li>
          ))}
        </ol>
      </section>

      {data.devotionals.length > 0 && (
        <button type="button" className="text-sm font-medium text-brand-700 underline" onClick={() => setClinicOpen((o) => !o)} aria-expanded={clinicOpen} data-testid="learn-clinic-toggle">
          {clinicOpen ? t('learn.clinic_less') : t('learn.clinic_more')}
        </button>
      )}
      {clinicOpen &&
        data.devotionals.map((d, index) => (
          <article key={d.id} className="card space-y-3" aria-label={tr(d.titleEn, d.titleFr)}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 className="font-semibold text-slate-800">{tr(d.titleEn, d.titleFr)}</h3>
                {(isFr ? d.descriptionFr || d.descriptionEn : d.descriptionEn) && <p className="text-sm text-slate-600">{tr(d.descriptionEn ?? '', d.descriptionFr)}</p>}
              </div>
              {d.bookId && d.bookSent !== false && (
                <Link to={`/member/read/${d.bookId}`} className="btn-primary px-3 py-1.5 text-sm">
                  {t('learn.read')}
                </Link>
              )}
              {d.bookId && d.bookSent === false && <p className="max-w-[16rem] text-sm text-amber-800">{t('clinic.not_sent_yet')}</p>}
            </div>
            {index === 0 && <OfferingBox instructions={instructions} />}
            <div>
              <h4 className="mb-2 text-sm font-semibold text-slate-700">{t('learn.weekly_exams')}</h4>
              {d.exams.length === 0 ? (
                <p className="text-sm text-slate-500">{t('learn.no_exams_yet')}</p>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {d.exams.map((e) => (
                    <li key={e.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                      <span>{t('learn.week', { number: e.weekNumber })}</span>
                      <span className="flex items-center gap-3">
                        {e.firstScore !== null ? (
                          <span className={e.firstPassed ? 'font-semibold text-green-700' : 'font-semibold text-red-700'}>{Math.round(e.firstScore)}%</span>
                        ) : !e.open ? (
                          <span className="text-slate-400">
                            {e.opensAt && new Date(e.opensAt).getTime() > Date.now()
                              ? t('learn.opens_on', { date: new Date(e.opensAt).toLocaleDateString(isFr ? 'fr-FR' : 'en-GB', { day: 'numeric', month: 'long' }) })
                              : t('learn.closed')}
                          </span>
                        ) : null}
                        <Link to={`/member/assessments/${e.id}`} className="text-brand-700 underline">
                          {e.firstScore !== null ? t('learn.see_results') : e.open ? t('learn.take_exam') : t('learn.view')}
                        </Link>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </article>
        ))}
    </div>
  );
}

export function MemberLearnPage() {
  const { t, i18n } = useTranslation();
  const isFr = i18n.language.startsWith('fr');
  const { member } = useMemberAuth();
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get('tab') === 'clinic' ? 'clinic' : 'academy';
  const [data, setData] = useState<ExamWorld | null>(null);
  const [error, setError] = useState<string | null>(null);
  // True when there is no internet and what is shown is the last copy kept on this phone.
  const [fromCache, setFromCache] = useState(false);
  // Someone who began and has not yet answered the conditions: the chat to go back to.
  const [waitingChat, setWaitingChat] = useState<string | null>(null);
  const [pendingAgreement, setPendingAgreement] = useState(false);

  function load(again = true) {
    // What the phone has shows at once; the note about a saved copy comes only when there really is no internet.
    cachedFirst<ExamWorld>(
      '/api/member/exam-world',
      `exam-world:${member?.personId ?? ''}`,
      (world, fresh) => {
        setData(world);
        setError(null);
        if (fresh && world.training?.enrollment === 'REQUESTED') {
          api
            .get<{ pending: boolean; conversationId: string | null }>('/api/member/training/agreement')
            .then((a) => {
              setWaitingChat(a.conversationId ?? null);
              setPendingAgreement(a.pending);
            })
            .catch(() => setWaitingChat(null));
        }
      },
      again,
    )
      .then((fresh) => setFromCache(!fresh))
      .catch(() => setError(t('learn.load_failed')));
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => load(false), []);

  const offering = data?.offering;
  const instructions = offering ? (isFr ? offering.instructionsFr || offering.instructionsEn : offering.instructionsEn) : null;
  const training = data?.training;
  const setTab = (next: Tab) => setParams(next === 'clinic' ? { tab: 'clinic' } : {}, { replace: true });

  return (
    <PageShell minimal>
      <section className="mx-auto max-w-2xl pb-8">
        <header className="relative overflow-hidden rounded-b-[28px] bg-[radial-gradient(120%_120%_at_100%_0%,#2f54d8_0%,#0f2260_55%,#0a1745_100%)] px-5 pb-4 pt-3 text-white" data-testid="learn-hero">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-black uppercase tracking-[0.18em] text-gold-400">The God Nation</span>
            <NotificationBell />
          </div>
          <h1 className="font-serif text-[25px] font-bold leading-tight">{tab === 'clinic' ? t('academy.tab_clinic') : t('academy.title')}</h1>
          <p className="mt-1 text-[13px] text-indigo-200">{tab === 'clinic' ? t('academy.clinic_sub') : t('academy.subtitle')}</p>
          <div className="mt-3 grid grid-cols-2 gap-1 rounded-2xl bg-white/15 p-1" role="tablist" data-testid="learn-tabs">
            {(['academy', 'clinic'] as const).map((k) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={tab === k}
                onClick={() => setTab(k)}
                className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-[13.5px] font-extrabold ${tab === k ? 'bg-white text-brand-900' : 'text-indigo-100'}`}
              >
                {k === 'academy' ? <ClayIcon name="learn" size={20} /> : <span aria-hidden="true">📖</span>}
                {t(k === 'academy' ? 'academy.tab_academy' : 'academy.tab_clinic')}
              </button>
            ))}
          </div>
        </header>

        <div className="px-4">
          {fromCache && <p className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">📶 {t('school.offline_saved')}</p>}
          {error && <p className="mt-4 text-sm text-red-700">{error}</p>}
          {!data && !error && <p className="mt-6 text-center text-slate-400">{t('learn.loading')}</p>}
          {data && training && tab === 'academy' && <AcademyTab training={training} pending={pendingAgreement} waitingChat={waitingChat} onChanged={load} />}
          {data && tab === 'clinic' && <ClinicTab data={data} instructions={instructions} />}
        </div>
        <MemberNav />
      </section>
    </PageShell>
  );
}
