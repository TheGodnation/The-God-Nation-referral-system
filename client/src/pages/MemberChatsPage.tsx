import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLivePoke } from '../lib/liveLine';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { NotificationBell } from '../components/NotificationBell';
import { hideNativeChats, isNativeShell, nativeChatListSupported, showNativeChats } from '../lib/nativeShell';
import { useMyLeader } from '../lib/useMyLeader';
import { usePublicSettings } from '../lib/usePublicSettings';
import { ClayIcon } from '../components/avatar3d';
import { useTranslation } from 'react-i18next';
import { PageShell } from '../components/PageShell';
import { MemberNav } from '../components/member/MemberNav';
import { AssistanceButton } from '../components/member/AssistanceButton';
import { InstallOrNotifyBar } from '../components/member/InstallOrNotifyBar';
import { MarkAllReadButton } from '../components/member/MarkAllReadButton';
import { Avatar } from '../components/Avatar';
import { ChatsHero } from '../components/chat/ChatsHero';
import { FacesRow, MessageLine, MessageRow, TagPill, UnreadPill, cardClass, type Face } from '../components/chat/ChatCards';
import { useOpenLeadershipChat } from '../components/contact/ContactLeadership';
import { GiftDeskCard } from './MemberGiftOrderPage';
import { TeachingStrip } from '../components/teaching/TeachingStrip';
import { useIsNewMember } from '../components/PageNote';
import { PrivateChatList, chatListTime, type ConversationRow } from '../components/chat/PrivateChatList';
import { pickFounderMessage } from '../lib/founderMessage';
import { mediaKind } from '../components/chat/types';
import { Announcements } from '../components/Announcements';
import { api } from '../lib/api';
import { cachedFirst } from '../lib/cachedGet';
import { groupMetaKey, membershipsKey } from '../lib/chatCache';
import { useMemberAuth } from '../lib/MemberAuthContext';
import { DraftPreview, useChatDraft } from '../components/chat/DraftTag';
import { plainPreview } from '../lib/richText';
import { takePostToReturnTo } from '../lib/sharedPreview';

interface MembershipRow {
  communityId: string;
  communityName: string;
  status: 'ACTIVE' | 'INACTIVE';
  /** 0 = Headquarters, 1 = directly under it, … (null = outside the tree). */
  generation?: number | null;
  /** The former Headquarters, kept right under the new one. */
  isLeadershipTeam?: boolean;
  /** Opened by the National Coordinator without being a member there. */
  asCoordinator?: boolean;
}

interface GroupMeta {
  unreadCount: number;
  /** People in the group (members and leaders, each once), and a few faces of people with a photo. */
  memberCount?: number;
  /** People seen in the last minute or so. */
  onlineCount?: number;
  faces?: Face[];
  /** A new member who is in the group but has not yet agreed to its rules. */
  agreementRequired?: boolean;
  name?: string | null;
  photoUrl?: string | null;
  lastMessage?: {
    senderName: string;
    isOwn: boolean;
    body: string | null;
    deleted: boolean;
    deletedBySender?: boolean;
    attachmentMimeType: string | null;
    createdAt: string;
  } | null;
}

