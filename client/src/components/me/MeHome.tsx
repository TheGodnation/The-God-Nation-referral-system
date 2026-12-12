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
          <em className="mt-0.5 block text-xs not-italic text-gold-400">{t('meHome.books_passed', { passed: books.filter((b) => b.exam?.passed || b.credited).length, total: Math.max(books.length, world.training.totalBooks ?? 0) })}</em>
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

/** One of the four big buttons at the top ("Most used"). */
function Quick({ to, icon, title, testId }: { to: string; icon: string; title: string; testId: string }) {
  return (
    <Link to={to} className="block rounded-2xl border border-slate-200 bg-white px-1 py-2.5 text-center no-underline shadow-[0_4px_12px_rgba(15,34,96,0.06)]" data-testid={testId}>
      <span className="block text-[24px]" aria-hidden="true">{icon}</span>
      <b className="mt-0.5 block text-[11.5px] leading-tight text-brand-900">{title}</b>
    </Link>
  );
}

/** A line of the "More of mine" list. */
function Row({ to, icon, title, hint, testId, onClick }: { to?: string; icon: string; title: string; hint?: string; testId?: string; onClick?: () => void }) {
  const inner = (
    <>
      <span className="flex h-10 w-10 flex-none items-center justify-center rounded-xl bg-brand-50 text-[19px]" aria-hidden="true">{icon}</span>
      <span className="min-w-0 flex-1">
        <b className="block text-[14.5px] text-brand-900">{title}</b>
        {hint && <small className="block text-[12px] text-slate-500">{hint}</small>}
      </span>
      <span className="text-lg text-slate-400" aria-hidden="true">›</span>
    </>
  );
  const cls = 'flex w-full items-center gap-3 border-b border-slate-100 px-3.5 py-3 text-left no-underline last:border-b-0';
  return to ? (
    <Link to={to} className={cls} data-testid={testId}>
      {inner}
    </Link>
  ) : (
    <button type="button" className={cls} onClick={onClick} data-testid={testId}>
      {inner}
    </button>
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
export function MeHome({ onLogout, extra }: { onLogout: () => void; extra?: ReactNode }) {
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
      <ContinueCard world={world} />

      <Section title={t('meHome.most_used')}>
        <div className="grid grid-cols-4 gap-2" data-testid="me-quick">
          <Quick to="/member/school" icon="🎓" title={t('meHome.t_academy')} testId="tile-academy" />
          <Quick to="/member/tokens" icon={store ? '⭐' : '👑'} title={t(store ? 'storePoints.title' : 'tokens.title')} testId="tile-tokens" />
          <Quick to="/member/referrals" icon="👥" title={t('meHome.t_people')} testId="tile-people" />
          <Quick to="/member/events" icon="📅" title={t('meHome.t_events')} testId="tile-events" />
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

      <Section title={t('meHome.more_mine')}>
        <div className="overflow-hidden rounded-[18px] border border-slate-200 bg-white shadow-[0_5px_14px_rgba(15,34,96,0.07)]" data-testid="me-more">
          <Row to="/member/chats" icon="🏛️" title={t('meHome.t_groups')} testId="tile-groups" />
          <Row to="/member/prayer" icon="🙏" title={t('prayerRequests.title')} testId="tile-prayer" />
          <Row to="/member/clinic" icon="🩺" title={t('clinicPage.title')} testId="tile-clinic" />
          <Row to="/member/downloads" icon="📥" title={t('downloads.title')} testId="tile-downloads" />
          {!store && <Row to="/member/give" icon="💝" title={t('meHome.t_giving')} testId="tile-giving" />}
          {!store && <Row to="/member/earnings" icon="💰" title={t('meHome.t_earnings')} testId="tile-earnings" />}
          <Row icon="📰" title={t('meHome.my_posts')} testId="tile-posts" onClick={() => document.getElementById('my-wall')?.scrollIntoView({ behavior: 'smooth' })} />
          <details className="group" data-testid="settings-fold">
            <summary className="flex cursor-pointer list-none items-center gap-3 px-3.5 py-3">
              <span className="flex h-10 w-10 flex-none items-center justify-center rounded-xl bg-brand-50 text-[19px]" aria-hidden="true">⚙️</span>
              <span className="min-w-0 flex-1">
                <b className="block text-[14.5px] text-brand-900">{t('meHome.settings_help')}</b>
                <small className="block text-[12px] text-slate-500">{t('meHome.settings_help_hint')}</small>
              </span>
              <span className="text-lg text-slate-400 transition-transform group-open:rotate-90" aria-hidden="true">›</span>
            </summary>
            <div className="px-2 pb-2">
              <SettingsList onLogout={onLogout} />
            </div>
          </details>
        </div>
      </Section>
    </div>
  );
}
