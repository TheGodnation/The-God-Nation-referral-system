import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/AuthContext';
import { useMemberAuth } from '../../lib/MemberAuthContext';
import { useStoreApp } from '../../lib/storeApp';
import { useOpenLeadershipChat } from '../contact/ContactLeadership';
import { ContactPreferencesCard } from '../member/ContactPreferencesCard';

// The "Me" tab's own space: a few numbers, where to carry on studying, tiles for everything that is mine, the leaders' tools, and
// settings. Everything a member needs is one tap from here.

interface TrainingBook {
  id: string;
  trainingOrder: number;
  titleEn: string;
  titleFr: string | null;
  unlocked: boolean;
  canRead: boolean;
  pageCount?: number | null;
  lastPage?: number | null;
  credited?: boolean;
  exam: { passed: boolean } | null;
}
interface WorldSummary {
  training: { enrollment: 'NONE' | 'REQUESTED' | 'ACTIVE' | 'REVOKED'; books: TrainingBook[]; totalBooks?: number };
}

const nf = (n: number, lang: string) => n.toLocaleString(lang.startsWith('fr') ? 'fr-FR' : 'en-GB');

/** The three numbers: King's Tokens, books passed, people brought in. Each one opens its page. */
function Stats({ referredCount, world }: { referredCount: number | null; world: WorldSummary | null }) {
  const { t, i18n } = useTranslation();
  const store = useStoreApp();
  const [tokens, setTokens] = useState<number | null>(null);
  useEffect(() => {
    api
      .get<{ balance: { earned: number; total: number } }>('/api/member/tokens')
      .then((r) => setTokens(store ? r.balance.earned : r.balance.total))
      .catch(() => setTokens(null));
  }, [store]);
  const books = world?.training.books ?? [];
  const passed = books.filter((b) => b.exam?.passed || b.credited).length;
  const total = Math.max(books.length, world?.training.totalBooks ?? 0);
  const cell = 'flex-1 border-r border-slate-100 px-1 py-3 text-center last:border-r-0 no-underline';
  return (
    <div className="flex rounded-2xl bg-white shadow-[0_8px_22px_rgba(15,34,96,0.09)]" data-testid="me-stats">
      <Link to="/member/tokens" className={cell}>
        <b className="block font-serif text-xl text-brand-900">{tokens === null ? '—' : nf(tokens, i18n.language)}</b>
        <small className="text-[11.5px] font-semibold text-slate-500">{t(store ? 'storePoints.title' : 'meHome.stat_tokens')}</small>
      </Link>
      <Link to="/member/school" className={cell}>
        <b className="block font-serif text-xl text-brand-900">{total ? `${passed} / ${total}` : '—'}</b>
        <small className="text-[11.5px] font-semibold text-slate-500">{t('meHome.stat_books')}</small>
      </Link>
      <Link to="/member/referrals#people" className={cell}>
        <b className="block font-serif text-xl text-brand-900">{referredCount === null ? '—' : nf(referredCount, i18n.language)}</b>
        <small className="text-[11.5px] font-semibold text-slate-500">{t('meHome.stat_people')}</small>
      </Link>
    </div>
  );
}

/** Where to carry on studying: the current book and page, or the way into the Academy. */
function ContinueCard({ world }: { world: WorldSummary | null }) {
  const { t, i18n } = useTranslation();
  if (!world) return null;
  const isFr = i18n.language.startsWith('fr');
  const { enrollment, books } = world.training;
  const current = enrollment === 'ACTIVE' ? books.find((b) => b.unlocked && !(b.exam?.passed || b.credited)) : undefined;
  const box = 'flex items-center gap-3 rounded-[20px] bg-gradient-to-br from-brand-900 to-brand-600 p-4 text-white no-underline shadow-md';
  if (current) {
    const title = isFr ? current.titleFr || current.titleEn : current.titleEn;
    const page = current.lastPage ?? 0;
    const count = current.pageCount ?? 0;
    const pct = count > 0 ? Math.min(100, Math.round((page / count) * 100)) : 0;
    return (
      <Link to={current.canRead ? `/member/read/${current.id}` : `/member/school/${current.id}`} className={box} data-testid="me-continue">
        <span className="min-w-0 flex-1">
          <small className="block text-[11px] font-extrabold uppercase tracking-[0.1em] text-gold-400">{t('meHome.continue')}</small>
          <b className="mb-1.5 mt-0.5 block text-[15px]">
            {t('learn.book', { number: current.trainingOrder })} · {title}
          </b>
          <span className="block h-[7px] rounded-full bg-white/25">
            <i className="block h-[7px] rounded-full bg-gold-400" style={{ width: `${pct}%` }} />
          </span>
          <em className="mt-1 block text-xs not-italic text-brand-100">{count > 0 && page > 0 ? t('meHome.page_of', { page, total: count }) : t('meHome.not_started')} · {t('meHome.tap_continue')} ›</em>
        </span>
      </Link>
    );
  }
  return (
    <Link to="/member/learn" className={box} data-testid="me-continue">
      <span className="text-3xl" aria-hidden="true">🎓</span>
      <span className="min-w-0 flex-1">
        <small className="block text-[11px] font-extrabold uppercase tracking-[0.1em] text-gold-400">{t('school.title')}</small>
        <b className="block text-[15px]">{enrollment === 'REQUESTED' ? t('meHome.academy_waiting') : t('meHome.academy_begin')} ›</b>
      </span>
    </Link>
  );
}