// One group in the Chats list as a card: its picture and name, a tag saying it is a group, a few faces of people inside, the latest
// message as a speech bubble (who said it), the number of new messages in words, and an "Open chat" button.
function GroupRow({
  m,
  onUnread,
  onMeta,
  hidden,
}: {
  m: MembershipRow;
  hidden?: boolean;
  onUnread?: (communityId: string, count: number) => void;
  onMeta?: (m: MembershipRow, meta: GroupMeta) => void;
}) {
  const { t, i18n } = useTranslation();
  const { member } = useMemberAuth();
  const ownerId = member?.personId;
  const [meta, setMeta] = useState<GroupMeta | null>(null);
  const reloadRef = useRef<() => void>(() => {});
  // The live line: this row's preview and number change as soon as a message comes.
  useLivePoke((p) => {
    if (p.k === '*' || (p.k === 'g' && p.id === m.communityId)) reloadRef.current();
  });
  useEffect(() => {
    let alive = true;
    // The row is kept on the phone: it shows at once (also without internet), then the fresh one takes its place.
    const path = `/api/communities/${m.communityId}/conversation`;
    const show = (r: GroupMeta) => {
      if (alive) setMeta(r);
    };
    const load = (again = true) => void (ownerId ? cachedFirst<GroupMeta>(path, groupMetaKey(ownerId, m.communityId), show, again) : api.get<GroupMeta>(path).then(show)).catch(() => {});
    load(false);
    reloadRef.current = () => load();
    // New messages show up without reopening the page (rows never move; only the preview and number change).
    const timer = window.setInterval(() => document.visibilityState === 'visible' && load(), 60000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [m.communityId, ownerId]);
  const unread = meta?.unreadCount ?? 0;
  useEffect(() => {
    if (meta) onUnread?.(m.communityId, unread);
  }, [meta, unread, m.communityId, onUnread]);
  useEffect(() => {
    if (meta) onMeta?.(m, meta);
  }, [meta, m, onMeta]);
  const draft = useChatDraft(`group:${m.communityId}`);
  const last = meta?.lastMessage;
  const deletedText = last?.deletedBySender ? (last.isOwn ? t('chatActions.you_deleted') : t('chatActions.deleted')) : t('groupChat.removed');
  const kind = mediaKind(last?.attachmentMimeType);
  const media =
    kind === 'photo'
      ? `📷 ${t('groupChat.photo')}`
      : kind === 'video'
        ? `🎥 ${t('groupChat.video')}`
        : kind === 'voice'
          ? `🎤 ${t('groupChat.voice')}`
          : kind === 'document'
            ? `📄 ${t('groupChat.document_label')}`
            : '';
  const text = last ? (last.deleted ? `🚫 ${deletedText}` : plainPreview(last.body) || media) : '';
  const hq = m.generation === 0;
  // A new member is already in the group but has not agreed to its rules yet: say so, and invite them to say hi.
  const welcome = Boolean(meta?.agreementRequired);
  const name = meta?.name || m.communityName;
  return (
    <li className={hidden ? 'hidden' : undefined}>
      <Link to={`/member/chats/group/${m.communityId}`} className={cardClass(hq)} data-testid="group-card">
        <span className="flex items-center gap-3">
          <Avatar name={m.communityName} photoUrl={meta?.photoUrl} size={56} />
          <span className="min-w-0 flex-1">
            <span className="flex items-baseline justify-between gap-2">
              <span className="truncate font-serif text-lg font-bold text-slate-900">{name}</span>
              {last && (
                <span className={`shrink-0 text-xs ${unread > 0 ? 'font-bold text-emerald-600' : 'text-slate-400'}`}>
                  {chatListTime(last.createdAt, i18n.language)}
                </span>
              )}
            </span>
            <span className="flex items-center justify-between gap-2">
              <TagPill tone={welcome ? 'member' : 'group'}>{welcome ? t('chatsPage.tag_member') : (
                  <>
                    <span className="mr-0.5 inline-block align-[-4px]"><ClayIcon name="people" size={17} /></span>{t('chatsPage.tag_group')} · <span className="font-semibold tracking-normal">{t('chatsPage.tag_group_for')}</span>
                  </>
                )}
              </TagPill>
              {unread > 0 && <UnreadPill count={unread} />}
            </span>
          </span>
        </span>
        {welcome && <span className="mt-3 block text-[13.5px] leading-snug text-slate-700">{t('chatsPage.member_help')}</span>}
        <FacesRow faces={meta?.faces ?? []} count={meta?.memberCount} />
        {(() => {
          const line = draft ? (
            <div className="min-w-0 flex-1 truncate rounded-2xl bg-brand-50 px-3 py-2 text-sm" data-testid="chat-bubble">
              <DraftPreview draft={draft} />
            </div>
          ) : last ? (
            <MessageLine name={last.senderName.split(' ')[0]} own={last.isOwn}>
              {text}
            </MessageLine>
          ) : (
            <MessageLine name="" own={false} dashed>
              {t('chatsPage.no_messages_yet')}
            </MessageLine>
          );
          return welcome ? (
            <>
              <div className="mt-3 flex">{line}</div>
              <span className="mt-3 block rounded-2xl bg-gradient-to-b from-emerald-500 to-emerald-600 py-3 text-center text-base font-extrabold text-white shadow-md">
                {t('chatsPage.say_hi')}
              </span>
            </>
          ) : (
            <MessageRow line={line} label={t('chatsPage.open_chat')} />
          );
        })()}
      </Link>
    </li>
  );
}

// Someone who is not in any assembly yet (it can happen): a clear gold card that says what an assembly is and how to be placed.
function NotInAssemblyCard() {
  const { t } = useTranslation();
  const chat = useOpenLeadershipChat();
  return (
    <div className="rounded-3xl border-2 border-gold-400 bg-amber-50/60 p-4" data-testid="not-in-assembly">
      <TagPill tone="warn">{t('chatsPage.not_in_tag')}</TagPill>
      <p className="mt-2 text-[13.5px] leading-snug text-slate-700">{t('chatsPage.not_in_text')}</p>
      <button type="button" onClick={() => void chat.open()} disabled={chat.busy} className="mt-3 w-full rounded-2xl bg-gradient-to-b from-brand-500 to-brand-600 py-3 text-base font-extrabold text-white shadow-md disabled:opacity-60" data-testid="not-in-assembly-button">
        {t('chatsPage.not_in_button')}
      </button>
      {chat.error && <p role="alert" className="mt-1 text-sm text-red-700">{chat.error}</p>}
    </div>
  );
}

/**
 * Inside the phone app, the Chats page is the app's own (it opens at once, also without internet): this page then only says who is signed
 * in and keeps the bottom bar and the bell's number going behind it. Everywhere else, with the switch off on the server, or with "?web=1"
 * (the app's "Teachings and announcements" and its bell), the website's page below is used.
 */
export function MemberChatsPage() {
  const { search } = useLocation();
  const { loaded, nativeChatList } = usePublicSettings();
  const web = new URLSearchParams(search).get('web') === '1';
  const able = isNativeShell() && nativeChatListSupported();
  const off = able && loaded && nativeChatList === false;
  useEffect(() => {
    if (off) hideNativeChats(true);
  }, [off]);
  if (!able || web || off) return <MemberChatsPageWeb />;
  return loaded ? <ChatsInApp /> : <div className="min-h-screen bg-slate-50" data-testid="native-chats-waiting" />;
}

function ChatsInApp() {
  const { i18n } = useTranslation();
  const { member } = useMemberAuth();
  const isNew = useIsNewMember();
  const leaderId = useMyLeader()?.personId ?? null;
  const navigate = useNavigate();
  // Someone who joined from a shared post goes back to finish reading it, once (as on the website's page).
  useEffect(() => {
    const back = takePostToReturnTo();
    if (back) navigate(back, { replace: true });
  }, [navigate]);
  useEffect(() => {
    if (!member) return;
    showNativeChats(i18n.language, { firstName: (member.name ?? '').split(' ')[0] || '', photoUrl: member.photoUrl ?? null, sex: member.sex ?? null, isNew, leaderId });
  }, [member, isNew, leaderId, i18n.language]);
  useEffect(() => () => hideNativeChats(), []);
  return (
    <div className="min-h-screen bg-slate-50" data-testid="native-chats-handed">
      <div className="hidden"><NotificationBell /></div>
      <MemberNav />
    </div>
  );
}

// "Chats": one page, nothing hidden behind tabs. The member's assemblies come first (always in the same order), then the private
// messages (newest first), then the Events, Leadership and Teaching cards and the announcements.
function MemberChatsPageWeb() {
  const { t } = useTranslation();
  const { member } = useMemberAuth();
  const navigate = useNavigate();
  // Someone who joined (or signed in) from a shared post's "Join to continue" goes back to finish reading it, once.
  useEffect(() => {
    const back = takePostToReturnTo();
    if (back) navigate(back, { replace: true });
  }, [navigate]);
  const ownerId = member?.personId;
  const [memberships, setMemberships] = useState<MembershipRow[] | null>(null);

  // The list of assemblies is kept on the phone too, so this page opens without internet.
  useEffect(() => {
    let alive = true;
    const path = '/api/member/me/community-memberships';
    const show = (r: { items: MembershipRow[] }) => {
      if (alive) setMemberships(r.items);
    };
    (ownerId ? cachedFirst(path, membershipsKey(ownerId), show) : api.get<{ items: MembershipRow[] }>(path).then(show)).catch(() => alive && setMemberships((prev) => prev ?? []));
    return () => {
      alive = false;
    };
  }, [ownerId]);

  // Fixed order, so a row is always where you expect it: the Headquarters first,
  // then the Leadership Team, then each generation in turn (its name breaks ties). Messages never reorder this.
  const rank = (m: MembershipRow) => (m.generation === 0 ? 0 : m.isLeadershipTeam ? 1 : 2 + (m.generation ?? 999));
  const byPlace = (x: MembershipRow, y: MembershipRow) => rank(x) - rank(y) || x.communityName.localeCompare(y.communityName);
  // The three important groups are always first, in this order: the General Assembly (or the Headquarters), the Coordination team, the
  // Leadership development group. Every other group comes after them.
  const priorityOf = (m: MembershipRow) => {
    const n = m.communityName.toLowerCase();
    // The groups inside the Headquarters are generation 0 too, so the Coordination team and Leadership development are told apart by
    // name first; only then is a group the Headquarters / General Assembly itself.
    if (n.includes('coordination')) return 1;
    if (n.includes('leadership development')) return 2;
    // The founder's own group is named "|| HQ ASSEMBLY ||" in the app, so "HQ" counts as a word too.
    if (n.includes('headquarter') || n.includes('general assembly') || /\bhq\b/.test(n)) return 0;
    return 3;
  };
  const active = useMemo(() => (memberships?.filter((m) => m.status === 'ACTIVE' && !m.asCoordinator) ?? []).sort(byPlace), [memberships]);
  const coordinatorOnly = useMemo(() => (memberships?.filter((m) => m.asCoordinator) ?? []).sort(byPlace), [memberships]);

  const [groupUnread, setGroupUnread] = useState<Record<string, number>>({});
  const [privateUnread, setPrivateUnread] = useState<number | null>(null);
  const [privateChats, setPrivateChats] = useState<number | null>(null);
  const [privateRows, setPrivateRows] = useState<ConversationRow[]>([]);
  // The size of the family (Headquarters' member count) for the welcome line in the banner.
  const [familyCount, setFamilyCount] = useState<number | null>(null);
  const [family, setFamily] = useState<{ faces: Face[]; online: number | null }>({ faces: [], online: null });
  const [groupLastAt, setGroupLastAt] = useState<Record<string, string>>({});
  const onGroupUnread = useCallback((id: string, n: number) => setGroupUnread((prev) => (prev[id] === n ? prev : { ...prev, [id]: n })), []);
  const onGroupMeta = useCallback((m: MembershipRow, meta: GroupMeta) => {
    const at = meta.lastMessage?.createdAt;
    if (at) setGroupLastAt((prev) => (prev[m.communityId] === at ? prev : { ...prev, [m.communityId]: at }));
    if (m.generation === 0 && meta.memberCount) setFamilyCount(meta.memberCount);
    if (m.generation === 0) setFamily({ faces: meta.faces ?? [], online: meta.onlineCount ?? null });
  }, []);
  const onPrivateUnread = useCallback((n: number, chats: number) => {
    setPrivateUnread(n);
    setPrivateChats(chats);
  }, []);
  const onPrivateRows = useCallback((rows: ConversationRow[]) => setPrivateRows(rows), []);
  const assembliesUnread = Object.values(groupUnread).reduce((a, b) => a + b, 0);
  const isNewMember = useIsNewMember();
  // An unread private message from the National Coordinator (or Headquarters): a moving sign in the banner, until it is read.
  const founderMsg = useMemo(() => pickFounderMessage(privateRows), [privateRows]);
  const jump = (id: string) => {
    const el = document.getElementById(id);
    if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const noAssembly = memberships !== null && active.length === 0 && coordinatorOnly.length === 0;
  // Only the first two assemblies show at first, so the first private message is always in view right under them.
  const FIRST_ASSEMBLIES = 2;
  const [moreAssemblies, setMoreAssemblies] = useState(false);
  // Order: the three important groups first (fixed), then the others with the latest message first (before anything is known, their
  // fixed order). The others wait behind one button; the groups among them with new messages are named under it.
  const orderedActive = useMemo(() => {
    const at = (m: MembershipRow) => groupLastAt[m.communityId] ?? '';
    return [...active].sort((x, y) => priorityOf(x) - priorityOf(y) || (priorityOf(x) === 3 ? at(y).localeCompare(at(x)) : 0));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, groupLastAt]);
  const shownCount = Math.max(FIRST_ASSEMBLIES, active.filter((m) => priorityOf(m) < 3).length);
  const hiddenAssemblies = active.length > shownCount ? active.length - shownCount : 0;
  const hiddenCount = hiddenAssemblies + coordinatorOnly.length;
  const hiddenGroups = [...orderedActive.slice(shownCount), ...coordinatorOnly];
  const hiddenWithNew = hiddenGroups.filter((m) => (groupUnread[m.communityId] ?? 0) > 0);
  const hiddenUnread = hiddenWithNew.reduce((n, m) => n + (groupUnread[m.communityId] ?? 0), 0);

  // The teaching strip sits below the chats (slim, so it never pushes the chats down).
  const cards = (
    <div className="space-y-3">
      <TeachingStrip />
    </div>
  );

  // The two "jump" buttons (to the private messages / back to the assemblies): big enough to read, with a clear arrow.
  const jumpClass = 'inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border-2 border-brand-300 bg-brand-50 py-1 pl-2.5 pr-1 text-[12.5px] font-extrabold min-[400px]:text-[13px] text-brand-900 shadow-sm hover:bg-brand-100 active:bg-brand-100';
  const jumpArrow = 'flex h-5 w-5 items-center justify-center rounded-full bg-brand-700 text-[13px] font-black leading-none text-white';
  const heading = (title: string, hint: string | null, n: number, action?: ReactNode, icon?: ReactNode) => (
    <div className="mb-3 px-1">
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 whitespace-nowrap font-serif text-[18px] font-bold text-brand-900 min-[400px]:text-[20px]">
          {icon}
          {title}
          {n > 0 && (
            <span className="rounded-full bg-red-600 px-2 py-0.5 font-sans text-xs font-semibold text-white" aria-label={t('groupChat.unread', { count: n }) ?? ''}>
              {n}
            </span>
          )}
        </h2>
        {action}
      </div>
      {hint && <p className="text-[13.5px] leading-snug text-slate-600">{hint}</p>}
    </div>
  );

  return (
    <PageShell minimal>
      <section className="mx-auto max-w-2xl px-4 pb-16 pt-0">
        <ChatsHero firstName={(member?.name ?? '').split(' ')[0] || ''} familyCount={familyCount} isNew={isNewMember} faces={family.faces} onlineCount={family.online} message={founderMsg} />
        {/* Only the notifications bar is shown here. The steps (install, notifications, joining us elsewhere) open from the link
            in the founder's welcome message, so a new member's first screen is not crowded. */}
        <InstallOrNotifyBar compact className="mb-3" />
        <MarkAllReadButton />
        <GiftDeskCard />
        <div className="space-y-8">
          <section id="assemblies-section" className="scroll-mt-3" data-testid="assemblies-section">
            {heading(
              t('chatsPage.assemblies_title'),
              null,
              assembliesUnread,
              <button type="button" onClick={() => jump('private-section')} className={jumpClass} data-testid="jump-to-private">
                {t('chatsPage.jump_private')}
                <span aria-hidden="true" className={jumpArrow}>↓</span>
                {(privateUnread ?? 0) > 0 && <span className="rounded-full bg-red-600 px-1.5 text-[11px] font-semibold text-white">{privateUnread}</span>}
              </button>,
              <span className="-mr-1 shrink-0"><ClayIcon name="assembly" size={21} /></span>,
            )}
            {memberships === null && <p className="px-1 text-sm text-slate-400">{t('memberDashboard.loading')}</p>}
            {noAssembly && <NotInAssemblyCard />}
            {/* One list for all assemblies: the folded ones stay loaded (so their new messages still count) and just do not show. */}
            <ul className="space-y-3">
              {orderedActive.map((m, i) => (
                <GroupRow key={m.communityId} m={m} hidden={!moreAssemblies && i >= shownCount} onUnread={onGroupUnread} onMeta={onGroupMeta} />
              ))}
            </ul>
            {hiddenCount > 0 && !moreAssemblies && (
              <button
                type="button"
                onClick={() => setMoreAssemblies(true)}
                className="mt-3 flex w-full items-center justify-center gap-2 rounded-2xl border border-brand-200 bg-brand-50 px-4 py-3 text-center text-sm font-bold text-brand-900 hover:bg-brand-100"
                data-testid="show-more-assemblies"
              >
                {t('chatsPage.more_assemblies', { count: hiddenCount })}
                {hiddenUnread > 0 && (
                  <span className="rounded-full bg-red-600 px-2 py-0.5 text-xs font-semibold text-white" aria-label={t('groupChat.unread', { count: hiddenUnread }) ?? ''}>
                    {hiddenUnread}
                  </span>
                )}
              </button>
            )}
            {/* The folded groups that have something new are named here, one tap opens them, so nothing waits unseen. */}
            {hiddenWithNew.length > 0 && !moreAssemblies && (
              <div className="mt-2 rounded-2xl border border-red-200 bg-red-50 px-3 py-2.5" data-testid="hidden-new">
                <p className="mb-1.5 text-[12.5px] font-bold uppercase tracking-wide text-red-700">{t('chatsPage.hidden_new')}</p>
                <div className="flex flex-wrap gap-2">
                  {hiddenWithNew.map((m) => (
                    <Link
                      key={m.communityId}
                      to={`/member/chats/group/${m.communityId}`}
                      className="inline-flex items-center gap-1.5 rounded-full border border-red-200 bg-white px-3 py-1.5 text-sm font-semibold text-brand-900 shadow-sm hover:bg-red-50"
                      data-testid="hidden-new-link"
                    >
                      {m.communityName}
                      <span className="rounded-full bg-red-600 px-1.5 text-[11px] font-semibold text-white" aria-label={t('groupChat.unread', { count: groupUnread[m.communityId] }) ?? ''}>
                        {groupUnread[m.communityId]}
                      </span>
                    </Link>
                  ))}
                </div>
              </div>
            )}
            {/* The other assemblies stay loaded while folded, so their new messages still count in the red numbers. */}
            {hiddenCount > 0 && (
              <div className={moreAssemblies ? 'mt-3' : 'hidden'} data-testid="other-assemblies">
                {coordinatorOnly.length > 0 && (
                  <div className="mt-2">
                    <h3 className="mb-2 px-1 text-sm font-semibold uppercase tracking-wide text-amber-800">★ {t('groupChat.all_assemblies')}</h3>
                    <ul className="space-y-3">
                      {coordinatorOnly.map((m) => (
                        <GroupRow key={m.communityId} m={m} onUnread={onGroupUnread} />
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </section>
          <section id="private-section" className="scroll-mt-3" data-testid="private-section">
            {heading(
              t('chatsPage.private_title'),
              null,
              privateUnread ?? 0,
              <button type="button" onClick={() => jump('assemblies-section')} className={`${jumpClass} !pl-1 !pr-3`} data-testid="jump-to-assemblies">
                <span aria-hidden="true" className={jumpArrow}>↑</span>
                {t('chatsPage.jump_assemblies')}
              </button>,
              <span className="-mr-1 shrink-0"><ClayIcon name="private" size={21} /></span>,
            )}
            <PrivateChatList onUnread={onPrivateUnread} onRows={onPrivateRows} />
            {privateChats === 0 && (
              <div className="rounded-3xl border-2 border-dashed border-brand-200 bg-white p-4 text-center" data-testid="private-empty-hint">
                <b className="block text-[15.5px] text-brand-900">{t('chatsPage.find_empty_title')}</b>
                <p className="mt-1 text-[13.5px] leading-snug text-slate-600">{t('chatsPage.find_empty_text')}</p>
                <Link to="/member/people" className="mt-3 inline-block rounded-full bg-gradient-to-b from-brand-500 to-brand-600 px-5 py-2.5 text-sm font-extrabold text-white shadow-md" data-testid="find-people">
                  {t('chatsPage.find_button')}
                </Link>
              </div>
            )}
            {privateChats !== null && privateChats > 0 && (
              <Link to="/member/people" className="mt-3 block rounded-2xl border border-brand-200 bg-brand-50 px-4 py-3 text-center text-sm font-bold text-brand-900 hover:bg-brand-100" data-testid="find-people">
                {t('chatsPage.find_slim')}
              </Link>
            )}
          </section>
          {cards}
          <Announcements />
        </div>
        <MemberNav />
        <AssistanceButton />
      </section>
    </PageShell>
  );
}
