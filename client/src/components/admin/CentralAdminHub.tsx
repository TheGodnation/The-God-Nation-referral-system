import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api';
import { gatheringKicker } from '../../lib/gatheringName';
import { AdminHub, type HubDoor, type HubNeed, type HubTool } from './AdminHub';
import { GrowthPanel } from './GrowthPanel';
import { DailyRecordsPanel } from './DailyRecordsPanel';
import { KnowledgePanel } from './KnowledgePanel';
import { HeadquartersPostsTab } from './HeadquartersPostsTab';
import { CellsPanel } from './CellsPanel';
import { GivingPanel } from './GivingPanel';
import { GroupLeadersPanel } from './GroupLeadersPanel';
import { ManageCommunitiesPanel } from './ManageCommunitiesPanel';
import { FaithJourneysPanel } from '../faith/FaithJourneysPanel';
import { BroadcastLogPanel } from './BroadcastLogPanel';
import { LeadersReportPanel } from './LeadersReportPanel';
import { TeachingRotaPanel } from './TeachingRotaPanel';
import { ScheduledTeachingsPanel } from './ScheduledTeachingsPanel';
import { GroupTeachersPanel } from './GroupTeachersPanel';
import { CelebrationPanel } from './CelebrationPanel';
import { RepresentativesPanel } from './RepresentativesPanel';
import { SanctionsPanel } from './SanctionsPanel';
import { BulkMembersPanel } from './BulkMembersPanel';
import { InstructionsPanel } from './InstructionsPanel';
import { NeedsMePanel } from './NeedsMePanel';
import { LeaderRoomsPanel } from './LeaderRoomsPanel';
import { TeachingCompletionPanel } from './TeachingCompletionPanel';
import { LeaderReferralReportPanel } from './LeaderReferralReportPanel';
import { PeopleSexPanel } from './PeopleSexPanel';
import { JoinedTodayPanel } from './JoinedTodayPanel';
import { AlertsPanel } from './AlertsPanel';

// The central admin's tools in the app (his own profile, "Admin" side), behind six doors.

export interface CentralNeeds {
  needsMe: number;
  /** People who started joining and did not finish. */
  unfinished: number;
  lateReports: number;
  visitors: number | null;
  gifts: number | null;
}

/** What waits for the central admin: each count is asked on its own and simply left out when it cannot be read. */
export function useCentralNeeds(enabled: boolean): CentralNeeds | null {
  const [needs, setNeeds] = useState<CentralNeeds | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const quiet = <T,>(p: Promise<T>) => p.catch(() => null);
    void Promise.all([
      quiet(api.get<{ counts?: { today?: number; unfinished?: number } }>('/api/member/central-needs-me')),
      quiet(api.get<{ counts?: { RED?: number } }>('/api/member/central-weekly-reports/overview')),
      quiet(api.get<{ waiting?: unknown[] }>('/api/member/contact/messages')),
      quiet(api.get<{ isDesk?: boolean; open?: unknown[] }>('/api/member/gift-orders/desk')),
    ]).then(([desk, reports, contact, gifts]) => {
      if (!alive) return;
      setNeeds({
        needsMe: desk?.counts?.today ?? 0,
        unfinished: desk?.counts?.unfinished ?? 0,
        lateReports: reports?.counts?.RED ?? 0,
        visitors: contact?.waiting ? contact.waiting.length : null,
        gifts: gifts?.isDesk ? (gifts.open?.length ?? 0) : null,
      });
    });
    return () => {
      alive = false;
    };
  }, [enabled]);
  return needs;
}

export const needsTotal = (n: CentralNeeds | null) => (n ? n.needsMe + n.unfinished + n.lateReports + (n.visitors ?? 0) + (n.gifts ?? 0) : 0);

interface EventItem {
  id: string;
  communityName: string;
  title: string;
  startsAt: string;
  cancelled: boolean;
  gatheringKind?: 'MEDITATION' | 'PRAYER' | null;
  topicsOn?: boolean;
}

