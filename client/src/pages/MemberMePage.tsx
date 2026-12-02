import { GiftDeskMeLink } from './MemberGiftOrderPage';
import { ContactMessagesMeLink } from './MemberContactMessagesPage';
import { ContactLeadershipLink } from '../components/contact/ContactLeadership';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { PageShell } from '../components/PageShell';
import { NotificationBell } from '../components/NotificationBell';
import { MemberNav } from '../components/member/MemberNav';
import { EnableNotificationsBanner } from '../components/member/EnableNotificationsBanner';
import { ContactPreferencesCard } from '../components/member/ContactPreferencesCard';
import { GrowthPanel } from '../components/admin/GrowthPanel';
import { DailyRecordsPanel } from '../components/admin/DailyRecordsPanel';
import { KnowledgePanel } from '../components/admin/KnowledgePanel';
import { HeadquartersPostsTab } from '../components/admin/HeadquartersPostsTab';
import { PageNote } from '../components/PageNote';
import { WallHeader } from '../components/wall/WallHeader';
import { PhotoGrid, WallTabs } from '../components/wall/PhotoGrid';
import { UpdatesFeed } from '../components/updates/UpdatesFeed';
import { MyResources } from '../components/MyResources';
import { api } from '../lib/api';
import { useMemberAuth } from '../lib/MemberAuthContext';
import { ProfileImageError, uploadProfileImage } from '../lib/profileImages';
import { ImageCropper } from '../components/ImageCropper';
import { CellsPanel } from '../components/admin/CellsPanel';
import { useStoreApp } from '../lib/storeApp';
import { GivingPanel } from '../components/admin/GivingPanel';
import { GroupLeadersPanel } from '../components/admin/GroupLeadersPanel';
import { ManageCommunitiesPanel } from '../components/admin/ManageCommunitiesPanel';
import { FaithJourneysPanel } from '../components/faith/FaithJourneysPanel';
import { BroadcastLogPanel } from '../components/admin/BroadcastLogPanel';
import { LeadersReportPanel } from '../components/admin/LeadersReportPanel';
import { TeachingRotaPanel } from '../components/admin/TeachingRotaPanel';
import { ScheduledTeachingsPanel } from '../components/admin/ScheduledTeachingsPanel';
import { GroupTeachersPanel } from '../components/admin/GroupTeachersPanel';
import { CelebrationPanel } from '../components/admin/CelebrationPanel';
import { RepresentativesPanel } from '../components/admin/RepresentativesPanel';
import { SanctionsPanel } from '../components/admin/SanctionsPanel';
import { BulkMembersPanel } from '../components/admin/BulkMembersPanel';
import { InstructionsPanel } from '../components/admin/InstructionsPanel';
import { NeedsMePanel } from '../components/admin/NeedsMePanel';
import { LeaderRoomsPanel } from '../components/admin/LeaderRoomsPanel';
import { TeachingCompletionPanel } from '../components/admin/TeachingCompletionPanel';
import { LeaderReferralReportPanel } from '../components/admin/LeaderReferralReportPanel';

interface ExamWorld {
  devotionals: {
    id: string;
    titleEn: string;
    titleFr: string | null;
    exams: { id: string; weekNumber: number; firstScore: number | null; firstPassed: boolean | null }[];
  }[];
  training: {
    enrollment: 'NONE' | 'REQUESTED' | 'ACTIVE' | 'REVOKED';
    books: { id: string; trainingOrder: number; titleEn: string; titleFr: string | null; exam: { passed: boolean; bestPercentage: number | null } | null; credited?: boolean }[];
  };
}

interface MembershipRow {
  communityId: string;
  communityName: string;
  status: 'ACTIVE' | 'INACTIVE';
}

