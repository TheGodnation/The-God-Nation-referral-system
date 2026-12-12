import { CoordinatorBadge } from '../components/CoordinatorBadge';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { PersonFaithCard } from '../components/faith/PersonFaithCard';
import { PageShell } from '../components/PageShell';
import { MemberNav } from '../components/member/MemberNav';
import { WallHeader } from '../components/wall/WallHeader';
import { PhotoGrid, WallTabs } from '../components/wall/PhotoGrid';
import { FriendButton, FollowButton, PersonCard, type FriendStatus, type PersonCardData } from '../components/people/PersonCard';
import { UpdatesFeed } from '../components/updates/UpdatesFeed';
import { api, ApiError } from '../lib/api';
import { useMemberAuth } from '../lib/MemberAuthContext';
import { localPositionTitle } from '../lib/positionTitle';

interface Profile {
  personId: string;
  name: string;
  photoUrl: string | null;
  coverUrl?: string | null;
  bio?: string | null;
  area: string | null;
  badge?: string | null;
  isLeader: boolean;
  leaderOf: string[];
  memberOf: string[];
  areaLeaderOf: { title: string; path: string }[];
  sameGroup: boolean;
  friendStatus: FriendStatus;
  requestId: string | null;
  // Section 3/32: two community-visible buckets — everyone who joined
  // through this Person's own referral code (Leader attribution and Member
  // auto-friend combined), and everyone else (ordinary friend-request
  // friendships). friendCount is kept too, as their sum.
  referredCount: number;
  communityCount: number;
  friendCount: number;
  followerCount: number;
  followingCount: number;
  isFollowing: boolean;
  canMessage: boolean;
}