/** Today's next event (a gathering first), with a button to open it. */
function TodayCard() {
  const { t, i18n } = useTranslation();
  const [event, setEvent] = useState<EventItem | null>(null);
  useEffect(() => {
    let alive = true;
    api
      .get<{ upcoming: EventItem[] }>('/api/events')
      .then((r) => {
        if (!alive) return;
        const today = new Date().toDateString();
        const todays = r.upcoming.filter((e) => !e.cancelled && new Date(e.startsAt).toDateString() === today);
        setEvent(todays.find((e) => e.gatheringKind) ?? todays[0] ?? null);
      })
      .catch(() => alive && setEvent(null));
    return () => {
      alive = false;
    };
  }, []);
  if (!event) return null;
  const time = new Date(event.startsAt).toLocaleTimeString(i18n.language.startsWith('fr') ? 'fr-FR' : 'en-GB', { hour: '2-digit', minute: '2-digit' });
  return (
    <Link
      to={`/member/events/${event.id}`}
      className="flex items-center gap-3 rounded-[18px] bg-[radial-gradient(120%_140%_at_100%_0%,#2442a8_0%,#0f2260_60%,#0a1745_100%)] px-3.5 py-3 text-white no-underline"
      data-testid="hub-today"
    >
      <span className="min-w-0 flex-1">
        <small className="block text-[10.5px] font-extrabold uppercase tracking-[0.12em] text-gold-400">
          {time} · {event.communityName}
        </small>
        <b className="block text-[15px] leading-snug">{event.gatheringKind ? t(gatheringKicker(event.gatheringKind, event.topicsOn)) : event.title}</b>
        {event.gatheringKind && <span className="block truncate text-[12.5px] text-indigo-200">{event.title}</span>}
      </span>
      <span className="whitespace-nowrap rounded-full bg-gold-400 px-3 py-1.5 text-[13px] font-extrabold text-brand-900">{t('hub.open')} ›</span>
    </Link>
  );
}

