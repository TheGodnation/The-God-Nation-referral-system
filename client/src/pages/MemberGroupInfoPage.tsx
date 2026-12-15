import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api } from '../lib/api';
import { Avatar } from '../components/Avatar';
import { ManageAssembly } from '../components/assembly/ManageAssembly';
import { GroupNotifications } from '../components/assembly/GroupNotifications';
import { RichText } from '../lib/richText';
import { WritingPolicy } from '../components/assembly/WritingPolicy';
import { GoldRing, LeaderBadge, useGroupPeople, type GroupPerson } from '../components/assembly/GroupPeople';
import { ClayIcon } from '../components/avatar3d';
import { MyNotificationsBox } from '../components/assembly/MyNotificationsBox';
import { GroupPhotoChanger } from '../components/assembly/GroupPhotoChanger';
import { useMemberAuth } from '../lib/MemberAuthContext';

interface GroupMeta {
  name?: string | null;
  photoUrl?: string | null;
  aboutEn?: string | null;
  aboutFr?: string | null;
  /** The central admin's profile: can add people and make sub-assemblies here. */
  canManage?: boolean;
  /** Who can write in the group. */
  postingPolicy?: string;
}

const FIRST_SHOWN = 40;

/** Accent- and case-blind, so "eloise" finds "Éloïse". */
const fold = (v: string) => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** A leader as a card: the face in a gold ring, the name, "★ National Coordinator" / "★ Leader", and "● Online". */
function LeaderCard({ p }: { p: GroupPerson }) {
  const { t } = useTranslation();
  const inner = (
    <>
      <GoldRing className="!p-[3px]">
        <Avatar name={p.name} photoUrl={p.photoUrl} size={60} personId={p.personId} noLink />
      </GoldRing>
      <b className="mt-1.5 block text-[13px] leading-tight text-slate-900">{p.isYou ? t('groupChat.you') : p.name}</b>
      <LeaderBadge founder={p.isFounder} className="mt-1" />
      <span className={`mt-1 block text-[11px] font-bold ${p.online ? 'text-emerald-600' : 'invisible'}`}>● {t('groupInfo.online_now')}</span>
    </>
  );
  const cls = 'flex w-[106px] shrink-0 flex-col items-center rounded-3xl border-[1.5px] border-amber-200 bg-white px-2 pb-2.5 pt-3 text-center shadow-[0_6px_14px_rgba(146,64,14,0.08)]';
  return (
    <li data-testid="leader-card">
      {p.isYou ? <div className={cls}>{inner}</div> : <Link to={`/member/people/${p.personId}`} className={`${cls} hover:bg-amber-50/50`}>{inner}</Link>}
    </li>
  );
}

/** A member in the grid: the face (green dot when online) and the first name. */
function MemberFace({ p }: { p: GroupPerson }) {
  const { t } = useTranslation();
  const first = p.isYou ? t('groupChat.you') : p.name.split(' ')[0];
  const inner = (
    <>
      <span className="relative inline-block">
        <Avatar name={p.name} photoUrl={p.photoUrl} size={52} personId={p.personId} noLink />
        {p.online && <span className="absolute right-0.5 top-0.5 h-3 w-3 rounded-full border-2 border-white bg-emerald-500" role="img" aria-label={t('groupInfo.online') ?? ''} />}
      </span>
      <span className="mt-1 block w-full truncate text-[11.5px] font-bold text-slate-800">{first}</span>
    </>
  );
  return (
    <li className="min-w-0 text-center" data-testid="member-face">
      {p.isYou ? <div className="flex flex-col items-center">{inner}</div> : <Link to={`/member/people/${p.personId}`} aria-label={p.name} className="flex flex-col items-center rounded-2xl hover:bg-slate-50">{inner}</Link>}
    </li>
  );
}