type Tab = 'posts' | 'photos' | 'progress' | 'needsMe' | 'instructions' | 'bulk' | 'sanctions' | 'representatives' | 'myLeaders' | 'teachingRota' | 'celebration' | 'broadcastLog' | 'groups' | 'rooms' | 'teachingDone' | 'refReport' | 'cells' | 'faith' | 'giving' | 'growth' | 'dailyRecords' | 'knowledge' | 'hqPosts' | 'scheduled' | 'groupTeachers';
// Two layers: everyone has "My space"; the central admin also has "Admin tools" (each with its own tabs).
const ME_TABS: Tab[] = ['posts', 'photos', 'progress'];
const ADMIN_TABS: Tab[] = ['hqPosts', 'scheduled', 'groupTeachers', 'instructions', 'bulk', 'sanctions', 'representatives', 'myLeaders', 'teachingRota', 'celebration', 'broadcastLog', 'groups', 'rooms', 'teachingDone', 'refReport', 'cells', 'faith', 'giving', 'growth', 'dailyRecords', 'knowledge'];

// "My progress" tab: this month's devotional exam scores, leadership
// training books passed, and the member's group(s).
function Progress({ groups }: { groups: MembershipRow[] }) {
  const { t, i18n } = useTranslation();
  const store = useStoreApp();
  const isFr = i18n.language.startsWith('fr');
  const [data, setData] = useState<ExamWorld | null>(null);
  const [failed, setFailed] = useState(false);
  const [teachingQuizzes, setTeachingQuizzes] = useState<{ attemptId: string; title: string; percentage: number | null; passed: boolean | null; submittedAt: string | null }[]>([]);

  useEffect(() => {
    api
      .get<ExamWorld>('/api/member/exam-world')
      .then(setData)
      .catch(() => setFailed(true));
    api
      .get<{ items: typeof teachingQuizzes }>('/api/member/me/teaching-results')
      .then((r) => setTeachingQuizzes(r.items))
      .catch(() => {});
  }, []);

  const tr = (en: string, fr: string | null) => (isFr ? fr || en : en);
  const books = data?.training.books ?? [];
  const passed = books.filter((b) => b.exam?.passed || b.credited).length;

  return (
    <div className="space-y-4">
      {failed && <p className="card text-sm text-red-700">{t('wall.progress_failed')}</p>}
      {!data && !failed && <p className="py-6 text-center text-sm text-slate-400">{t('wall.loading')}</p>}

      {data && (
        <>
          <section className="card space-y-3">
            <h2 className="font-semibold text-brand-900">📖 {t('wall.devotional_scores')}</h2>
            {data.devotionals.length === 0 && <p className="text-sm text-slate-500">{t('wall.no_devotional')}</p>}
            {data.devotionals.map((d) => (
              <div key={d.id}>
                <p className="text-sm font-medium text-slate-800">{tr(d.titleEn, d.titleFr)}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {d.exams.length === 0 && <span className="text-sm text-slate-500">{t('wall.no_exams')}</span>}
                  {d.exams.map((e) => (
                    <span
                      key={e.id}
                      className={`rounded-full px-3 py-1 text-xs font-semibold ${
                        e.firstScore === null ? 'bg-slate-100 text-slate-500' : e.firstPassed ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-700'
                      }`}
                    >
                      {t('wall.week_score', { number: e.weekNumber, score: e.firstScore === null ? '—' : `${Math.round(e.firstScore)}%` })}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </section>

          <section className="card space-y-3" data-testid="my-teaching-quizzes">
            <h2 className="font-semibold text-brand-900">📖 {t('wall.teaching_quizzes')}</h2>
            {teachingQuizzes.length === 0 ? (
              <p className="text-sm text-slate-500">{t('wall.no_teaching_quizzes')}</p>
            ) : (
              <ul className="space-y-1.5 text-sm">
                {teachingQuizzes.map((q) => (
                  <li key={q.attemptId} className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0 break-words text-slate-800">{q.title}</span>
                    <span className={`shrink-0 font-semibold ${q.passed ? 'text-green-700' : 'text-red-700'}`}>{q.percentage === null ? '—' : `${Math.round(q.percentage)}%`}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="card space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold text-brand-900">🎓 {t('wall.training')}</h2>
              {books.length > 0 && <span className="text-sm font-medium text-brand-700">{t('wall.books_passed', { passed, total: books.length })}</span>}
            </div>
            {books.length > 0 ? (
              <>
                <div className="h-2 overflow-hidden rounded-full bg-slate-100">
                  <div className="h-full rounded-full bg-brand-600" style={{ width: `${Math.round((passed / books.length) * 100)}%` }} />
                </div>
                <ul className="space-y-1 text-sm">
                  {books
                    .filter((b) => b.exam?.passed || b.credited)
                    .map((b) => (
                      <li key={b.id} className="text-green-700">
                        ✓ {t('learn.book', { number: b.trainingOrder })}: {tr(b.titleEn, b.titleFr)}
                        {b.exam!.bestPercentage !== null ? ` (${Math.round(b.exam!.bestPercentage)}%)` : ''}
                      </li>
                    ))}
                </ul>
              </>
            ) : (
              <p className="text-sm text-slate-500">{data.training.enrollment === 'REQUESTED' ? t('learn.training_requested') : t('wall.training_not_started')}</p>
            )}
            <Link to="/member/learn" className="inline-block text-sm font-medium text-brand-700 underline">
              {t('wall.go_learn')}
            </Link>
          </section>
        </>
      )}

      <section className="card">
        <h2 className="mb-2 font-semibold text-brand-900">👥 {t('wall.my_groups')}</h2>
        {groups.length === 0 ? (
          <p className="text-sm text-slate-500">{t('memberDashboard.no_memberships')}</p>
        ) : (
          <ul className="space-y-1 text-sm text-slate-700">
            {groups.map((g) => (
              <li key={g.communityId}>
                {g.communityName}
                {g.status !== 'ACTIVE' && <span className="text-slate-400"> — {t('memberDashboard.inactive')}</span>}
              </li>
            ))}
          </ul>
        )}
      </section>

      <MyResources />

      <section className="card">
        <h2 className="mb-2 font-semibold text-brand-900">👥 {t('wall.my_referrals')}</h2>
        <Link to="/member/referrals" className="text-sm font-medium text-brand-700 underline">
          {t('wall.my_referrals_link')}
        </Link>
      </section>

      <section className="card">
        <h2 className="mb-2 font-semibold text-brand-900">🩺 {t('clinicPage.title')}</h2>
        <Link to="/member/clinic" className="text-sm font-medium text-brand-700 underline">
          {t('clinicPage.link_help')}
        </Link>
      </section>

      <section className="card">
        <h2 className="mb-2 font-semibold text-brand-900">{store ? '⭐' : '👑'} {t(store ? 'storePoints.title' : 'tokens.title')}</h2>
        <Link to="/member/tokens" className="text-sm font-medium text-brand-700 underline">
          {t(store ? 'storePoints.link_help' : 'tokens.link_help')}
        </Link>
      </section>

      {!store && (
        <>
          <GiftDeskMeLink />

          <section className="card">
            <h2 className="mb-2 font-semibold text-brand-900">🙏 {t('giving.link_title')}</h2>
            <Link to="/member/give" className="text-sm font-medium text-brand-700 underline">
              {t('giving.link_help')}
            </Link>
          </section>

          <section className="card">
            <h2 className="mb-2 font-semibold text-brand-900">💰 {t('earnings.link_title')}</h2>
            <Link to="/member/earnings" className="text-sm font-medium text-brand-700 underline">
              {t('earnings.link_help')}
            </Link>
          </section>
        </>
      )}

      <ContactMessagesMeLink />

      <ContactLeadershipLink card />

      <section className="card">
        <h2 className="mb-2 font-semibold text-brand-900">📥 {t('downloads.title')}</h2>
        <Link to="/member/downloads" className="text-sm font-medium text-brand-700 underline">
          {t('downloads.me_link')}
        </Link>
      </section>
    </div>
  );
}

// The member's own wall ("Me" tab): cover picture, round profile picture,
// name and a short line about them — then their posts, their photos and
// their progress. Personal details (phone, location…) are only shown on
// the Edit profile screen, never on the wall.
export function MemberMePage() {
  const { t } = useTranslation();
  const { member, refresh, logout } = useMemberAuth();
  // A link can open a tab straight away (?tab=scheduled).
  const [tab, setTab] = useState<Tab>(() => (new URLSearchParams(window.location.search).get('tab') === 'scheduled' ? 'scheduled' : 'posts'));
  // A teacher who is not the central admin keeps the scheduled teachings in their own space.
  const section: 'me' | 'admin' = ADMIN_TABS.includes(tab) && !(tab === 'scheduled' && !member?.isCentralAdmin) ? 'admin' : 'me';
  // Each layer remembers the tab you were on, so switching back lands where you left.
  const lastTab = useRef<{ me: Tab; admin: Tab }>({ me: 'posts', admin: 'cells' });
  useEffect(() => { lastTab.current[section] = tab; }, [tab, section]);
  const goSection = (to: 'me' | 'admin') => { if (to !== section) setTab(lastTab.current[to]); };
  const [groups, setGroups] = useState<MembershipRow[]>([]);
  const [referredCount, setReferredCount] = useState<number | null>(null);
  const [communityCount, setCommunityCount] = useState<number | null>(null);
  const [busy, setBusy] = useState<'cover' | 'photo' | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A picture just chosen, waiting for the member to frame it before it is uploaded.
  const [cropFor, setCropFor] = useState<{ kind: 'cover' | 'photo'; file: File } | null>(null);

  useEffect(() => {
    api
      .get<{ items: MembershipRow[] }>('/api/member/me/community-memberships')
      // Only the assemblies they belong to (not the ones the National Coordinator opens as such).
      .then((r) => setGroups(r.items.filter((g) => !(g as { asCoordinator?: boolean }).asCoordinator)))
      .catch(() => {});
    if (member?.personId) {
      api
        .get<{ referredCount: number; communityCount: number }>(`/api/member/people/${member.personId}`)
        .then((r) => {
          setReferredCount(r.referredCount);
          setCommunityCount(r.communityCount);
        })
        .catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [member?.personId]);

  async function pick(kind: 'cover' | 'photo', file: File) {
    setError(null);
    setBusy(kind);
    try {
      await uploadProfileImage(kind, file, { cropped: true });
      await refresh();
    } catch (err) {
      const reason = err instanceof ProfileImageError ? err.reason : 'failed';
      setError(
        reason === 'storage'
          ? t('wall.storage_off')
          : reason === 'size'
            ? t('wall.too_big')
            : reason === 'type'
              ? t('wall.wrong_type')
              : t('wall.upload_failed'),
      );
    } finally {
      setBusy(null);
    }
  }

  if (!member) return null;

  const activeGroup = groups.find((g) => g.status === 'ACTIVE');
  // "N referred" opens the list of those people, where they can be greeted and written to straight away.
  const subtitleParts = [
    activeGroup?.communityName ?? null,
    referredCount !== null ? (
      <Link key="referred" to="/member/referrals#people" className="font-medium text-brand-700 underline" data-testid="referred-link">
        {t('people.referred_count', { count: referredCount })}
      </Link>
    ) : null,
    communityCount !== null ? t('people.community_count', { count: communityCount }) : null,
  ].filter(Boolean);
  const subtitle = subtitleParts.length
    ? subtitleParts.map((part, i) => (
        <span key={i}>
          {i > 0 && ' · '}
          {part}
        </span>
      ))
    : null;

  return (
    <PageShell minimal>
      <section className="mx-auto max-w-2xl pb-6 sm:px-4 sm:pt-4">
        <div className="mb-2 mt-2 empty:hidden">
          <PageNote id="me" to="/member/me/edit" done={Boolean(member.photoUrl && member.coverUrl)}>
            {t('pageNotes.me')}
          </PageNote>
        </div>
        <WallHeader
          name={member.name}
          photoUrl={member.photoUrl}
          coverUrl={member.coverUrl}
          bio={member.bio}
          subtitle={subtitle}
          editable
          busy={busy}
          onPickCover={(f) => setCropFor({ kind: 'cover', file: f })}
          onPickPhoto={(f) => setCropFor({ kind: 'photo', file: f })}
        >
          {!member.bio && (
            <Link to="/member/me/edit" className="mb-2 block text-sm text-brand-700 underline">
              {t('wall.add_bio')}
            </Link>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Link to="/member/me/edit" className="btn-primary px-4 py-2 text-sm">
              ✏️ {t('wall.edit_profile')}
            </Link>
            <span className="ml-auto">
              <NotificationBell />
            </span>
            <button type="button" onClick={() => logout()} className="btn-secondary px-3 py-2 text-sm">
              {t('memberDashboard.logout')}
            </button>
          </div>
          {error && (
            <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </p>
          )}
        </WallHeader>

        {cropFor && (
          <ImageCropper
            file={cropFor.file}
            kind={cropFor.kind}
            onCancel={() => setCropFor(null)}
            onDone={(cropped) => {
              const { kind } = cropFor;
              setCropFor(null);
              void pick(kind, cropped);
            }}
          />
        )}

        <div className="mt-3 px-4 empty:hidden sm:px-0">
          <EnableNotificationsBanner className="" rule="always" />
        </div>

        <details className="mt-3 rounded-xl bg-white px-4 py-3 shadow-sm sm:mx-0" data-testid="prefs-fold">
          <summary className="cursor-pointer text-sm font-semibold text-brand-900">{t('contactPrefs.title')}</summary>
          <ContactPreferencesCard embedded />
        </details>

        {member.isCentralAdmin && (
          <div role="group" aria-label={t('wall.sections') ?? ''} className="mt-3 grid grid-cols-2 gap-2 px-4 sm:px-0" data-testid="profile-sections">
            {([['me', t('wall.section_me'), '🙋'], ['admin', t('wall.section_admin'), '🛠️']] as const).map(([id, label, icon]) => (
              <button key={id} type="button" aria-pressed={section === id} onClick={() => goSection(id)}
                className={`rounded-xl border px-3 py-2.5 text-sm font-semibold ${section === id ? 'border-brand-700 bg-brand-700 text-white' : 'border-slate-300 bg-white text-slate-700'}`}>
                {icon} {label}
              </button>
            ))}
          </div>
        )}

        <div className="mt-3">
          {section === 'me' ? (
            <WallTabs<Tab>
              value={tab}
              onChange={setTab}
              tabs={[
                { id: 'posts', label: t('wall.tab_posts') },
                { id: 'photos', label: t('wall.tab_photos') },
                { id: 'progress', label: t('wall.tab_progress') },
                ...(member.canTeach && !member.isCentralAdmin ? [{ id: 'scheduled' as Tab, label: t('scheduledTeachings.title') }] : []),
              ]}
            />
          ) : (
            // The administrator's tools: four pills in a tidy block (two by two on a phone), each name fully readable.
            <div role="tablist" aria-label={t('wall.section_admin') ?? ''} className="grid grid-cols-2 gap-2 border-b border-slate-200 bg-white px-4 pb-3 sm:grid-cols-4 sm:px-2" data-testid="admin-tabs">
              {([['needsMe', t('needsMe.tab')], ['hqPosts', t('admin.headquartersPosts.title')], ['scheduled', t('scheduledTeachings.title')], ['groupTeachers', t('groupTeachers.title')], ['instructions', t('instructions.tab')], ['bulk', t('bulkMembers.tab')], ['sanctions', t('sanctions.tab')], ['representatives', t('repAdmin.tab')], ['myLeaders', t('myLeaders.tab')], ['teachingRota', t('teachingRota.tab')], ['celebration', t('celebration.tab')], ['broadcastLog', t('broadcast.tab')], ['groups', t('manageGroups.tab')], ['rooms', t('leaderRooms.tab')], ['teachingDone', t('teachingDone.tab')], ['refReport', t('refReport.tab')], ['cells', t('cells.tab')], ['faith', t('faith.tab')], ['giving', t('givingAdmin.tab')], ['growth', t('growth.tab')], ['dailyRecords', t('dailyRecords.tab')], ['knowledge', t('knowledgeAdmin.tab')]] as [Tab, string][]).map(([id, label]) => (
                <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
                  className={`rounded-full border px-3 py-2.5 text-center text-sm font-semibold ${tab === id ? 'border-brand-700 bg-brand-700 text-white' : 'border-slate-300 bg-white text-slate-700'}`}>
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="mt-4 px-4 sm:px-0">
          {tab === 'posts' && member.personId && <UpdatesFeed authorPersonId={member.personId} linkAuthors />}
          {tab === 'photos' && member.personId && <PhotoGrid personId={member.personId} />}
          {tab === 'progress' && <Progress groups={groups} />}
          {tab === 'needsMe' && member.isCentralAdmin && <NeedsMePanel base="/api/member/central-needs-me" />}
          {tab === 'instructions' && member.isCentralAdmin && <InstructionsPanel base="/api/member/central-instructions" />}
          {tab === 'bulk' && member.isCentralAdmin && <BulkMembersPanel base="/api/member/central-bulk-members" />}
          {tab === 'sanctions' && member.isCentralAdmin && <SanctionsPanel base="/api/member/sanctions" />}
          {tab === 'representatives' && member.isCentralAdmin && <RepresentativesPanel base="/api/member/central-representatives" />}
          {tab === 'myLeaders' && member.isCentralAdmin && <LeadersReportPanel base="/api/member/central-weekly-reports" mode="admin" />}
          {tab === 'scheduled' && (member.isCentralAdmin || member.canTeach) && <ScheduledTeachingsPanel />}
          {tab === 'groupTeachers' && member.isCentralAdmin && <GroupTeachersPanel />}
          {tab === 'teachingRota' && member.isCentralAdmin && <TeachingRotaPanel base="/api/member/central-teaching-rota" />}
          {tab === 'celebration' && member.isCentralAdmin && <CelebrationPanel base="/api/member/central-celebration" />}
          {tab === 'broadcastLog' && member.isCentralAdmin && <BroadcastLogPanel base="/api/member/central-broadcast-log" />}
          {tab === 'groups' && member.isCentralAdmin && (
            <div className="space-y-8">
              <GroupLeadersPanel base="/api/member/central-groups" />
              <ManageCommunitiesPanel base="/api/member/central-communities" />
            </div>
          )}
          {tab === 'refReport' && member.isCentralAdmin && <LeaderReferralReportPanel base="/api/member/central-leader-referral-report" />}
          {tab === 'teachingDone' && member.isCentralAdmin && <TeachingCompletionPanel base="/api/member/central-teaching-completion" />}
          {tab === 'rooms' && member.isCentralAdmin && <LeaderRoomsPanel base="/api/member/central-leader-rooms" />}
          {tab === 'cells' && member.isCentralAdmin && <CellsPanel base="/api/member/central-cells" />}
          {tab === 'dailyRecords' && member.isCentralAdmin && <DailyRecordsPanel base="/api/member/central-daily-records" />}
          {tab === 'faith' && member.isCentralAdmin && <FaithJourneysPanel base="/api/member/faith" />}
          {tab === 'giving' && member.isCentralAdmin && <GivingPanel base="/api/member/central-giving" />}
          {tab === 'growth' && member.isCentralAdmin && <GrowthPanel base="/api/member/central-growth" />}
          {tab === 'knowledge' && member.isCentralAdmin && <KnowledgePanel base="/api/member/central-knowledge" />}
          {tab === 'hqPosts' && member.isCentralAdmin && <HeadquartersPostsTab base="/api/member/central-headquarters-posts" />}
        </div>
        <MemberNav />
      </section>
    </PageShell>
  );
}