function Tile({ to, icon, title, hint, badge, testId }: { to: string; icon: string; title: string; hint: string; badge?: number; testId?: string }) {
  return (
    <Link to={to} className="relative block rounded-[18px] border border-slate-200 bg-white p-3 no-underline shadow-[0_5px_14px_rgba(15,34,96,0.07)]" data-testid={testId}>
      <span className="block text-2xl" aria-hidden="true">{icon}</span>
      <b className="mt-1.5 block text-sm text-brand-900">{title}</b>
      <small className="block text-[11.5px] leading-snug text-slate-500">{hint}</small>
      {badge ? <span className="absolute right-2.5 top-2.5 rounded-full bg-red-600 px-2 py-0.5 text-[11px] font-extrabold text-white">{badge}</span> : null}
    </Link>
  );
}

/** Payment orders waiting, for payment representatives only (null for everyone else). */
function usePaymentDesk() {
  const [state, setState] = useState<{ isAgent: boolean; waiting: number } | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () =>
      api
        .get<{ isAgent: boolean; waiting: number }>('/api/member/pay/me')
        .then((r) => alive && setState(r))
        .catch(() => alive && setState(null));
    void load();
    // Staying online is part of the agent's job: this also tells people the agent is there.
    const timer = window.setInterval(() => document.visibilityState !== 'hidden' && void load(), 30000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);
  return state;
}

function Section({ title, sub, children }: { title: string; sub?: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="font-serif text-[21px] font-bold text-brand-900">{title}</h2>
      {sub && <p className="mb-2.5 text-[13px] text-slate-500">{sub}</p>}
      {children}
    </section>
  );
}

/** Settings: how we may reach me, help from the leadership team, about, terms, privacy, log out, delete. */
function SettingsList({ onLogout }: { onLogout: () => void }) {
  const { t } = useTranslation();
  const chat = useOpenLeadershipChat();
  const row = 'flex w-full items-center justify-between border-b border-slate-100 px-3.5 py-3 text-left text-[14.5px] font-semibold text-brand-900 no-underline last:border-b-0';
  return (
    <div className="overflow-hidden rounded-[18px] border border-slate-200 bg-white shadow-[0_5px_14px_rgba(15,34,96,0.07)]" data-testid="me-settings">
      <details className="border-b border-slate-100" data-testid="prefs-fold">
        <summary className={`${row} cursor-pointer list-none border-b-0`}>
          <span>💬 {t('contactPrefs.title')}</span>
          <span className="text-slate-400">›</span>
        </summary>
        <div className="px-3.5 pb-3">
          <ContactPreferencesCard embedded />
        </div>
      </details>
      <button type="button" className={row} onClick={() => void chat.open()} disabled={chat.busy} data-testid="contact-leaders">
        <span>🙋 {t('contactLeaders.title')}</span>
        <span className="text-slate-400">›</span>
      </button>
      {chat.error && <p role="alert" className="px-3.5 pb-2 text-sm text-red-700">{chat.error}</p>}
      <Link to="/member/about" className={row}>
        <span>ℹ️ {t('meHome.about')}</span>
        <span className="text-slate-400">›</span>
      </Link>
      <Link to="/terms" className={row}>
        <span>📄 {t('meHome.terms')}</span>
        <span className="text-slate-400">›</span>
      </Link>
      <Link to="/privacy" className={row}>
        <span>🔒 {t('meHome.privacy')}</span>
        <span className="text-slate-400">›</span>
      </Link>
      <button type="button" className={row} onClick={onLogout} data-testid="me-logout">
        <span>🚪 {t('memberDashboard.logout')}</span>
        <span className="text-slate-400">›</span>
      </button>
      <Link to="/member/delete-account" className={`${row} !text-[13px] !font-medium !text-red-700`}>
        <span>{t('meHome.delete_account')}</span>
        <span className="text-slate-400">›</span>
      </Link>
    </div>
  );
}

