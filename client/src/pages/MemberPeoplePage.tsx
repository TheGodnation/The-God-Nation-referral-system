import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { PageShell } from '../components/PageShell';
import { NotificationBell } from '../components/NotificationBell';
import { MemberNav } from '../components/member/MemberNav';
import { PersonCard, type PersonCardData } from '../components/people/PersonCard';
import { api, getSavedFirst } from '../lib/api';
import { OurLeadersCard } from '../components/member/OurLeadersCard';
import { FriendFace, PersonTile, RequestCard } from '../components/people/PeopleBits';

const hasItems = (l: PersonCardData[] | null) => Boolean(l && l.length > 0);

/** A white band with a bold title, an optional count and an optional "See all" on the right. */
function Band({ id, title, count, countTone = 'red', action, children }: { id: string; title: string; count?: number; countTone?: 'red' | 'grey'; action?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-3 bg-white py-3.5 sm:rounded-2xl" aria-labelledby={`${id}-title`}>
      <div className="flex items-baseline justify-between gap-2 px-4 pb-2.5">
        <span className="flex items-baseline gap-1.5">
          <h2 id={`${id}-title`} className="text-[18px] font-extrabold text-slate-900">
            {title}
          </h2>
          {count !== undefined && count > 0 && <span className={`text-[17px] font-extrabold ${countTone === 'red' ? 'text-red-600' : 'text-slate-500'}`}>· {count}</span>}
        </span>
        {action}
      </div>
      {children}
    </section>
  );
}

function SeeAll({ open, onToggle, label }: { open: boolean; onToggle: () => void; label: string }) {
  const { t } = useTranslation();
  return (
    <button type="button" onClick={onToggle} className="shrink-0 text-[14px] font-bold text-brand-700">
      {open ? t('people.see_less') : label}
    </button>
  );
}