// Another member's profile: photo, name, area, friendship button,
// Message (when allowed), Block and Report, and their posts.
export function MemberPersonPage() {
  const { t, i18n } = useTranslation();
  const { personId = '' } = useParams();
  const { member } = useMemberAuth();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [blockError, setBlockError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [tab, setTab] = useState<'posts' | 'photos'>('posts');
  const [bucket, setBucket] = useState<'referred' | 'community' | null>(null);
  const [bucketItems, setBucketItems] = useState<PersonCardData[] | null>(null);

  const navigate = useNavigate();
  const [messageResult, setMessageResult] = useState<{ ok: boolean; text: string } | null>(null);

  const [reporting, setReporting] = useState(false);
  const [reason, setReason] = useState('');
  const [reportResult, setReportResult] = useState<{ ok: boolean; text: string } | null>(null);

  function load() {
    setNotFound(false);
    api
      .get<Profile>(`/api/member/people/${personId}`)
      .then(setProfile)
      .catch(() => setNotFound(true));
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(load, [personId]);

  // "Message" opens the WhatsApp-style private chat with this person.
  async function openChat() {
    setMessageResult(null);
    try {
      const res = await api.post<{ conversationId: string }>('/api/member/messages/open', { personId });
      navigate(`/member/chats/private/${res.conversationId}`);
    } catch (err) {
      setMessageResult({ ok: false, text: err instanceof ApiError && err.code === 'NOT_ALLOWED' ? t('people.message_not_allowed') : t('people.action_failed') });
    }
  }

  async function sendReport(e: React.FormEvent) {
    e.preventDefault();
    if (reason.trim().length < 3) {
      setReportResult({ ok: false, text: t('people.report_need_reason') });
      return;
    }
    try {
      await api.post('/api/member/reports', { personId, targetType: 'PERSON', reason: reason.trim() });
      setReason('');
      setReporting(false);
      setReportResult({ ok: true, text: t('people.report_sent') });
    } catch {
      setReportResult({ ok: false, text: t('people.action_failed') });
    }
  }

  async function toggleBlock() {
    if (!profile) return;
    if (profile.friendStatus === 'BLOCKED') {
      await api.delete(`/api/member/blocks/${personId}`).catch(() => {});
    } else {
      if (!window.confirm(t('people.confirm_block', { name: profile.name }) ?? '')) return;
      setBlockError(null);
      try {
        await api.post('/api/member/blocks', { personId });
      } catch (err) {
        // Leaders of your assembly or generation, your own leader and the central admin cannot be blocked.
        if (err instanceof ApiError && err.status === 403) setBlockError(err.message);
      }
    }
    load();
  }

  function toggleBucket(which: 'referred' | 'community') {
    if (bucket === which) {
      setBucket(null);
      setBucketItems(null);
      return;
    }
    setBucket(which);
    setBucketItems(null);
    api
      .get<{ items: PersonCardData[] }>(`/api/member/people/${personId}/${which}`)
      .then((res) => setBucketItems(res.items))
      .catch(() => setBucketItems([]));
  }

  // "N community" on someone's own profile opens this page with that list already showing (?show=community or ?show=referred).
  const [searchParams] = useSearchParams();
  const showWanted = searchParams.get('show');
  const [openedFromLink, setOpenedFromLink] = useState(false);
  useEffect(() => {
    if (openedFromLink || !profile) return;
    if (showWanted === 'community' || showWanted === 'referred') {
      setOpenedFromLink(true);
      toggleBucket(showWanted);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile, showWanted, openedFromLink]);

  const isMe = member?.personId === personId;

  return (
    <PageShell minimal>
      <section className="mx-auto max-w-2xl pb-6 sm:px-4 sm:pt-4">
        {notFound && (
          <div className="card mx-4 mt-6 space-y-2 sm:mx-0">
            <p className="text-slate-600">{t('people.not_found')}</p>
            <Link to="/member/people" className="text-brand-700 underline">
              {t('people.back')}
            </Link>
          </div>
        )}
        {!profile && !notFound && <p className="text-center text-slate-400">{t('people.loading')}</p>}
        {profile && (
          <div className="space-y-4">
            <WallHeader
              personId={personId}
              name={profile.name}
              photoUrl={profile.photoUrl}
              coverUrl={profile.coverUrl}
              bio={profile.bio}
              subtitle={[
                profile.isLeader ? t('people.leader_badge') : null,
                profile.area,
                t('people.follower_count', { count: profile.followerCount }),
                t('people.following_count', { count: profile.followingCount }),
              ]
                .filter(Boolean)
                .join(' · ')}
            >
            <div className="space-y-4">
              {profile.badge && (
                <p className="text-center">
                  <CoordinatorBadge badge={profile.badge} className="px-3 py-1 text-xs" />
                </p>
              )}
              {profile.leaderOf.length > 0 && (
                <p className="text-sm font-medium text-brand-700">{t('people.leader_of', { groups: profile.leaderOf.join(', ') })}</p>
              )}
              {profile.memberOf.length > 0 && (
                <p className="text-sm text-slate-500">{t('people.member_of', { groups: profile.memberOf.join(', ') })}</p>
              )}
              {(profile.areaLeaderOf ?? []).length > 0 && (
                <ul className="space-y-0.5">
                  {profile.areaLeaderOf.map((a, i) => (
                    <li key={i} className="text-sm font-medium text-brand-700">
                      {localPositionTitle(a.title, i18n.language)} — {a.path}
                    </li>
                  ))}
                </ul>
              )}

              {/* Section 3/32: visible to every member — "how they are
                  succeeding" in referring people, same framing for
                  everyone, not just this Person themselves. */}
              <div className="flex gap-4 text-sm">
                <button type="button" className="text-left" onClick={() => toggleBucket('referred')}>
                  <span className="block text-lg font-bold text-brand-900">{profile.referredCount}</span>
                  <span className={bucket === 'referred' ? 'font-medium text-brand-700 underline' : 'text-slate-500 underline'}>
                    {t('people.referred_count_label')}
                  </span>
                </button>
                <button type="button" className="text-left" onClick={() => toggleBucket('community')}>
                  <span className="block text-lg font-bold text-brand-900">{profile.communityCount}</span>
                  <span className={bucket === 'community' ? 'font-medium text-brand-700 underline' : 'text-slate-500 underline'}>
                    {t('people.community_count_label')}
                  </span>
                </button>
              </div>

              {bucket && (
                <div className="rounded-lg border border-slate-100 bg-slate-50 p-2">
                  {bucketItems === null ? (
                    <p className="p-2 text-sm text-slate-400">{t('people.loading')}</p>
                  ) : bucketItems.length === 0 ? (
                    <p className="p-2 text-sm text-slate-500">{t('people.no_results')}</p>
                  ) : (
                    <ul className="divide-y divide-slate-100">
                      {bucketItems.map((p) => (
                        <PersonCard key={p.personId} person={p} />
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {!isMe && <PersonFaithCard personId={profile.personId} />}

              {!isMe && (
                <div className="flex flex-wrap gap-2">
                  {profile.friendStatus !== 'BLOCKED' && (
                    <>
                      <FriendButton person={profile} onChange={() => load()} />
                      <FollowButton
                        personId={profile.personId}
                        isFollowing={profile.isFollowing}
                        onChange={(isFollowing) => setProfile((p) => (p ? { ...p, isFollowing } : p))}
                      />
                    </>
                  )}
                  {profile.canMessage && (
                    <button type="button" className="btn-secondary px-3 py-1.5 text-sm" onClick={() => void openChat()}>
                      💬 {t('people.message')}
                    </button>
                  )}
                </div>
              )}

              {!isMe && !profile.canMessage && profile.friendStatus !== 'BLOCKED' && (
                <p className="text-xs text-slate-500">{t('people.message_hint')}</p>
              )}

              {messageResult && (
                <p role="status" className={`text-sm ${messageResult.ok ? 'text-green-700' : 'text-red-700'}`}>
                  {messageResult.text}
                </p>
              )}

              {!isMe && (
                <div className="flex gap-4 border-t border-slate-100 pt-3 text-sm">
                  <button type="button" className="text-slate-600 underline" onClick={toggleBlock}>
                    {profile.friendStatus === 'BLOCKED' ? t('people.unblock') : t('people.block')}
                  </button>
                  <button type="button" className="text-red-700 underline" onClick={() => setReporting((v) => !v)}>
                    {t('people.report')}
                  </button>
                  {blockError && <span role="alert" className="text-red-700">{blockError}</span>}
                </div>
              )}

              {reporting && (
                <form onSubmit={sendReport} className="space-y-2 text-left">
                  <p className="text-sm text-slate-600">{t('people.report_help')}</p>
                  <textarea
                    className="input"
                    rows={3}
                    maxLength={1000}
                    aria-label={t('people.report_label') ?? ''}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                  <button type="submit" className="btn-primary">
                    {t('people.report_send')}
                  </button>
                </form>
              )}
              {reportResult && (
                <p role="status" className={`text-sm ${reportResult.ok ? 'text-green-700' : 'text-red-700'}`}>
                  {reportResult.text}
                </p>
              )}
            </div>
            </WallHeader>

            {profile.friendStatus !== 'BLOCKED' && (
              <div>
                <WallTabs<'posts' | 'photos'>
                  value={tab}
                  onChange={setTab}
                  tabs={[
                    { id: 'posts', label: t('wall.tab_posts') },
                    { id: 'photos', label: t('wall.tab_photos') },
                  ]}
                />
                <div className="mt-4 px-4 sm:px-0">
                  {tab === 'posts' ? (
                    <UpdatesFeed authorPersonId={profile.personId} showComposer={false} />
                  ) : (
                    <PhotoGrid personId={profile.personId} />
                  )}
                </div>
              </div>
            )}
          </div>
        )}
        <MemberNav />
      </section>
    </PageShell>
  );
}