/**
 * The whole "My space" block under the profile's top. `extra` carries the small desks that only some people have (the gift desk, the
 * founder's visitor-message inbox), shown beside the leaders' tools.
 */
export function MeHome({ referredCount, onLogout, extra }: { referredCount: number | null; onLogout: () => void; extra?: ReactNode }) {
  const { t } = useTranslation();
  const store = useStoreApp();
  const { user } = useAuth();
  const { member } = useMemberAuth();
  const [world, setWorld] = useState<WorldSummary | null>(null);
  const desk = usePaymentDesk();
  useEffect(() => {
    api.get<WorldSummary>('/api/member/exam-world').then(setWorld).catch(() => setWorld(null));
  }, []);
  const isLeader = user?.role === 'LEADER';
  const isAdmin = Boolean(member?.isCentralAdmin);
  return (
    <div className="space-y-5 px-4 sm:px-0" data-testid="me-home">
      <Stats referredCount={referredCount} world={world} />
      <ContinueCard world={world} />

      <Section title={t('meHome.space_title')} sub={t('meHome.space_sub')}>
        <div className="grid grid-cols-2 gap-2.5">
          <Tile to="/member/school" icon="🎓" title={t('meHome.t_academy')} hint={t('meHome.t_academy_hint')} testId="tile-academy" />
          <Tile to="/member/tokens" icon={store ? '⭐' : '👑'} title={t(store ? 'storePoints.title' : 'tokens.title')} hint={t('meHome.t_tokens_hint')} testId="tile-tokens" />
          <Tile to="/member/referrals" icon="👥" title={t('meHome.t_people')} hint={t('meHome.t_people_hint')} testId="tile-people" />
          <Tile to="/member/clinic" icon="🩺" title={t('clinicPage.title')} hint={t('meHome.t_clinic_hint')} testId="tile-clinic" />
          {!store && <Tile to="/member/give" icon="🙏" title={t('meHome.t_giving')} hint={t('meHome.t_giving_hint')} testId="tile-giving" />}
          {!store && <Tile to="/member/earnings" icon="💰" title={t('meHome.t_earnings')} hint={t('meHome.t_earnings_hint')} testId="tile-earnings" />}
          <Tile to="/member/chats" icon="🏛️" title={t('meHome.t_groups')} hint={t('meHome.t_groups_hint')} testId="tile-groups" />
          <Tile to="/member/events" icon="📅" title={t('meHome.t_events')} hint={t('meHome.t_events_hint')} testId="tile-events" />
          <Tile to="/member/downloads" icon="📥" title={t('downloads.title')} hint={t('meHome.t_downloads_hint')} testId="tile-downloads" />
          <Tile to="/member/prayer" icon="🙏" title={t('prayerRequests.title')} hint={t('meHome.t_prayer_hint')} testId="tile-prayer" />
        </div>
      </Section>

      {(!isAdmin || desk?.isAgent) && (
        <section className="rounded-[20px] border-2 border-gold-400 bg-amber-50/50 p-3" data-testid="me-leaders">
          <p className="mb-2 text-[11px] font-extrabold tracking-[0.08em] text-amber-800">{t('meHome.leaders_tag')}</p>
          <div className="grid grid-cols-2 gap-2.5">
            {!isAdmin && (
              <Tile
                to="/member/leadership-dashboard"
                icon="🧭"
                title={t('leadershipCard.title')}
                hint={isLeader ? t('leadershipCard.sub_leader') : t('leadershipCard.sub_member')}
                testId="tile-leadership"
              />
            )}
            {desk?.isAgent && (
              <Tile to="/member/payment-desk" icon="💳" title={t('payAgents.desk_title')} hint={desk.waiting > 0 ? t('payAgents.desk_card_waiting', { count: desk.waiting }) : t('payAgents.desk_card_none')} badge={desk.waiting} testId="tile-payment-desk" />
            )}
          </div>
        </section>
      )}

      {extra}

      <Section title={t('meHome.settings_title')}>
        <SettingsList onLogout={onLogout} />
      </Section>
    </div>
  );
}