// The group info page (tap the group name in the chat): the group's
// picture and name, its purpose / vision, its leaders, and everyone in it
// with a green dot for those online now.
export function MemberGroupInfoPage() {
  const { t, i18n } = useTranslation();
  const { communityId = '' } = useParams();
  const { member } = useMemberAuth();
  const [meta, setMeta] = useState<GroupMeta | null>(null);
  const { people: members, reload: loadMembers } = useGroupPeople(communityId);
  const [failed, setFailed] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [query, setQuery] = useState('');

  useEffect(() => {
    api
      .get<GroupMeta>(`/api/communities/${communityId}/conversation`)
      .then(setMeta)
      .catch(() => setFailed(true));
  }, [communityId]);

  const isFr = i18n.language.startsWith('fr');
  const about = ((isFr ? meta?.aboutFr || meta?.aboutEn : meta?.aboutEn || meta?.aboutFr) ?? '').trim();
  const leaders = (members ?? []).filter((m) => m.isLeader);
  const others = (members ?? []).filter((m) => !m.isLeader);
  const q = fold(query.trim());
  const matching = q ? others.filter((m) => fold(m.name).includes(q)) : others;
  const shown = showAll || q ? matching : matching.slice(0, FIRST_SHOWN);
  const online = (members ?? []).filter((m) => m.online).length;
  const name = meta?.name || t('groupChat.group');

  const chatLink = `/member/chats/group/${communityId}`;

  return (
    <div className="min-h-screen bg-slate-100 pb-10">
      {/* The assembly's cover: its picture, name, how many people, its purpose, and the way back to the chat. */}
      <header className="rounded-b-[28px] bg-[radial-gradient(120%_120%_at_100%_0%,#2f54d8_0%,#0f2260_60%)] px-4 pb-5 pt-[calc(env(safe-area-inset-top)+0.5rem)] text-center text-white shadow">
        <div className="flex items-center">
          <Link to={chatLink} aria-label={t('groupInfo.back') ?? ''} className="px-2 py-1 text-2xl leading-none">
            ←
          </Link>
        </div>
        {!failed && (
          <>
            <div className="flex justify-center">
              {meta?.canManage || member?.isCentralAdmin ? (
                // The National Coordinator taps the photo to change it.
                <GroupPhotoChanger communityId={communityId} name={name} photoUrl={meta?.photoUrl} onChanged={(url) => setMeta((m) => (m ? { ...m, photoUrl: url } : m))} />
              ) : (
                <span className="rounded-full bg-white/90 p-1 shadow-lg">
                  <Avatar name={name} photoUrl={meta?.photoUrl} size={92} />
                </span>
              )}
            </div>
            <h1 className="mt-2 font-serif text-[23px] font-bold leading-tight">{name}</h1>
            {members && (
              <p className="mt-0.5 text-[13px] text-indigo-200">
                {t('groupChat.members_online', { members: members.length, online })}
              </p>
            )}
            {about && (
              <div className="mx-auto mt-2 max-w-md">
                <RichText className={`whitespace-pre-wrap text-[13.5px] leading-relaxed text-indigo-50 ${about.length > 160 && !aboutOpen ? 'line-clamp-3' : ''}`} text={about} />
                {about.length > 160 && (
                  <button type="button" onClick={() => setAboutOpen((v) => !v)} className="mt-0.5 text-[13px] font-bold text-amber-300">
                    {aboutOpen ? t('updates.see_less') : t('updates.see_more')}
                  </button>
                )}
              </div>
            )}
            <Link to={chatLink} className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-white py-1 pl-1.5 pr-4 text-[14px] font-extrabold text-brand-700 shadow-md" data-testid="back-to-chat">
              <ClayIcon name="chats" size={26} />
              {t('groupInfo.back')}
            </Link>
          </>
        )}
      </header>

      {failed ? (
        <p className="mx-auto mt-10 max-w-xs rounded-lg bg-white p-4 text-center text-sm text-slate-600">{t('groupChat.not_allowed')}</p>
      ) : (
        <div className="mx-auto max-w-2xl space-y-3 pt-3 sm:px-4">
          {/* For every member: are notifications on on this phone, and how to turn them on. */}
          <MyNotificationsBox />

          {/* The central admin's switch: who can write in this group. */}
          {meta?.canManage && <WritingPolicy communityId={communityId} policy={meta.postingPolicy ?? 'EVERYONE'} onChanged={(p) => setMeta((m) => (m ? { ...m, postingPolicy: p } : m))} />}

          {meta?.canManage && <ManageAssembly key={communityId} communityId={communityId} communityName={name} onMembersChanged={loadMembers} />}

          {/* For the group's administrator only (it stays hidden for everyone else). */}
          <GroupNotifications communityId={communityId} />

          {members === null && <p className="py-6 text-center text-sm text-slate-400">{t('groupChat.loading')}</p>}

          {leaders.length > 0 && (
            <section data-testid="our-leaders">
              <h2 className="flex items-baseline gap-2 px-4 font-serif text-[18px] font-bold text-brand-900">
                ★ {t('groupInfo.our_leaders')} <span className="font-sans text-xs font-extrabold text-slate-500">{leaders.length}</span>
              </h2>
              <ul className="mt-2 flex gap-2 overflow-x-auto px-4 pb-2">
                {leaders.map((p) => (
                  <LeaderCard key={p.personId} p={p} />
                ))}
              </ul>
            </section>
          )}

          {others.length > 0 && (
            <section data-testid="members-section">
              <h2 className="flex items-baseline gap-2 px-4 font-serif text-[18px] font-bold text-brand-900">
                {t('groupInfo.members_title')} <span className="font-sans text-xs font-extrabold text-slate-500">{others.length}</span>
              </h2>
              {others.length > 8 && (
                <div className="mx-3 mt-2">
                  <input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={t('groupInfo.search') ?? ''}
                    aria-label={t('groupInfo.search') ?? ''}
                    className="w-full rounded-2xl border border-slate-200 bg-white px-4 py-2.5 text-[14.5px] outline-none focus:border-brand-400"
                    data-testid="members-search"
                  />
                </div>
              )}
              <div className="mx-3 mt-2 rounded-3xl border border-slate-200/70 bg-white px-2 py-3.5">
                {shown.length > 0 ? (
                  <ul className="grid grid-cols-4 gap-x-1.5 gap-y-3 min-[460px]:grid-cols-5">
                    {shown.map((p) => (
                      <MemberFace key={p.personId} p={p} />
                    ))}
                  </ul>
                ) : (
                  <p className="py-3 text-center text-sm text-slate-500">{t('groupInfo.no_match')}</p>
                )}
              </div>
              {!q && matching.length > shown.length && (
                <button type="button" onClick={() => setShowAll(true)} className="mx-3 mt-2 block w-[calc(100%-1.5rem)] rounded-2xl border border-brand-200 bg-white py-2.5 text-center text-[13.5px] font-extrabold text-brand-700">
                  {t('groupInfo.show_all', { count: others.length })} ›
                </button>
              )}
            </section>
          )}
        </div>
      )}
    </div>
  );
}