// The member People page, in the manner of the best social apps (LinkedIn "My Network", Facebook "Friends"): a big search
// bar, quick buttons that jump to each part, friend requests as cards, the leaders in a dark blue card, people near you
// as photo cards to slide, people you may know two by two, friends as round faces, then prayer requests and the
// "who can send me friend requests" setting.
export function MemberPeoplePage() {
  const { t } = useTranslation();
  const [incoming, setIncoming] = useState<PersonCardData[] | null>(null);
  const [near, setNear] = useState<PersonCardData[] | null>(null);
  const [suggested, setSuggested] = useState<PersonCardData[] | null>(null);
  const [friends, setFriends] = useState<PersonCardData[] | null>(null);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PersonCardData[] | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [policy, setPolicy] = useState<'EVERYONE' | 'SAME_GROUP' | null>(null);
  const [allNear, setAllNear] = useState(false);
  const [allSuggested, setAllSuggested] = useState(false);
  const [allFriends, setAllFriends] = useState(false);
  const [policyOpen, setPolicyOpen] = useState(false);

  useEffect(() => {
    // What the phone has shows at once; the fresh answer takes its place when it comes.
    getSavedFirst<{ incoming: PersonCardData[] }>('/api/member/friends/requests', (r) => setIncoming(r.incoming)).catch(() => setIncoming([]));
    getSavedFirst<{ items: PersonCardData[] }>('/api/member/people/near', (r) => setNear(r.items)).catch(() => setNear([]));
    getSavedFirst<{ items: PersonCardData[] }>('/api/member/people/suggested', (r) => setSuggested(r.items)).catch(() => setSuggested([]));
    getSavedFirst<{ items: PersonCardData[] }>('/api/member/friends', (r) => setFriends(r.items)).catch(() => setFriends([]));
    api
      .get<{ friendRequestPolicy: 'EVERYONE' | 'SAME_GROUP' }>('/api/member/me/social-settings')
      .then((r) => setPolicy(r.friendRequestPolicy))
      .catch(() => {});
  }, []);

  async function search(e: React.FormEvent) {
    e.preventDefault();
    setSearchError(null);
    if (query.trim().length < 2) {
      setSearchError(t('people.search_too_short'));
      return;
    }
    try {
      const r = await api.get<{ items: PersonCardData[] }>(`/api/member/people?search=${encodeURIComponent(query.trim())}`);
      setResults(r.items);
    } catch {
      setSearchError(t('people.action_failed'));
    }
  }

  async function changePolicy(next: 'EVERYONE' | 'SAME_GROUP') {
    setPolicy(next);
    await api.patch('/api/member/me/social-settings', { friendRequestPolicy: next }).catch(() => {});
  }

  const jump = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const requestCount = incoming?.length ?? 0;
  const friendCount = friends?.length ?? 0;
  const chip = 'shrink-0 whitespace-nowrap rounded-full border px-3.5 py-1.5 text-[13.5px] font-bold';
  const chipOff = `${chip} border-slate-200 bg-white text-slate-800`;
  const shownSuggested = allSuggested ? suggested ?? [] : (suggested ?? []).slice(0, 4);

  return (
    <PageShell minimal>
      <div className="min-h-full bg-slate-100">
      <section className="mx-auto max-w-2xl pb-6 sm:px-4">
        <div className="bg-white px-4 pb-3 pt-3.5 sm:mt-4 sm:rounded-2xl">
          <div className="flex items-center gap-3">
            <h1 className="flex-1 font-display text-[28px] font-bold leading-none text-brand-900">{t('people.title')}</h1>
            <NotificationBell />
          </div>
          <form onSubmit={search} className="mt-3 flex items-center gap-2 rounded-full bg-slate-100 py-1 pl-4 pr-1 focus-within:ring-2 focus-within:ring-brand-300" role="search">
            <span aria-hidden="true" className="text-[15px]">
              🔍
            </span>
            <input
              className="min-w-0 flex-1 bg-transparent py-2 text-[15px] text-slate-900 outline-none placeholder:text-slate-500"
              aria-label={t('people.search_label') ?? ''}
              placeholder={t('people.search_placeholder') ?? ''}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <button type="submit" className="shrink-0 rounded-full bg-brand-700 px-4 py-2 text-[13.5px] font-bold text-white" aria-label={t('people.search') ?? ''}>
              {t('people.search')}
            </button>
          </form>
        </div>

        {/* Quick buttons: each jumps to its part of the page. */}
        <div className="flex gap-2 overflow-x-auto px-4 py-3 sm:px-0" style={{ scrollbarWidth: 'none' }} data-testid="people-chips">
          <button type="button" className={`${chip} border-brand-900 bg-brand-900 text-white`} onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}>
            {t('people.chip_for_you')}
          </button>
          {requestCount > 0 && (
            <button type="button" className={chipOff} onClick={() => jump('people-requests')}>
              {t('people.requests')} <span className="ml-1 rounded-full bg-red-600 px-1.5 text-[11.5px] text-white">{requestCount}</span>
            </button>
          )}
          <button type="button" className={chipOff} onClick={() => jump('people-near')}>
            {t('people.chip_near')}
          </button>
          <button type="button" className={chipOff} onClick={() => jump('people-friends')}>
            {t('people.my_friends')}
            {friendCount > 0 ? ` · ${friendCount}` : ''}
          </button>
        </div>

        <div className="space-y-3">
          {(searchError || results) && (
            <section className="bg-white py-2 sm:rounded-2xl" aria-label={t('people.search_results') ?? ''}>
              {searchError && <p className="px-4 py-2 text-sm text-red-700">{searchError}</p>}
              {results && (
                <ul className="divide-y divide-slate-100 px-4">
                  {results.length === 0 && <li className="py-2 text-sm text-slate-500">{t('people.no_results')}</li>}
                  {results.map((p) => (
                    <PersonCard key={p.personId} person={p} />
                  ))}
                </ul>
              )}
            </section>
          )}

          {hasItems(incoming) && (
            <Band id="people-requests" title={t('people.requests')} count={requestCount}>
              <ul className="space-y-1">
                {incoming!.map((p) => (
                  <RequestCard key={p.personId} person={p} />
                ))}
              </ul>
            </Band>
          )}

          <div className="px-4 sm:px-0">
            <OurLeadersCard />
          </div>

          <Band
            id="people-near"
            title={t('people.near_you')}
            action={near && near.length > 2 ? <SeeAll open={allNear} onToggle={() => setAllNear((v) => !v)} label={t('people.see_all')} /> : undefined}
          >
            {near === null ? (
              <p className="px-4 text-sm text-slate-400">{t('people.loading')}</p>
            ) : near.length === 0 ? (
              <p className="px-4 text-sm text-slate-500">{t('people.near_empty')}</p>
            ) : allNear ? (
              <ul className="grid grid-cols-2 gap-2.5 px-4">
                {near.map((p) => (
                  <PersonTile key={p.personId} person={p} />
                ))}
              </ul>
            ) : (
              <ul className="flex snap-x gap-2.5 overflow-x-auto px-4 pb-1" style={{ scrollbarWidth: 'none' }}>
                {near.map((p) => (
                  <PersonTile key={p.personId} person={p} className="w-[158px] shrink-0 snap-start" />
                ))}
              </ul>
            )}
          </Band>

          {hasItems(suggested) && (
            <Band
              id="people-suggested"
              title={t('people.may_know')}
              action={suggested!.length > 4 ? <SeeAll open={allSuggested} onToggle={() => setAllSuggested((v) => !v)} label={t('people.see_more')} /> : undefined}
            >
              <ul className="grid grid-cols-2 gap-2.5 px-4">
                {shownSuggested.map((p) => (
                  <PersonTile key={p.personId} person={p} />
                ))}
              </ul>
            </Band>
          )}

          <Band
            id="people-friends"
            title={t('people.my_friends')}
            count={friendCount}
            countTone="grey"
            action={friendCount > 0 ? <SeeAll open={allFriends} onToggle={() => setAllFriends((v) => !v)} label={t('people.see_all')} /> : undefined}
          >
            {friends === null ? (
              <p className="px-4 text-sm text-slate-400">{t('people.loading')}</p>
            ) : friends.length === 0 ? (
              <p className="px-4 text-sm text-slate-500">{t('people.no_friends')}</p>
            ) : allFriends ? (
              <ul className="divide-y divide-slate-100 px-4">
                {friends.map((p) => (
                  <PersonCard key={p.personId} person={p} />
                ))}
              </ul>
            ) : (
              <ul className="flex gap-3 overflow-x-auto px-4 pb-1" style={{ scrollbarWidth: 'none' }}>
                {friends.map((p) => (
                  <FriendFace key={p.personId} person={p} />
                ))}
              </ul>
            )}
          </Band>

          <div className="space-y-2.5 px-4 sm:px-0">
            <Link to="/member/prayer" className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white px-3.5 py-3 no-underline">
              <span aria-hidden className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-[19px]">
                🙏
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-bold text-slate-900">{t('prayerRequests.title')}</span>
                <span className="block truncate text-[12.5px] text-slate-500">{t('wall.prayer_link')}</span>
              </span>
              <span aria-hidden className="text-lg font-extrabold text-brand-700">
                ›
              </span>
            </Link>

            {policy && (
              <section className="rounded-2xl border border-slate-200 bg-white" aria-labelledby="people-policy-title">
                <button type="button" onClick={() => setPolicyOpen((v) => !v)} className="flex w-full items-center gap-3 px-3.5 py-3 text-left" aria-expanded={policyOpen}>
                  <span aria-hidden className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-[19px]">
                    🔒
                  </span>
                  <span className="min-w-0 flex-1">
                    <span id="people-policy-title" className="block text-[15px] font-bold text-slate-900">
                      {t('people.policy_label')}
                    </span>
                    <span className="block truncate text-[12.5px] text-slate-500">{policy === 'EVERYONE' ? t('people.policy_everyone') : t('people.policy_same_group')}</span>
                  </span>
                  <span aria-hidden className={`text-lg font-extrabold text-brand-700 transition-transform ${policyOpen ? 'rotate-90' : ''}`}>
                    ›
                  </span>
                </button>
                {policyOpen && (
                  <div className="space-y-2 border-t border-slate-100 px-4 py-3">
                    {(['EVERYONE', 'SAME_GROUP'] as const).map((p) => (
                      <label key={p} className="flex items-center gap-2 text-sm">
                        <input type="radio" name="friend-policy" checked={policy === p} onChange={() => changePolicy(p)} />
                        {p === 'EVERYONE' ? t('people.policy_everyone') : t('people.policy_same_group')}
                      </label>
                    ))}
                  </div>
                )}
              </section>
            )}
          </div>
        </div>
        <MemberNav />
      </section>
      </div>
    </PageShell>
  );
}