export function CentralAdminHub({ name, needs, initialTool }: { name?: string | null; needs: CentralNeeds | null; initialTool?: string | null }) {
  const { t } = useTranslation();
  const doors: HubDoor[] = [
    { id: 'people', icon: '👥', label: t('hub.door_people') },
    { id: 'leaders', icon: '🧭', label: t('hub.door_leaders') },
    { id: 'teaching', icon: '📖', label: t('hub.door_teaching') },
    { id: 'messages', icon: '📣', label: t('hub.door_messages') },
    { id: 'assemblies', icon: '🏛️', label: t('hub.door_assemblies') },
    { id: 'giving', icon: '💰', label: t('hub.door_giving') },
  ];
  const tool = (id: string, door: string, icon: string, label: string, extra: Partial<HubTool> = {}): HubTool => ({ id, door, icon, label, hint: t(`hub.hint.${id}`), ...extra });
  const tools: HubTool[] = [
    tool('needsMe', 'people', '🙋', t('needsMe.tab'), { badge: needs?.needsMe || undefined }),
    tool('unfinished', 'people', '🚪', t('unfinishedJoins.tab'), { badge: needs?.unfinished || undefined }),
    tool('joinedToday', 'people', '🆕', t('joinedToday.tab')),
    tool('peopleSex', 'people', '🧑‍🤝‍🧑', t('peopleSex.title')),
    tool('bulk', 'people', '📋', t('bulkMembers.tab')),
    tool('sanctions', 'people', '⚖️', t('sanctions.tab')),
    tool('faith', 'people', '🕊️', t('faith.tab')),
    tool('myLeaders', 'leaders', '📝', t('myLeaders.tab'), { badge: needs?.lateReports || undefined }),
    tool('representatives', 'leaders', '🎖️', t('repAdmin.tab')),
    tool('instructions', 'leaders', '📌', t('instructions.tab')),
    tool('rooms', 'leaders', '🚪', t('leaderRooms.tab')),
    tool('refReport', 'leaders', '📈', t('refReport.tab')),
    tool('teachingRota', 'teaching', '🗓️', t('teachingRota.tab')),
    tool('scheduled', 'teaching', '⏰', t('scheduledTeachings.title')),
    tool('scriptureProgram', 'teaching', '📖', t('scriptureProgram.title'), { to: '/member/scripture-program' }),
    tool('groupTeachers', 'teaching', '🧑‍🏫', t('groupTeachers.title')),
    tool('teachingDone', 'teaching', '✅', t('teachingDone.tab')),
    tool('dailyRecords', 'teaching', '📅', t('dailyRecords.tab')),
    tool('knowledge', 'teaching', '💡', t('knowledgeAdmin.tab')),
    tool('hqPosts', 'messages', '📰', t('admin.headquartersPosts.title')),
    tool('alerts', 'messages', '🔔', t('alerts.title')),
    tool('broadcastLog', 'messages', '📣', t('broadcast.tab')),
    tool('celebration', 'messages', '🎉', t('celebration.tab')),
    ...(needs?.visitors !== null && needs?.visitors !== undefined
      ? [tool('visitors', 'messages', '📨', t('hub.tool_visitors'), { badge: needs.visitors || undefined, to: '/member/contact-messages' })]
      : []),
    tool('groups', 'assemblies', '👨‍👩‍👧', t('manageGroups.tab')),
    tool('cells', 'assemblies', '🏛️', t('cells.tab')),
    tool('giving', 'giving', '🙏', t('givingAdmin.tab')),
    tool('growth', 'giving', '📊', t('growth.tab')),
    ...(needs?.gifts !== null && needs?.gifts !== undefined ? [tool('giftDesk', 'giving', '🎁', t('hub.tool_giftDesk'), { badge: needs.gifts || undefined, to: '/member/gift-desk' })] : []),
  ];
  const hubNeeds: HubNeed[] = needs
    ? [
        { key: 'needsMe', tool: 'needsMe', count: needs.needsMe, label: t('hub.need_needsMe') },
        { key: 'unfinished', tool: 'unfinished', count: needs.unfinished, label: t('hub.need_unfinished') },
        { key: 'reports', tool: 'myLeaders', count: needs.lateReports, label: t('hub.need_reports') },
        { key: 'visitors', tool: 'visitors', count: needs.visitors ?? 0, label: t('hub.need_visitors') },
        { key: 'gifts', tool: 'giftDesk', count: needs.gifts ?? 0, label: t('hub.need_gifts') },
      ]
    : [];
  return (
    <AdminHub
      name={name}
      doors={doors}
      tools={tools}
      needs={hubNeeds}
      today={<TodayCard />}
      storageKey="app"
      initialTool={initialTool}
      renderTool={(id) => (
        <>
          {id === 'needsMe' && <NeedsMePanel base="/api/member/central-needs-me" />}
          {id === 'unfinished' && <NeedsMePanel base="/api/member/central-needs-me" focus="unfinished" />}
          {id === 'joinedToday' && <JoinedTodayPanel base="/api/member/central-joined-today" />}
          {id === 'peopleSex' && <PeopleSexPanel base="/api/member/central-people-sex" />}
          {id === 'instructions' && <InstructionsPanel base="/api/member/central-instructions" />}
          {id === 'bulk' && <BulkMembersPanel base="/api/member/central-bulk-members" />}
          {id === 'sanctions' && <SanctionsPanel base="/api/member/sanctions" />}
          {id === 'representatives' && <RepresentativesPanel base="/api/member/central-representatives" />}
          {id === 'myLeaders' && <LeadersReportPanel base="/api/member/central-weekly-reports" mode="admin" />}
          {id === 'scheduled' && <ScheduledTeachingsPanel />}
          {id === 'groupTeachers' && <GroupTeachersPanel />}
          {id === 'teachingRota' && <TeachingRotaPanel base="/api/member/central-teaching-rota" />}
          {id === 'celebration' && <CelebrationPanel base="/api/member/central-celebration" />}
          {id === 'broadcastLog' && <BroadcastLogPanel base="/api/member/central-broadcast-log" />}
          {id === 'groups' && (
            <div className="space-y-8">
              <GroupLeadersPanel base="/api/member/central-groups" />
              <ManageCommunitiesPanel base="/api/member/central-communities" />
            </div>
          )}
          {id === 'refReport' && <LeaderReferralReportPanel base="/api/member/central-leader-referral-report" />}
          {id === 'teachingDone' && <TeachingCompletionPanel base="/api/member/central-teaching-completion" />}
          {id === 'rooms' && <LeaderRoomsPanel base="/api/member/central-leader-rooms" />}
          {id === 'cells' && <CellsPanel base="/api/member/central-cells" />}
          {id === 'dailyRecords' && <DailyRecordsPanel base="/api/member/central-daily-records" />}
          {id === 'faith' && <FaithJourneysPanel base="/api/member/faith" />}
          {id === 'giving' && <GivingPanel base="/api/member/central-giving" />}
          {id === 'growth' && <GrowthPanel base="/api/member/central-growth" />}
          {id === 'knowledge' && <KnowledgePanel base="/api/member/central-knowledge" />}
          {id === 'alerts' && <AlertsPanel base="/api/member/central-alerts" />}
          {id === 'hqPosts' && <HeadquartersPostsTab base="/api/member/central-headquarters-posts" />}
        </>
      )}
    />
  );
}
