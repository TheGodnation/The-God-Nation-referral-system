import { normalizeWhatsappLink } from '../lib/whatsapp';
import { AccountDeletionsTab } from '../components/admin/AccountDeletionsTab';
import { SignInTroubleTab } from '../components/admin/SignInTroubleTab';
import { AdminOnlineNow } from '../components/admin/AdminOnlineNow';
import { GrowthPanel } from '../components/admin/GrowthPanel';
import { DailyRecordsPanel } from '../components/admin/DailyRecordsPanel';
import { KnowledgePanel } from '../components/admin/KnowledgePanel';
import { AdminWallpaperPicker } from '../components/admin/AdminWallpaperPicker';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PageShell } from '../components/PageShell';
import { NotificationBell } from '../components/NotificationBell';
import { PasswordInput } from '../components/PasswordInput';
import { PeopleTab } from '../components/admin/PeopleTab';
import { CommunitiesTab } from '../components/admin/CommunitiesTab';
import { DevotionalsTab } from '../components/admin/DevotionalsTab';
import { AssessmentsTab } from '../components/admin/AssessmentsTab';
import { ExamResults } from '../components/admin/ExamResults';
import { OpenMemberProfileButton } from '../components/OpenMemberProfileButton';
import { RoleAssignmentsTab } from '../components/admin/RoleAssignmentsTab';
import { GivingPanel } from '../components/admin/GivingPanel';
import { FaithJourneysPanel } from '../components/faith/FaithJourneysPanel';
import { BroadcastLogPanel } from '../components/admin/BroadcastLogPanel';
import { LeadersReportPanel } from '../components/admin/LeadersReportPanel';
import { TeachingRotaPanel } from '../components/admin/TeachingRotaPanel';
import { CelebrationPanel } from '../components/admin/CelebrationPanel';
import { RepresentativesPanel } from '../components/admin/RepresentativesPanel';
import { SanctionsPanel } from '../components/admin/SanctionsPanel';
import { BulkMembersPanel } from '../components/admin/BulkMembersPanel';
import { InstructionsPanel } from '../components/admin/InstructionsPanel';
import { NeedsMePanel } from '../components/admin/NeedsMePanel';
import { LeaderRoomsPanel } from '../components/admin/LeaderRoomsPanel';
import { TeachingCompletionPanel } from '../components/admin/TeachingCompletionPanel';
import { LeaderReferralReportPanel } from '../components/admin/LeaderReferralReportPanel';
import { GeographicAreasTab } from '../components/admin/GeographicAreasTab';
import { AreaRepresentationRequestsTab } from '../components/admin/AreaRepresentationRequestsTab';
import { FollowUpsTab } from '../components/admin/FollowUpsTab';
import { AnnouncementsTab } from '../components/admin/AnnouncementsTab';
import { LocationsTab } from '../components/admin/LocationsTab';
import { HeadquartersPostsTab } from '../components/admin/HeadquartersPostsTab';
import { PrayerRequests } from '../components/PrayerRequests';
import { ReportsList } from '../components/ReportsList';
import { LibraryTab } from '../components/admin/LibraryTab';
import { AlertsPanel } from '../components/admin/AlertsPanel';
import { MemberMapTab } from '../components/admin/MemberMapTab';
import { AdminLiveControl } from '../components/updates/AdminLiveControl';
import { UpdatesFeed } from '../components/updates/UpdatesFeed';
import { PrivateMessagesTab } from '../components/admin/PrivateMessagesTab';
import { ResourcesTab } from '../components/admin/ResourcesTab';
import { SearchPicker } from '../components/admin/SearchPicker';
import { SignInHelpPanel } from '../components/admin/SignInHelpCard';
import { suggestEmailFix } from '../lib/emailTypo';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/AuthContext';
import { AdminHub, type HubDoor, type HubTool } from '../components/admin/AdminHub';
import { JoinedTodayPanel } from '../components/admin/JoinedTodayPanel';
import { PeopleSexPanel } from '../components/admin/PeopleSexPanel';

interface Overview {
  totalVisits: number;
  uniqueVisitors: number;
  registrations: number;
  activeLeaders: number;
  conversionRate: number;
}

interface LeaderRow {
  id: string;
  name: string;
  email: string;
  active: boolean;
  isTestData: boolean;
  selfRegistered: boolean;
  referralCode: string | null;
  referredCount: number;
  createdAt: string;
  // Phase 3D: the Person this Leader's User account has been explicitly
  // linked to (via link-person below). null until an Admin links it.
  personId: string | null;
  personName: string | null;
  // A member who joined with this leader's email (a leader from the first system): one tap links them.
  suggestedPerson?: { id: string; name: string; whatsappNumber: string } | null;
}

interface RegistrationRow {
  id: string;
  name: string;
  whatsapp: string;
  language: string;
  leader: { id: string; name: string } | null;
  createdAt: string;
  isTestData: boolean;
}

function OverviewTab({ includeTestData }: { includeTestData: boolean }) {
  const { t } = useTranslation();
  const [data, setData] = useState<Overview | null>(null);

  useEffect(() => {
    api.get<Overview>(`/api/admin/dashboard?includeTestData=${includeTestData}`).then(setData);
  }, [includeTestData]);

  if (!data) return <p className="text-slate-400">{t('admin.loading')}</p>;

  return (
    <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-6">
      {[
        [t('admin.overview.total_visits'), data.totalVisits],
        [t('admin.overview.unique_visitors'), data.uniqueVisitors],
        [t('admin.overview.registrations'), data.registrations],
        [t('admin.overview.active_leaders'), data.activeLeaders],
        [t('admin.overview.conversion'), `${data.conversionRate}%`],
      ].map(([label, value]) => (
        <div key={label as string} className="card">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-400">{label}</p>
          <p className="mt-1 text-2xl font-bold text-brand-900">{value}</p>
        </div>
      ))}
    </div>
  );
}

export function LeadersTab({ includeTestData }: { includeTestData: boolean }) {
  const { t } = useTranslation();
  const [items, setItems] = useState<LeaderRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ name: string } | null>(null);
  const [resendStatus, setResendStatus] = useState<Record<string, string>>({});
  // "Help them sign in" — also for leaders not linked to anyone in People.
  const [helping, setHelping] = useState<LeaderRow | null>(null);

  // Section 7: "Create Leader from scratch" is retired — every Leader going
  // forward must already be an existing, active Member. assigningVisible
  // toggles the SearchPicker that replaces the old typed-in name/email/code
  // form (see POST /api/admin/leaders/assign).
  const [assigningVisible, setAssigningVisible] = useState(false);
  const [assignError, setAssignError] = useState<string | null>(null);

  // Editing an existing Leader's name/email/referral code (section: Admin
  // recovery when one of these was entered wrong at creation time — email
  // in particular could never be corrected before this).
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editCode, setEditCode] = useState('');
  const [editError, setEditError] = useState<string | null>(null);

  // Phase 3D: linking a Leader's User account to a Person — an explicit,
  // one-time Admin action (never inferred). linkingId tracks which row's
  // panel is open; linkError surfaces a 409 (already linked elsewhere) etc.
  const [linkingId, setLinkingId] = useState<string | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  // A Leader account with no person profile at all: the Admin creates the profile from a WhatsApp number.
  const [profileFor, setProfileFor] = useState<LeaderRow | null>(null);
  const [profileWhatsapp, setProfileWhatsapp] = useState('');
  const [profileError, setProfileError] = useState<string | null>(null);
  const [profileBusy, setProfileBusy] = useState(false);

  function load() {
    api
      .get<{ items: LeaderRow[] }>(`/api/admin/leaders?pageSize=100&includeTestData=${includeTestData}`)
      .then((res) => setItems(res.items));
  }

  useEffect(load, [includeTestData]);

  async function assignLeader(person: any) {
    setAssignError(null);
    try {
      await api.post<{ id: string; name: string; email: string; personId: string }>('/api/admin/leaders/assign', {
        personId: person.id,
      });
      setCreated({ name: person.name });
      setAssigningVisible(false);
      load();
    } catch (err) {
      setAssignError(err instanceof ApiError ? err.message : t('admin.leaders.assign_failed'));
    }
  }

  async function toggleActive(leader: LeaderRow) {
    // Turning a leader off stops them signing in — never on a stray tap.
    if (leader.active && !window.confirm(t('admin.leaders.deactivate_confirm', { name: leader.name }))) return;
    await api.patch(`/api/admin/leaders/${leader.id}`, { active: !leader.active });
    load();
  }

  function startEdit(leader: LeaderRow) {
    setAssigningVisible(false);
    setEditingId(leader.id);
    setEditName(leader.name);
    setEditEmail(leader.email);
    setEditCode(leader.referralCode ?? '');
    setEditError(null);
  }

  function cancelEdit() {
    setEditingId(null);
    setEditError(null);
  }

  async function saveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editingId) return;
    setEditError(null);
    try {
      await api.patch(`/api/admin/leaders/${editingId}`, {
        name: editName,
        email: editEmail,
        referralCode: editCode,
      });
      setEditingId(null);
      load();
    } catch (err) {
      setEditError(err instanceof ApiError ? err.message : t('admin.leaders.save_failed'));
    }
  }

  // Section 32: recovery when a Leader never received/lost/let expire
  // their invitation. Never sets or reveals a password directly.
  async function resendInvitation(leader: LeaderRow) {
    setResendStatus((s) => ({ ...s, [leader.id]: t('admin.leaders.resend_sending') }));
    try {
      const res = await api.post<{ invitationSent: boolean }>(`/api/admin/leaders/${leader.id}/resend-invitation`);
      setResendStatus((s) => ({
        ...s,
        [leader.id]: res.invitationSent ? t('admin.leaders.resend_sent') : t('admin.leaders.resend_failed'),
      }));
    } catch {
      setResendStatus((s) => ({ ...s, [leader.id]: t('admin.leaders.resend_failed') }));
    }
  }

  // For a duplicate self-signup or an unknown person who used a leaked
  // access phrase — permanently removes the account, unlike Deactivate
  // (which just pauses a real Leader). Confirms first since this is
  // permanent, and surfaces their referral count so an Admin isn't
  // surprised that any people they'd already referred lose that link.
  async function deleteLeader(leader: LeaderRow) {
    if (
      !window.confirm(
        t('admin.leaders.delete_confirm', { name: leader.name, count: leader.referredCount }),
      )
    ) {
      return;
    }
    setError(null);
    try {
      await api.delete(`/api/admin/leaders/${leader.id}`);
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('admin.leaders.delete_failed'));
    }
  }

  function startLinkPerson(leader: LeaderRow) {
    setAssigningVisible(false);
    setEditingId(null);
    setLinkError(null);
    setLinkingId(leader.id);
  }

  async function createProfile() {
    if (!profileFor || profileBusy) return;
    setProfileBusy(true);
    setProfileError(null);
    try {
      await api.post(`/api/admin/leaders/${profileFor.id}/create-profile`, { whatsapp: profileWhatsapp.trim() });
      setProfileFor(null);
      setProfileWhatsapp('');
      load();
    } catch (err) {
      setProfileError(err instanceof ApiError ? err.message : t('admin.leaders.create_profile_failed'));
    } finally {
      setProfileBusy(false);
    }
  }

  async function linkSuggested(leader: LeaderRow) {
    if (!leader.suggestedPerson) return;
    setLinkError(null);
    try {
      await api.patch(`/api/admin/leaders/${leader.id}/link-person`, { personId: leader.suggestedPerson.id });
      load();
    } catch (err) {
      setLinkError(err instanceof ApiError ? err.message : t('admin.leaders.link_person_failed'));
    }
  }

  async function linkPerson(person: any) {
    if (!linkingId) return;
    setLinkError(null);
    try {
      await api.patch(`/api/admin/leaders/${linkingId}/link-person`, { personId: person.id });
      setLinkingId(null);
      load();
    } catch (err) {
      setLinkError(err instanceof ApiError ? err.message : t('admin.leaders.link_person_failed'));
    }
  }

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <h2 className="font-semibold text-brand-900">{t('admin.leaders.title')}</h2>
        <button
          className="btn-primary px-4 py-2"
          onClick={() => {
            setEditingId(null);
            setLinkingId(null);
            setAssignError(null);
            setAssigningVisible((v) => !v);
          }}
        >
          {t('admin.leaders.assign_leader')}
        </button>
      </div>

      {created && (
        <div className="card mb-4 border-green-200 bg-green-50">
          <p className="text-sm text-green-800">{t('admin.leaders.assigned_success', { name: created.name })}</p>
        </div>
      )}

      {/* Always visible (not gated on assigningVisible) so a delete failure
          — which can happen while this panel is closed — is actually seen. */}
      {error && !assigningVisible && <p className="mb-4 text-sm text-red-700">{error}</p>}

      {assigningVisible && (
        <div className="card mb-4 space-y-3">
          <h3 className="font-semibold text-brand-900">{t('admin.leaders.assign_title')}</h3>
          <p className="text-sm text-slate-500">{t('admin.leaders.assign_help')}</p>
          <SearchPicker
            placeholder={t('admin.leaders.assign_search_placeholder') ?? ''}
            searchPath="/api/admin/people?search="
            renderLabel={(p) => `${p.name} (${p.whatsappNumber})`}
            actionLabel={t('admin.leaders.assign_action')}
            searchButtonLabel={t('admin.people.search_button')}
            onPick={assignLeader}
          />
          {assignError && <p className="text-sm text-red-700">{assignError}</p>}
        </div>
      )}

      {editingId && (
        <form onSubmit={saveEdit} className="card mb-4 space-y-3">
          <h3 className="font-semibold text-brand-900">{t('admin.leaders.edit_leader')}</h3>
          <input
            className="input"
            placeholder={t('admin.leaders.name_placeholder') ?? ''}
            value={editName}
            onChange={(e) => setEditName(e.target.value)}
            required
          />
          <input
            className="input"
            type="email"
            placeholder={t('admin.leaders.email_placeholder') ?? ''}
            value={editEmail}
            onChange={(e) => setEditEmail(e.target.value)}
            required
          />
          <input
            className="input"
            placeholder={t('admin.leaders.code_placeholder') ?? ''}
            value={editCode}
            onChange={(e) => setEditCode(e.target.value)}
            required
          />
          {editError && <p className="text-sm text-red-700">{editError}</p>}
          <div className="flex gap-3">
            <button className="btn-primary" type="submit">
              {t('admin.leaders.save_changes')}
            </button>
            <button type="button" className="text-sm text-slate-500 hover:underline" onClick={cancelEdit}>
              {t('admin.leaders.cancel')}
            </button>
          </div>
        </form>
      )}

      {helping && (
        // A window over the list (not a box added above it), so it is always
        // in view and the list never moves under the admin's finger.
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center">
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t('admin.leaders.help_title', { name: helping.name }) ?? ''}
            className="max-h-[90vh] w-full max-w-md space-y-3 overflow-y-auto rounded-t-2xl bg-white p-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] sm:rounded-2xl"
          >
            <h3 className="font-semibold text-brand-900">{t('admin.leaders.help_title', { name: helping.name })}</h3>
            <SignInHelpPanel key={helping.id} endpoint={`/api/admin/leaders/${helping.id}/sign-in-help`} />
            <button type="button" className="btn-secondary w-full" onClick={() => setHelping(null)}>
              {t('admin.leaders.close')}
            </button>
          </div>
        </div>
      )}

      {linkingId && (
        <div className="card mb-4 space-y-3">
          <h3 className="font-semibold text-brand-900">{t('admin.leaders.link_person_title')}</h3>
          <p className="text-sm text-slate-500">{t('admin.leaders.link_person_help')}</p>
          <SearchPicker
            placeholder={t('admin.leaders.link_person_search_placeholder') ?? ''}
            searchPath="/api/admin/people?search="
            renderLabel={(p) => `${p.name} (${p.whatsappNumber})`}
            actionLabel={t('admin.leaders.link_person_action')}
            searchButtonLabel={t('admin.people.search_button')}
            onPick={linkPerson}
          />
          {linkError && <p className="text-sm text-red-700">{linkError}</p>}
          <button type="button" className="text-sm text-slate-500 hover:underline" onClick={() => setLinkingId(null)}>
            {t('admin.leaders.cancel')}
          </button>
        </div>
      )}

      {profileFor && (
        <div className="card mb-4 space-y-3" data-testid="create-profile">
          <h3 className="font-semibold text-brand-900">{t('admin.leaders.create_profile_title', { name: profileFor.name })}</h3>
          <p className="text-sm text-slate-500">{t('admin.leaders.create_profile_help')}</p>
          <input
            className="input"
            inputMode="tel"
            aria-label={t('admin.leaders.create_profile_whatsapp') ?? ''}
            placeholder={t('admin.leaders.create_profile_whatsapp') ?? ''}
            value={profileWhatsapp}
            onChange={(e) => setProfileWhatsapp(e.target.value)}
          />
          {profileError && <p className="text-sm text-red-700">{profileError}</p>}
          <div className="flex gap-3">
            <button type="button" className="btn-primary px-4 py-2" disabled={profileBusy || profileWhatsapp.trim().length < 5} onClick={() => void createProfile()}>
              {t('admin.leaders.create_profile_submit')}
            </button>
            <button type="button" className="text-sm text-slate-500 hover:underline" onClick={() => setProfileFor(null)}>
              {t('admin.leaders.cancel')}
            </button>
          </div>
        </div>
      )}

      <div className="card overflow-x-auto">
        <table className="w-full min-w-[880px] text-left text-sm">
          <thead>
            <tr className="border-b border-slate-100 text-slate-400">
              {/* Sticky-LEFT and first in row order, not last/sticky-right:
                  a sticky column pinned to the trailing edge of a row wider
                  than the screen renders on top of whichever columns are
                  still naturally visible at scroll position 0, hiding them
                  completely (that's what happened here before). Pinning the
                  first column instead never overlaps anything — it already
                  sits exactly where it would without scrolling, and later
                  columns simply scroll underneath/past it as normal. */}
              <th className="sticky left-0 z-10 bg-white py-2 pr-4 shadow-[8px_0_8px_-8px_rgba(0,0,0,0.1)]">
                {t('admin.leaders.table_action')}
              </th>
              <th className="py-2 pr-4">{t('admin.leaders.table_name')}</th>
              <th className="py-2 pr-4">{t('admin.leaders.table_email')}</th>
              <th className="py-2 pr-4">{t('admin.leaders.table_code')}</th>
              <th className="py-2 pr-4">{t('admin.leaders.table_referred')}</th>
              <th className="py-2 pr-4">{t('admin.leaders.table_linked_person')}</th>
              <th className="py-2 pr-4">{t('admin.leaders.table_status')}</th>
              <th className="py-2 pr-4">{t('admin.leaders.table_source')}</th>
              <th className="py-2 pr-4">{t('admin.leaders.table_test')}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((l) => (
              <tr key={l.id} className="border-b border-slate-50">
                <td className="sticky left-0 z-10 flex flex-col items-start gap-1 bg-white py-2 pr-4 shadow-[8px_0_8px_-8px_rgba(0,0,0,0.1)]">
                  <button className="text-brand-700 hover:underline" onClick={() => startEdit(l)}>
                    {t('admin.leaders.edit')}
                  </button>
                  <button className="text-brand-700 hover:underline" onClick={() => toggleActive(l)}>
                    {l.active ? t('admin.leaders.deactivate') : t('admin.leaders.activate')}
                  </button>
                  <button className="text-brand-700 hover:underline" onClick={() => resendInvitation(l)}>
                    {resendStatus[l.id] ?? t('admin.leaders.resend_invitation')}
                  </button>
                  {/* Every leader has this action. A leader who is turned off cannot get a link until they are
                      activated, and the row says so instead of hiding the button. */}
                  {l.active ? (
                    <button className="text-brand-700 hover:underline" onClick={() => setHelping(l)}>
                      {t('admin.leaders.help_sign_in')}
                    </button>
                  ) : (
                    <span className="text-left text-slate-400" data-testid={`help-off-${l.id}`}>
                      {t('admin.leaders.help_sign_in')}
                      <span className="block text-xs">{t('admin.leaders.help_off')}</span>
                    </span>
                  )}
                  <button className="text-red-700 hover:underline" onClick={() => deleteLeader(l)}>
                    {t('admin.leaders.delete')}
                  </button>
                  {l.personId && (
                    <span className="text-left text-xs font-medium text-green-700" data-testid={`profile-ok-${l.id}`}>
                      ✓ {t('admin.leaders.profile_linked')}
                    </span>
                  )}
                  {!l.personId && (
                    <button className="text-brand-700 hover:underline" onClick={() => startLinkPerson(l)}>
                      {t('admin.leaders.link_person_action')}
                    </button>
                  )}
                  {!l.personId && (
                    <button
                      className="text-brand-700 hover:underline"
                      onClick={() => {
                        setLinkingId(null);
                        setProfileError(null);
                        setProfileFor(l);
                      }}
                    >
                      {t('admin.leaders.create_profile_action')}
                    </button>
                  )}
                </td>
                <td className="py-2 pr-4">{l.name}</td>
                <td className="py-2 pr-4">
                  {l.email}
                  {suggestEmailFix(l.email) && (
                    <span className="block text-xs text-amber-700">
                      {t('admin.leaders.email_typo', { fix: suggestEmailFix(l.email) })}
                    </span>
                  )}
                </td>
                <td className="py-2 pr-4">{l.referralCode ?? '—'}</td>
                <td className="py-2 pr-4 font-medium text-brand-900">{l.referredCount}</td>
                <td className="py-2 pr-4">
                  {l.personName ?? <span className="text-slate-400">{t('admin.leaders.not_linked')}</span>}
                  {!l.personId && l.suggestedPerson && (
                    <span className="mt-1 block rounded-lg bg-amber-50 p-2 text-xs text-amber-900" data-testid={`suggested-${l.id}`}>
                      {t('admin.leaders.suggested_member', { name: l.suggestedPerson.name, phone: l.suggestedPerson.whatsappNumber })}{' '}
                      <button type="button" className="font-semibold underline" onClick={() => void linkSuggested(l)}>
                        {t('admin.leaders.suggested_link')}
                      </button>
                    </span>
                  )}
                </td>
                <td className="py-2 pr-4">
                  {l.active ? t('admin.leaders.status_active') : t('admin.leaders.status_inactive')}
                </td>
                <td className="py-2 pr-4">
                  {l.selfRegistered ? (
                    <span className="rounded-full bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-700">
                      {t('admin.leaders.source_self')}
                    </span>
                  ) : (
                    <span className="text-slate-400">{t('admin.leaders.source_admin')}</span>
                  )}
                </td>
                <td className="py-2 pr-4">{l.isTestData ? t('admin.leaders.yes') : t('admin.leaders.no')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function RegistrationsTab({ includeTestData }: { includeTestData: boolean }) {
  const { t } = useTranslation();
  const [items, setItems] = useState<RegistrationRow[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [error, setError] = useState<string | null>(null);

  function load() {
    api
      .get<{ items: RegistrationRow[]; pagination: { totalPages: number } }>(
        `/api/admin/registrations?page=${page}&pageSize=20&includeTestData=${includeTestData}`,
      )
      .then((res) => {
        setItems(res.items);
        setTotalPages(res.pagination.totalPages);
      });
  }

  useEffect(load, [page, includeTestData]);

  // Freeing a WhatsApp number for re-registration requires actually
  // deleting the row (normalizedWhatsApp is a hard unique constraint) —
  // confirm first since this is permanent and cannot be undone.
  async function deleteRegistration(r: RegistrationRow) {
    if (!window.confirm(t('admin.registrations.delete_confirm', { name: r.name, whatsapp: r.whatsapp }))) {
      return;
    }
    setError(null);
    try {
      await api.delete(`/api/admin/registrations/${r.id}`);
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('admin.registrations.delete_failed'));
    }
  }

  return (
    <div>
      <div className="card overflow-x-auto">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-semibold text-brand-900">{t('admin.registrations.title')}</h2>
          <a className="text-sm text-brand-700 hover:underline" href="/api/admin/export">
            {t('admin.registrations.export_csv')}
          </a>
        </div>
        {error && <p className="mb-3 text-sm text-red-700">{error}</p>}
        <table className="w-full min-w-[700px] text-left text-sm">
        <thead>
          <tr className="border-b border-slate-100 text-slate-400">
            {/* Sticky-LEFT and first in row order, not last/sticky-right:
                a sticky column pinned to the trailing edge of a row wider
                than the screen renders on top of whichever columns are
                still naturally visible at scroll position 0, hiding them
                completely (that's what happened here before — Language,
                Leader and Date all disappeared behind the Delete column).
                Pinning the first column instead never overlaps anything. */}
            <th className="sticky left-0 z-10 bg-white py-2 pr-4 shadow-[8px_0_8px_-8px_rgba(0,0,0,0.1)]">
              {t('admin.registrations.table_action')}
            </th>
            <th className="py-2 pr-4">{t('admin.registrations.table_name')}</th>
            <th className="py-2 pr-4">{t('admin.registrations.table_whatsapp')}</th>
            <th className="py-2 pr-4">{t('admin.registrations.table_language')}</th>
            <th className="py-2 pr-4">{t('admin.registrations.table_leader')}</th>
            <th className="py-2 pr-4">{t('admin.registrations.table_date')}</th>
          </tr>
        </thead>
        <tbody>
          {items.map((r) => (
            <tr key={r.id} className="border-b border-slate-50">
              <td className="sticky left-0 z-10 bg-white py-2 pr-4 shadow-[8px_0_8px_-8px_rgba(0,0,0,0.1)]">
                <button className="text-red-700 hover:underline" onClick={() => deleteRegistration(r)}>
                  {t('admin.registrations.delete')}
                </button>
              </td>
              <td className="py-2 pr-4">{r.name}</td>
              <td className="py-2 pr-4">{r.whatsapp}</td>
              <td className="py-2 pr-4 uppercase">{r.language}</td>
              <td className="py-2 pr-4">{r.leader?.name ?? t('admin.registrations.direct')}</td>
              <td className="py-2 pr-4">{new Date(r.createdAt).toLocaleDateString()}</td>
            </tr>
          ))}
          </tbody>
        </table>
        {totalPages > 1 && (
          <div className="mt-4 flex items-center justify-center gap-3 text-sm">
            <button className="btn-secondary px-3 py-1.5" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
              {t('admin.prev')}
            </button>
            <span>{t('admin.page_of', { page, total: totalPages })}</span>
            <button
              className="btn-secondary px-3 py-1.5"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => p + 1)}
            >
              {t('admin.next')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

interface SettingsData {
  supportWhatsappUrl: string | null;
  whatsappGroupEnUrl: string | null;
  whatsappGroupFrUrl: string | null;
  whatsappChannelUrl: string | null;
  telegramGroupUrl: string | null;
  facebookGroupUrl: string | null;
  facebookUrl: string | null;
  instagramUrl: string | null;
  tiktokUrl: string | null;
  youtubeUrl: string | null;
  telegramUrl: string | null;
  messengerUrl: string | null;
  contactEmail: string | null;
  // Section 14/15: the single catch-all Person every unattributed joiner is
  // auto-friended to, and the shared title shown alongside a "post as self"
  // Announcement/HeadquartersPost/Live session.
  defaultReferrerPersonId: string | null;
  defaultReferrerPersonName: string | null;
  catchAll?: { id: string; name: string; automatic: boolean } | null;
  authorTitle: string | null;
  content: Record<string, string>;
}

const EMPTY_SETTINGS: SettingsData = {
  supportWhatsappUrl: '',
  whatsappGroupEnUrl: '',
  whatsappGroupFrUrl: '',
  whatsappChannelUrl: '',
  telegramGroupUrl: '',
  facebookGroupUrl: '',
  facebookUrl: '',
  instagramUrl: '',
  tiktokUrl: '',
  youtubeUrl: '',
  telegramUrl: '',
  messengerUrl: '',
  contactEmail: '',
  defaultReferrerPersonId: null,
  defaultReferrerPersonName: null,
  authorTitle: '',
  content: {},
};

// Section 13/14: the Admin <-> Member identity bridge — the exact same
// self-serve mechanism as Leader's (see LeaderDashboardPage's
// MemberProfileBridge), just under /api/admin. Gains the Admin a Person,
// MemberAccount, friends list, and personal referral code — "the same
// functionalities as every other person", never the Leadership Dashboard
// toolset. This bridged Person is also the one typically set as the
// catch-all above.
function AdminMemberBridgeCard() {
  const { t } = useTranslation();
  const { user, refresh } = useAuth();
  const [showForm, setShowForm] = useState(false);
  const [whatsapp, setWhatsapp] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (user?.personId) {
    return (
      <div className="card flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-slate-600">{t('admin.settings.bridge_linked')}</p>
        <OpenMemberProfileButton endpoint="/api/admin/me/open-member-profile" className="btn-secondary">
          {t('admin.settings.bridge_view_profile')}
        </OpenMemberProfileButton>
      </div>
    );
  }

  // A plain async handler on the button's onClick, deliberately not a
  // <form onSubmit>: this card is rendered inside SettingsTab's own outer
  // <form> (the "Save Settings" form). A nested <form> is invalid HTML, and
  // in practice its 'submit' event bubbles up to that OUTER form's onSubmit
  // too — so clicking "Create" here was also silently triggering a Save
  // Settings submission, and the one browser-level symptom anyone could see
  // (the page settling on whatever that outer handler left it on) had
  // nothing to do with whether this card's own request even completed.
  async function submit() {
    setError(null);
    if (password.length < 8) {
      setError(t('admin.settings.bridge_password_hint'));
      return;
    }
    setBusy(true);
    try {
      await api.post('/api/admin/me/create-member-profile', { whatsapp, password });
      await refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('admin.settings.bridge_failed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card space-y-2">
      <h2 className="font-semibold text-brand-900">{t('admin.settings.bridge_title')}</h2>
      <p className="text-sm text-slate-500">{t('admin.settings.bridge_help')}</p>
      {!showForm ? (
        <button type="button" className="btn-primary" onClick={() => setShowForm(true)}>
          {t('admin.settings.bridge_cta')}
        </button>
      ) : (
        <div className="flex flex-wrap items-end gap-2">
          <div>
            <label className="label" htmlFor="admin-bridge-whatsapp">{t('admin.settings.bridge_whatsapp_label')}</label>
            <input
              id="admin-bridge-whatsapp"
              className="input"
              value={whatsapp}
              onChange={(e) => setWhatsapp(e.target.value)}
              placeholder="+237 6XX XXX XXX"
            />
          </div>
          <div>
            <label className="label" htmlFor="admin-bridge-password">{t('admin.settings.bridge_password_label')}</label>
            <PasswordInput id="admin-bridge-password" value={password} onChange={setPassword} autoComplete="new-password" minLength={8} />
          </div>
          <button type="button" className="btn-primary" disabled={busy} onClick={() => void submit()}>
            {t('admin.settings.bridge_submit')}
          </button>
        </div>
      )}
      {error && <p className="text-sm text-red-700">{error}</p>}
    </div>
  );
}

export function SettingsTab() {
  const { t } = useTranslation();
  const [settings, setSettings] = useState<SettingsData>(EMPTY_SETTINGS);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Section 14: the catch-all Person is a standalone action (saved
  // immediately on pick/clear), independent of the main form's Save button.
  const [catchAllError, setCatchAllError] = useState<string | null>(null);
  const [changingCatchAll, setChangingCatchAll] = useState(false);

  async function setCatchAllPerson(person: { id: string; name: string } | null) {
    setCatchAllError(null);
    try {
      const res = await api.patch<SettingsData>('/api/admin/settings', { defaultReferrerPersonId: person?.id ?? null });
      setSettings(res);
      setChangingCatchAll(false);
    } catch (err) {
      setCatchAllError(err instanceof ApiError ? err.message : t('admin.settings.catch_all_failed'));
    }
  }

  useEffect(() => {
    api.get<SettingsData>('/api/admin/settings').then(setSettings);
  }, []);

  function field(key: keyof Omit<SettingsData, 'content' | 'catchAll'>) {
    return settings[key] ?? '';
  }

  function setField(key: keyof Omit<SettingsData, 'content' | 'catchAll'>, value: string) {
    setSettings((s) => ({ ...s, [key]: value }));
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaved(false);
    try {
      const res = await api.patch<SettingsData>('/api/admin/settings', {
        // A blank link is sent as null so it can be taken away again (a missing field would leave it as it was).
        // A WhatsApp number typed instead of a link becomes a wa.me link.
        supportWhatsappUrl: normalizeWhatsappLink(settings.supportWhatsappUrl),
        whatsappGroupEnUrl: normalizeWhatsappLink(settings.whatsappGroupEnUrl),
        whatsappGroupFrUrl: normalizeWhatsappLink(settings.whatsappGroupFrUrl),
        whatsappChannelUrl: settings.whatsappChannelUrl?.trim() || null,
        telegramGroupUrl: settings.telegramGroupUrl?.trim() || null,
        facebookGroupUrl: settings.facebookGroupUrl?.trim() || null,
        facebookUrl: settings.facebookUrl?.trim() || null,
        instagramUrl: settings.instagramUrl?.trim() || null,
        tiktokUrl: settings.tiktokUrl?.trim() || null,
        youtubeUrl: settings.youtubeUrl?.trim() || null,
        telegramUrl: settings.telegramUrl?.trim() || null,
        messengerUrl: settings.messengerUrl?.trim() || null,
        // Unlike the URL fields above, an intentionally blank phrase is a
        // real, submittable value here — it's how self-signup gets turned
        // off — so it's always sent, never swapped for `undefined`.
        contactEmail: settings.contactEmail ?? '',
        authorTitle: settings.authorTitle || undefined,
      });
      setSettings(res);
      setSaved(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('admin.settings.save_failed'));
    }
  }

  return (
    <form onSubmit={save} className="max-w-lg space-y-6">
      <div className="card space-y-4">
        <h2 className="font-semibold text-brand-900">{t('admin.settings.support_heading')}</h2>
        <div>
          <label className="label" htmlFor="support-whatsapp">{t('admin.settings.support_whatsapp_url')}</label>
          <input
            id="support-whatsapp"
            className="input"
            value={field('supportWhatsappUrl') ?? ''}
            onChange={(e) => setField('supportWhatsappUrl', e.target.value)}
            placeholder="+237 6XX XXX XXX"
          />
          <p className="mt-1 text-xs text-slate-500">{t('admin.settings.support_whatsapp_hint')}</p>
        </div>
      </div>

      <div className="card space-y-4">
        <h2 className="font-semibold text-brand-900">{t('admin.settings.contact_heading')}</h2>
        <div>
          <label className="label">{t('admin.settings.contact_email')}</label>
          <input
            className="input"
            type="email"
            value={field('contactEmail') ?? ''}
            onChange={(e) => setField('contactEmail', e.target.value)}
            placeholder="contact@example.com"
          />
          <p className="mt-1 text-xs text-slate-400">{t('admin.settings.contact_email_hint')}</p>
        </div>
      </div>

      <div className="card space-y-4">
        <h2 className="font-semibold text-brand-900">{t('admin.settings.central_authority_heading')}</h2>
        <p className="text-sm text-slate-500">{t('admin.settings.central_authority_help')}</p>
        <div>
          <label className="label">{t('admin.settings.author_title_label')}</label>
          <input
            className="input"
            value={field('authorTitle') ?? ''}
            onChange={(e) => setField('authorTitle', e.target.value)}
            placeholder={t('admin.settings.author_title_placeholder') ?? ''}
          />
          <p className="mt-1 text-xs text-slate-400">{t('admin.settings.author_title_hint')}</p>
        </div>
        <div>
          <label className="label">{t('admin.settings.catch_all_label')}</label>
          <p className="mb-2 text-xs text-slate-400">{t('admin.settings.catch_all_hint')}</p>
          <p className="mb-2 text-sm text-slate-700">
            {settings.catchAll
              ? (
                <>
                  <strong>{settings.catchAll.name}</strong>
                  {settings.catchAll.automatic && <span className="ml-2 text-xs text-slate-500">{t('admin.settings.catch_all_automatic')}</span>}
                </>
              )
              : <span className="text-slate-400">{t('admin.settings.catch_all_none')}</span>}
          </p>
          <div className="mb-2 flex flex-wrap gap-2">
            <button type="button" className="btn-secondary" data-testid="catch-all-change" onClick={() => setChangingCatchAll((v) => !v)}>
              {changingCatchAll ? t('admin.settings.catch_all_cancel') : t('admin.settings.catch_all_change')}
            </button>
            {settings.defaultReferrerPersonId && (
              <button type="button" className="btn-secondary" data-testid="catch-all-automatic" onClick={() => setCatchAllPerson(null)}>
                {t('admin.settings.catch_all_clear')}
              </button>
            )}
          </div>
          {changingCatchAll && (
            <SearchPicker
              placeholder={t('admin.leaders.assign_search_placeholder') ?? ''}
              searchPath="/api/admin/people?includeTestData=true&search="
              renderLabel={(p) => `${p.name} (${p.whatsappNumber})`}
              actionLabel={t('admin.settings.catch_all_set')}
              searchButtonLabel={t('admin.people.search_button')}
              onPick={(p) => setCatchAllPerson({ id: p.id, name: p.name })}
            />
          )}
          {catchAllError && <p className="mt-1 text-sm text-red-700">{catchAllError}</p>}
        </div>
      </div>

      <AdminMemberBridgeCard />

      <div className="card space-y-4">
        <h2 className="font-semibold text-brand-900">{t('admin.settings.community_heading')}</h2>
        <p className="text-xs text-slate-500">{t('admin.settings.community_help')}</p>
        {(
          [
            ['whatsappGroupEnUrl', 'WhatsApp group (English)'],
            ['whatsappGroupFrUrl', 'WhatsApp group (French)'],
            ['whatsappChannelUrl', 'WhatsApp channel'],
            ['telegramGroupUrl', 'Telegram group'],
            ['telegramUrl', 'Telegram channel'],
            ['messengerUrl', 'Messenger group or community'],
            ['facebookGroupUrl', 'Facebook group'],
          ] as const
        ).map(([key, label]) => (
          <div key={key}>
            <label className="label" htmlFor={`social-${key}`}>
              {label}
              {!(field(key) ?? '').toString().trim() && <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800">{t('admin.settings.not_set_up')}</span>}
            </label>
            <input id={`social-${key}`} className="input" value={field(key) ?? ''} onChange={(e) => setField(key, e.target.value)} />
          </div>
        ))}
      </div>

      <div className="card space-y-4">
        <h2 className="font-semibold text-brand-900">{t('admin.settings.social_heading')}</h2>
        {(
          [
            ['facebookUrl', 'Facebook page'],
            ['instagramUrl', 'Instagram'],
            ['tiktokUrl', 'TikTok'],
            ['youtubeUrl', 'YouTube'],
          ] as const
        ).map(([key, label]) => (
          <div key={key}>
            <label className="label" htmlFor={`social-${key}`}>
              {label}
              {!(field(key) ?? '').toString().trim() && <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800">{t('admin.settings.not_set_up')}</span>}
            </label>
            <input id={`social-${key}`} className="input" value={field(key) ?? ''} onChange={(e) => setField(key, e.target.value)} />
          </div>
        ))}
        <p className="text-xs text-slate-400">{t('admin.settings.social_hint')}</p>
      </div>

      {error && <p className="text-sm text-red-700">{error}</p>}
      {saved && <p className="text-sm text-green-700">{t('admin.settings.saved')}</p>}
      <button className="btn-primary" type="submit">
        {t('admin.settings.save')}
      </button>
    </form>
  );
}

// Labels come from admin.content.fields.<key> (see i18n files) — this only
// tracks which fields exist and which render as a textarea.
// Every field here is stored as a bilingual pair — key+"En" and key+"Fr" —
// so an Admin edit in one language never silently overrides what the other
// language's visitors see (see server/src/routes/admin.ts CONTENT_BASE_KEYS,
// which this list must stay in sync with). Grouped by section purely for
// readability; the section key itself isn't sent anywhere.
// bilingual defaults to true; set false for a field with a single value
// (no En/Fr suffix) — used for emails that only ever go to Leaders/Admins,
// who have no stored language preference.
const CONTENT_SECTIONS: {
  section: string;
  fields: { key: string; multiline?: boolean; bilingual?: boolean }[];
}[] = [
  {
    section: 'footer',
    fields: [{ key: 'footer' }, { key: 'contactInfo', multiline: true }],
  },
  {
    section: 'emails',
    fields: [
      { key: 'emailLeaderInvitationSubject', bilingual: false },
      { key: 'emailLeaderInvitationBody', multiline: true, bilingual: false },
      { key: 'emailPasswordResetSubject', bilingual: false },
      { key: 'emailPasswordResetBody', multiline: true, bilingual: false },
    ],
  },
  {
    section: 'leaderInvite',
    fields: [{ key: 'leaderInviteMessage', multiline: true }],
  },
  {
    section: 'trainingConditions',
    fields: [{ key: 'trainingConditions', multiline: true }],
  },
  {
    section: 'leaderMessages',
    fields: [
      { key: 'leaderMsgWelcome', multiline: true },
      { key: 'leaderMsgCheck', multiline: true },
      { key: 'leaderMsgHello', multiline: true },
      { key: 'leaderMsgNoreply', multiline: true },
      { key: 'leaderMsgStudy', multiline: true },
    ],
  },
  {
    section: 'academyPage',
    fields: [
      { key: 'academyWelcome', multiline: true },
      { key: 'academyFaq1Q' },
      { key: 'academyFaq1A', multiline: true },
      { key: 'academyFaq2Q' },
      { key: 'academyFaq2A', multiline: true },
      { key: 'academyFaq3Q' },
      { key: 'academyFaq3A', multiline: true },
      { key: 'academyFaq4Q' },
      { key: 'academyFaq4A', multiline: true },
    ],
  },
];

// Section 22: deliberately simple — a flat set of named bilingual text
// fields, not a full CMS. Blank fields fall back to the app's own built-in
// (fully translated) default copy for that language.
function ContentTab() {
  const { t } = useTranslation();
  const [content, setContent] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api.get<{ content: Record<string, string> }>('/api/admin/settings').then((res) => setContent(res.content ?? {}));
  }, []);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaved(false);
    setSaving(true);
    try {
      const res = await api.patch<{ content: Record<string, string> }>('/api/admin/settings', { content });
      setContent(res.content);
      setSaved(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('admin.content.save_failed'));
    } finally {
      setSaving(false);
    }
  }

  function field(storageKey: string, multiline: boolean | undefined) {
    const value = content[storageKey] ?? '';
    const onChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      setContent((c) => ({ ...c, [storageKey]: e.target.value }));
    return multiline ? (
      <textarea className="input min-h-[70px]" value={value} onChange={onChange} />
    ) : (
      <input className="input" value={value} onChange={onChange} />
    );
  }

  return (
    <form onSubmit={save} className="max-w-3xl space-y-4">
      <div className="card space-y-2">
        <h2 className="font-semibold text-brand-900">{t('admin.content.title')}</h2>
        <p className="text-xs text-slate-400">{t('admin.content.hint')}</p>
      </div>
      <AdminWallpaperPicker target="home" title={t('admin.branding.home_wallpaper_title')} hint={t('admin.branding.home_wallpaper_hint')} />
      <AdminWallpaperPicker target="chat" title={t('admin.branding.chat_wallpaper_title')} hint={t('admin.branding.chat_wallpaper_hint')} />
      {CONTENT_SECTIONS.map(({ section, fields }) => (
        <div key={section} className="card space-y-4">
          <h3 className="font-semibold text-brand-900">{t(`admin.content.sections.${section}`)}</h3>
          {section === 'emails' && <p className="text-xs text-slate-400">{t('admin.content.emails_hint')}</p>}
          {section === 'leaderInvite' && (
            <p className="text-xs text-slate-400">{t('admin.content.leader_invite_hint')}</p>
          )}
          {section === 'trainingConditions' && (
            <p className="text-xs text-slate-400">{t('admin.content.training_conditions_hint')}</p>
          )}
          {section === 'leaderMessages' && <p className="text-xs text-slate-400">{t('admin.content.leader_messages_hint')}</p>}
          {section === 'academyPage' && <p className="text-xs text-slate-400">{t('admin.content.academy_page_hint')}</p>}
          {fields.map(({ key, multiline, bilingual = true }) => (
            <div key={key}>
              <label className="label">{t(`admin.content.fields.${key}`)}</label>
              {bilingual ? (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <span className="mb-1 block text-xs text-slate-400">{t('common.language_en')}</span>
                    {field(`${key}En`, multiline)}
                  </div>
                  <div>
                    <span className="mb-1 block text-xs text-slate-400">{t('common.language_fr')}</span>
                    {field(`${key}Fr`, multiline)}
                  </div>
                </div>
              ) : (
                field(key, multiline)
              )}
            </div>
          ))}
        </div>
      ))}
      <div className="card space-y-3">
        {error && <p className="text-sm text-red-700">{error}</p>}
        {saved && <p className="text-sm text-green-700">{t('admin.content.saved')}</p>}
        <button className="btn-primary" type="submit" disabled={saving}>
          {saving ? t('admin.content.saving') : t('admin.content.save')}
        </button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Public Content (Phase 2) — Admin management of ContentPage rows (Vision/
// Mission, Teachings, Announcements, expanded pathway info). Deliberately
// not a CMS: one flat form covering every field, reused for create and edit.
// ---------------------------------------------------------------------------

interface ContentPageRow {
  id: string;
  type: 'PAGE' | 'TEACHING' | 'ANNOUNCEMENT';
  slug: string;
  titleEn: string;
  titleFr: string | null;
  bodyEn: string;
  bodyFr: string | null;
  mediaUrl: string | null;
  published: boolean;
  order: number;
  createdAt: string;
}

// Normalizes free-typed text into a valid slug as the Admin types, instead
// of letting them hit a validation error after filling out the whole form
// (the server only accepts lowercase letters, numbers, and hyphens).
function slugify(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-');
}

const EMPTY_CONTENT_PAGE_FORM = {
  type: 'PAGE' as ContentPageRow['type'],
  slug: '',
  titleEn: '',
  titleFr: '',
  bodyEn: '',
  bodyFr: '',
  mediaUrl: '',
  order: 0,
};

function ContentPageForm({
  initial,
  onCancel,
  onSubmit,
  submitLabel,
  error,
}: {
  initial: typeof EMPTY_CONTENT_PAGE_FORM;
  onCancel?: () => void;
  onSubmit: (values: typeof EMPTY_CONTENT_PAGE_FORM) => void;
  submitLabel: string;
  error: string | null;
}) {
  const { t } = useTranslation();
  const [values, setValues] = useState(initial);

  function set<K extends keyof typeof EMPTY_CONTENT_PAGE_FORM>(key: K, value: (typeof EMPTY_CONTENT_PAGE_FORM)[K]) {
    setValues((v) => ({ ...v, [key]: value }));
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(values);
      }}
      className="card mb-4 space-y-3"
    >
      <div>
        <label className="label">{t('admin.contentPages.type_label')}</label>
        <select
          className="input"
          value={values.type}
          onChange={(e) => set('type', e.target.value as ContentPageRow['type'])}
        >
          <option value="PAGE">{t('admin.contentPages.type_page')}</option>
          <option value="TEACHING">{t('admin.contentPages.type_teaching')}</option>
          <option value="ANNOUNCEMENT">{t('admin.contentPages.type_announcement')}</option>
        </select>
      </div>
      <div>
        <label className="label">{t('admin.contentPages.slug_label')}</label>
        <input
          className="input"
          placeholder={t('admin.contentPages.slug_placeholder') ?? ''}
          value={values.slug}
          onChange={(e) => set('slug', slugify(e.target.value))}
          required
        />
        <p className="mt-1 text-xs text-slate-400">{t('admin.contentPages.slug_hint')}</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="label">{t('admin.contentPages.title_en_label')}</label>
          <input className="input" value={values.titleEn} onChange={(e) => set('titleEn', e.target.value)} required />
        </div>
        <div>
          <label className="label">{t('admin.contentPages.title_fr_label')}</label>
          <input className="input" value={values.titleFr} onChange={(e) => set('titleFr', e.target.value)} />
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="label">{t('admin.contentPages.body_en_label')}</label>
          <textarea
            className="input"
            rows={5}
            value={values.bodyEn}
            onChange={(e) => set('bodyEn', e.target.value)}
            required
          />
        </div>
        <div>
          <label className="label">{t('admin.contentPages.body_fr_label')}</label>
          <textarea className="input" rows={5} value={values.bodyFr} onChange={(e) => set('bodyFr', e.target.value)} />
        </div>
      </div>
      <div>
        <label className="label">{t('admin.contentPages.media_url_label')}</label>
        <input className="input" value={values.mediaUrl} onChange={(e) => set('mediaUrl', e.target.value)} />
      </div>
      <div>
        <label className="label">{t('admin.contentPages.order_label')}</label>
        <input
          className="input"
          type="number"
          value={values.order}
          onChange={(e) => set('order', parseInt(e.target.value, 10) || 0)}
        />
      </div>
      {error && <p className="text-sm text-red-700">{error}</p>}
      <div className="flex gap-2">
        <button className="btn-primary" type="submit">
          {submitLabel}
        </button>
        {onCancel && (
          <button type="button" className="btn-secondary" onClick={onCancel}>
            {t('admin.contentPages.cancel')}
          </button>
        )}
      </div>
    </form>
  );
}

function ContentPagesTab() {
  const { t } = useTranslation();
  const [items, setItems] = useState<ContentPageRow[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function load() {
    api
      .get<{ items: ContentPageRow[]; pagination: { totalPages: number } }>(
        `/api/admin/content-pages?page=${page}&pageSize=20`,
      )
      .then((res) => {
        setItems(res.items);
        setTotalPages(res.pagination.totalPages);
      });
  }

  useEffect(load, [page]);

  async function createPage(values: typeof EMPTY_CONTENT_PAGE_FORM) {
    setError(null);
    try {
      await api.post('/api/admin/content-pages', {
        ...values,
        titleFr: values.titleFr || undefined,
        bodyFr: values.bodyFr || undefined,
        mediaUrl: values.mediaUrl || undefined,
      });
      setShowForm(false);
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('admin.contentPages.create_failed'));
    }
  }

  async function saveEdit(id: string, values: typeof EMPTY_CONTENT_PAGE_FORM) {
    setError(null);
    try {
      await api.patch(`/api/admin/content-pages/${id}`, {
        ...values,
        titleFr: values.titleFr || undefined,
        bodyFr: values.bodyFr || undefined,
        mediaUrl: values.mediaUrl || undefined,
      });
      setEditingId(null);
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('admin.contentPages.save_failed'));
    }
  }

  async function togglePublished(item: ContentPageRow) {
    await api.patch(`/api/admin/content-pages/${item.id}`, { published: !item.published });
    load();
  }

  async function deletePage(item: ContentPageRow) {
    if (!window.confirm(t('admin.contentPages.delete_confirm'))) return;
    try {
      await api.delete(`/api/admin/content-pages/${item.id}`);
      load();
    } catch {
      setError(t('admin.contentPages.delete_failed'));
    }
  }

  const editingItem = items.find((i) => i.id === editingId);

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <h2 className="font-semibold text-brand-900">{t('admin.contentPages.title')}</h2>
        <button className="btn-primary px-4 py-2" onClick={() => setShowForm((v) => !v)}>
          {t('admin.contentPages.new_page')}
        </button>
      </div>

      {error && !showForm && !editingId && <p className="mb-4 text-sm text-red-700">{error}</p>}

      {showForm && (
        <ContentPageForm
          initial={EMPTY_CONTENT_PAGE_FORM}
          onSubmit={createPage}
          onCancel={() => setShowForm(false)}
          submitLabel={t('admin.contentPages.create')}
          error={error}
        />
      )}

      {editingItem && (
        <ContentPageForm
          initial={{
            type: editingItem.type,
            slug: editingItem.slug,
            titleEn: editingItem.titleEn,
            titleFr: editingItem.titleFr ?? '',
            bodyEn: editingItem.bodyEn,
            bodyFr: editingItem.bodyFr ?? '',
            mediaUrl: editingItem.mediaUrl ?? '',
            order: editingItem.order,
          }}
          onSubmit={(values) => saveEdit(editingItem.id, values)}
          onCancel={() => setEditingId(null)}
          submitLabel={t('admin.contentPages.save_changes')}
          error={error}
        />
      )}

      <div className="card overflow-x-auto">
        <table className="w-full min-w-[700px] text-left text-sm">
          <thead>
            <tr className="border-b border-slate-100 text-slate-400">
              <th className="py-2 pr-4">{t('admin.contentPages.table_action')}</th>
              <th className="py-2 pr-4">{t('admin.contentPages.table_slug')}</th>
              <th className="py-2 pr-4">{t('admin.contentPages.table_type')}</th>
              <th className="py-2 pr-4">{t('admin.contentPages.table_title')}</th>
              <th className="py-2 pr-4">{t('admin.contentPages.table_published')}</th>
              <th className="py-2 pr-4">{t('admin.contentPages.table_order')}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.id} className="border-b border-slate-50">
                <td className="space-x-2 py-2 pr-4 whitespace-nowrap">
                  <button
                    className="text-brand-700 hover:underline"
                    onClick={() => {
                      setShowForm(false);
                      setEditingId(item.id);
                    }}
                  >
                    {t('admin.contentPages.edit')}
                  </button>
                  <button className="text-brand-700 hover:underline" onClick={() => togglePublished(item)}>
                    {item.published ? t('admin.contentPages.unpublish') : t('admin.contentPages.publish')}
                  </button>
                  <button className="text-red-700 hover:underline" onClick={() => deletePage(item)}>
                    {t('admin.contentPages.delete')}
                  </button>
                </td>
                <td className="py-2 pr-4">{item.slug}</td>
                <td className="py-2 pr-4">{item.type}</td>
                <td className="py-2 pr-4">{item.titleEn}</td>
                <td className="py-2 pr-4">
                  {item.published ? t('admin.contentPages.yes') : t('admin.contentPages.no')}
                </td>
                <td className="py-2 pr-4">{item.order}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {totalPages > 1 && (
          <div className="mt-4 flex items-center justify-center gap-3 text-sm">
            <button className="btn-secondary px-3 py-1.5" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
              {t('admin.prev')}
            </button>
            <span>{t('admin.page_of', { page, total: totalPages })}</span>
            <button
              className="btn-secondary px-3 py-1.5"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => p + 1)}
            >
              {t('admin.next')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

interface ContactMessageRow {
  id: string;
  name: string;
  email: string;
  message: string;
  language: string;
  createdAt: string;
}

function MessagesTab() {
  const { t } = useTranslation();
  const [items, setItems] = useState<ContactMessageRow[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);

  useEffect(() => {
    api
      .get<{ items: ContactMessageRow[]; pagination: { totalPages: number } }>(
        `/api/admin/messages?page=${page}&pageSize=20`,
      )
      .then((res) => {
        setItems(res.items);
        setTotalPages(res.pagination.totalPages);
      });
  }, [page]);

  return (
    <div className="card overflow-x-auto">
      <h2 className="mb-3 font-semibold text-brand-900">{t('admin.messages.title')}</h2>
      {items.length === 0 ? (
        <p className="text-sm text-slate-400">{t('admin.messages.no_messages')}</p>
      ) : (
        <table className="w-full min-w-[700px] text-left text-sm">
          <thead>
            <tr className="border-b border-slate-100 text-slate-400">
              <th className="py-2 pr-4">{t('admin.messages.table_name')}</th>
              <th className="py-2 pr-4">{t('admin.messages.table_email')}</th>
              <th className="py-2 pr-4">{t('admin.messages.table_message')}</th>
              <th className="py-2 pr-4">{t('admin.messages.table_language')}</th>
              <th className="py-2 pr-4">{t('admin.messages.table_date')}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((m) => (
              <tr key={m.id} className="border-b border-slate-50">
                <td className="py-2 pr-4">{m.name}</td>
                <td className="py-2 pr-4">{m.email}</td>
                <td className="max-w-xs truncate py-2 pr-4" title={m.message}>
                  {m.message}
                </td>
                <td className="py-2 pr-4 uppercase">{m.language}</td>
                <td className="py-2 pr-4">{new Date(m.createdAt).toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {totalPages > 1 && (
        <div className="mt-4 flex items-center justify-center gap-3 text-sm">
          <button className="btn-secondary px-3 py-1.5" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
            {t('admin.prev')}
          </button>
          <span>{t('admin.page_of', { page, total: totalPages })}</span>
          <button
            className="btn-secondary px-3 py-1.5"
            disabled={page >= totalPages}
            onClick={() => setPage((p) => p + 1)}
          >
            {t('admin.next')}
          </button>
        </div>
      )}
    </div>
  );
}

// Section: self-service account settings. Distinct from managing other
// Leaders' accounts — this is the logged-in user changing their OWN email
// or password, most importantly so the email on file is one they can
// actually receive a "forgot password" link at.
function AccountTab() {
  const { t } = useTranslation();
  const { user, refresh } = useAuth();

  const [emailPassword, setEmailPassword] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [emailError, setEmailError] = useState<string | null>(null);
  const [emailSaved, setEmailSaved] = useState(false);
  const [savingEmail, setSavingEmail] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordSaved, setPasswordSaved] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);

  async function saveEmail(e: React.FormEvent) {
    e.preventDefault();
    setEmailError(null);
    setEmailSaved(false);
    setSavingEmail(true);
    try {
      await api.post('/api/auth/update-email', { currentPassword: emailPassword, newEmail });
      await refresh();
      setEmailPassword('');
      setNewEmail('');
      setEmailSaved(true);
    } catch (err) {
      setEmailError(err instanceof ApiError ? err.message : t('admin.account.email_failed'));
    } finally {
      setSavingEmail(false);
    }
  }

  async function savePassword(e: React.FormEvent) {
    e.preventDefault();
    setPasswordError(null);
    setPasswordSaved(false);
    setSavingPassword(true);
    try {
      await api.post('/api/auth/change-password', { currentPassword, newPassword });
      setCurrentPassword('');
      setNewPassword('');
      setPasswordSaved(true);
    } catch (err) {
      setPasswordError(err instanceof ApiError ? err.message : t('admin.account.password_failed'));
    } finally {
      setSavingPassword(false);
    }
  }

  return (
    <div className="max-w-lg space-y-6">
      <div className="card space-y-4">
        <h2 className="font-semibold text-brand-900">{t('admin.account.email_heading')}</h2>
        <p className="text-sm text-slate-500">
          {t('admin.account.email_hint', { email: user?.email ?? '' })}
        </p>
        <form onSubmit={saveEmail} className="space-y-3">
          <div>
            <label className="label">{t('admin.account.new_email')}</label>
            <input
              type="email"
              className="input"
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
              required
            />
          </div>
          <div>
            <label className="label">{t('admin.account.current_password')}</label>
            <PasswordInput id="account-email-current-password" value={emailPassword} onChange={setEmailPassword} required />
          </div>
          {emailError && <p className="text-sm text-red-700">{emailError}</p>}
          {emailSaved && <p className="text-sm text-green-700">{t('admin.account.email_saved')}</p>}
          <button className="btn-primary" type="submit" disabled={savingEmail}>
            {savingEmail ? t('admin.account.saving') : t('admin.account.save_email')}
          </button>
        </form>
      </div>

      <div className="card space-y-4">
        <h2 className="font-semibold text-brand-900">{t('admin.account.password_heading')}</h2>
        <form onSubmit={savePassword} className="space-y-3">
          <div>
            <label className="label">{t('admin.account.current_password')}</label>
            <PasswordInput id="account-current-password" value={currentPassword} onChange={setCurrentPassword} required />
          </div>
          <div>
            <label className="label">{t('admin.account.new_password')}</label>
            <PasswordInput id="account-new-password" value={newPassword} onChange={setNewPassword} required minLength={8} />
          </div>
          {passwordError && <p className="text-sm text-red-700">{passwordError}</p>}
          {passwordSaved && <p className="text-sm text-green-700">{t('admin.account.password_saved')}</p>}
          <button className="btn-primary" type="submit" disabled={savingPassword}>
            {savingPassword ? t('admin.account.saving') : t('admin.account.save_password')}
          </button>
        </form>
      </div>
    </div>
  );
}

function AuditTab() {
  const { t } = useTranslation();
  const [items, setItems] = useState<any[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);

  useEffect(() => {
    api
      .get<{ items: any[]; pagination: { totalPages: number } }>(`/api/admin/audit?page=${page}&pageSize=20`)
      .then((res) => {
        setItems(res.items);
        setTotalPages(res.pagination.totalPages);
      });
  }, [page]);

  return (
    <div className="card overflow-x-auto">
      <h2 className="mb-3 font-semibold text-brand-900">{t('admin.audit.title')}</h2>
      <table className="w-full min-w-[600px] text-left text-sm">
        <thead>
          <tr className="border-b border-slate-100 text-slate-400">
            <th className="py-2 pr-4">{t('admin.audit.table_action')}</th>
            <th className="py-2 pr-4">{t('admin.audit.table_actor')}</th>
            <th className="py-2 pr-4">{t('admin.audit.table_target')}</th>
            <th className="py-2 pr-4">{t('admin.audit.table_date')}</th>
          </tr>
        </thead>
        <tbody>
          {items.map((a) => (
            <tr key={a.id} className="border-b border-slate-50">
              <td className="py-2 pr-4">{a.action}</td>
              <td className="py-2 pr-4">{a.actorEmail ?? '—'}</td>
              <td className="py-2 pr-4">
                {a.targetType}
                {a.targetId ? ` #${a.targetId.slice(0, 8)}` : ''}
              </td>
              <td className="py-2 pr-4">{new Date(a.createdAt).toLocaleString()}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {totalPages > 1 && (
        <div className="mt-4 flex items-center justify-center gap-3 text-sm">
          <button className="btn-secondary px-3 py-1.5" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
            {t('admin.prev')}
          </button>
          <span>{t('admin.page_of', { page, total: totalPages })}</span>
          <button
            className="btn-secondary px-3 py-1.5"
            disabled={page >= totalPages}
            onClick={() => setPage((p) => p + 1)}
          >
            {t('admin.next')}
          </button>
        </div>
      )}
    </div>
  );
}

/** What waits for the administrator on the website: the people who need him today, and the leaders late with their report. */
function useWebsiteNeeds() {
  const [needs, setNeeds] = useState({ needsMe: 0, lateReports: 0 });
  useEffect(() => {
    let alive = true;
    void Promise.all([
      api.get<{ counts?: { today?: number } }>('/api/admin/needs-me').catch(() => null),
      api.get<{ counts?: { RED?: number } }>('/api/admin/weekly-reports/overview').catch(() => null),
    ]).then(([desk, reports]) => {
      if (alive) setNeeds({ needsMe: desk?.counts?.today ?? 0, lateReports: reports?.counts?.RED ?? 0 });
    });
    return () => {
      alive = false;
    };
  }, []);
  return needs;
}

export function AdminDashboardPage() {
  const { t } = useTranslation();
  const { user, logout } = useAuth();
  const [includeTestData, setIncludeTestData] = useState(false);
  const needs = useWebsiteNeeds();
  // Every tool behind seven doors (decided by the central admin on 12 December 2026), the same doors as in the app.
  const doors: HubDoor[] = [
    { id: 'people', icon: '👥', label: t('hub.door_people') },
    { id: 'leaders', icon: '🧭', label: t('hub.door_leaders') },
    { id: 'teaching', icon: '📖', label: t('hub.door_teaching') },
    { id: 'messages', icon: '📣', label: t('hub.door_messages') },
    { id: 'assemblies', icon: '🏛️', label: t('hub.door_assemblies') },
    { id: 'giving', icon: '💰', label: t('hub.door_giving') },
    { id: 'website', icon: '⚙️', label: t('hub.door_website') },
  ];
  const tools: HubTool[] = [
    { id: 'needsMe', door: 'people', icon: '🙋', label: t('needsMe.tab'), hint: t('hub.hint.needsMe') },
    { id: 'joinedToday', door: 'people', icon: '🆕', label: t('joinedToday.tab'), hint: t('hub.hint.joinedToday') },
    { id: 'people', door: 'people', icon: '🔎', label: t('admin.tabs.people'), hint: t('hub.hint.people') },
    { id: 'registrations', door: 'people', icon: '🆕', label: t('admin.tabs.registrations'), hint: t('hub.hint.registrations') },
    { id: 'peopleSex', door: 'people', icon: '🧑‍🤝‍🧑', label: t('peopleSex.title'), hint: t('hub.hint.peopleSex') },
    { id: 'bulkMembers', door: 'people', icon: '📋', label: t('bulkMembers.tab'), hint: t('hub.hint.bulk') },
    { id: 'signInTrouble', door: 'people', icon: '🔑', label: t('admin.tabs.signInTrouble'), hint: t('hub.hint.signInTrouble') },
    { id: 'sanctions', door: 'people', icon: '⚖️', label: t('sanctions.tab'), hint: t('hub.hint.sanctions') },
    { id: 'faith', door: 'people', icon: '🕊️', label: t('faith.tab'), hint: t('hub.hint.faith') },
    { id: 'memberReports', door: 'people', icon: '🚩', label: t('admin.tabs.memberReports'), hint: t('hub.hint.memberReports') },
    { id: 'accountDeletions', door: 'people', icon: '🗑️', label: t('admin.tabs.accountDeletions'), hint: t('hub.hint.accountDeletions') },
    { id: 'memberMap', door: 'people', icon: '🗺️', label: t('admin.tabs.memberMap'), hint: t('hub.hint.memberMap') },
    { id: 'locations', door: 'people', icon: '📍', label: t('admin.tabs.locations'), hint: t('hub.hint.locations') },
    { id: 'roleAssignments', door: 'people', icon: '🏷️', label: t('admin.tabs.roleAssignments'), hint: t('hub.hint.roleAssignments') },
    { id: 'myLeaders', door: 'leaders', icon: '📝', label: t('myLeaders.tab'), hint: t('hub.hint.myLeaders') },
    { id: 'leaders', door: 'leaders', icon: '🧭', label: t('admin.tabs.leaders'), hint: t('hub.hint.leaders') },
    { id: 'representatives', door: 'leaders', icon: '🎖️', label: t('repAdmin.tab'), hint: t('hub.hint.representatives') },
    { id: 'instructions', door: 'leaders', icon: '📌', label: t('admin.tabs.instructions'), hint: t('hub.hint.instructions') },
    { id: 'followUps', door: 'leaders', icon: '🤝', label: t('admin.tabs.followUps'), hint: t('hub.hint.followUps') },
    { id: 'leaderRooms', door: 'leaders', icon: '🚪', label: t('admin.tabs.leaderRooms'), hint: t('hub.hint.rooms') },
    { id: 'refReport', door: 'leaders', icon: '📈', label: t('admin.tabs.refReport'), hint: t('hub.hint.refReport') },
    { id: 'areaRepresentationRequests', door: 'leaders', icon: '🙋‍♂️', label: t('admin.tabs.areaRepresentationRequests'), hint: t('hub.hint.areaRequests') },
    { id: 'teachingRota', door: 'teaching', icon: '🗓️', label: t('teachingRota.tab'), hint: t('hub.hint.teachingRota') },
    { id: 'teachingDone', door: 'teaching', icon: '✅', label: t('admin.tabs.teachingDone'), hint: t('hub.hint.teachingDone') },
    { id: 'dailyRecords', door: 'teaching', icon: '📅', label: t('dailyRecords.tab'), hint: t('hub.hint.dailyRecords') },
    { id: 'library', door: 'teaching', icon: '📚', label: t('admin.tabs.library'), hint: t('hub.hint.library') },
    { id: 'assessments', door: 'teaching', icon: '📝', label: t('admin.tabs.assessments'), hint: t('hub.hint.assessments') },
    { id: 'results', door: 'teaching', icon: '🏅', label: t('admin.tabs.results'), hint: t('hub.hint.results') },
    { id: 'devotionals', door: 'teaching', icon: '📖', label: t('admin.tabs.devotionals'), hint: t('hub.hint.devotionals') },
    { id: 'knowledge', door: 'teaching', icon: '💡', label: t('admin.tabs.knowledge'), hint: t('hub.hint.knowledge') },
    { id: 'headquartersPosts', door: 'messages', icon: '📰', label: t('admin.tabs.headquartersPosts'), hint: t('hub.hint.hqPosts') },
    { id: 'alerts', door: 'messages', icon: '🔔', label: t('alerts.title'), hint: t('hub.hint.alerts') },
    { id: 'announcements', door: 'messages', icon: '📢', label: t('admin.tabs.announcements'), hint: t('hub.hint.announcements') },
    { id: 'updates', door: 'messages', icon: '🏠', label: t('admin.tabs.updates'), hint: t('hub.hint.updates') },
    { id: 'broadcastLog', door: 'messages', icon: '📣', label: t('broadcast.tab'), hint: t('hub.hint.broadcastLog') },
    { id: 'celebration', door: 'messages', icon: '🎉', label: t('celebration.tab'), hint: t('hub.hint.celebration') },
    { id: 'prayerRequests', door: 'messages', icon: '🙏', label: t('admin.tabs.prayerRequests'), hint: t('hub.hint.prayerRequests') },
    { id: 'messages', door: 'messages', icon: '✉️', label: t('admin.tabs.messages'), hint: t('hub.hint.messages') },
    { id: 'privateMessages', door: 'messages', icon: '🔒', label: t('admin.tabs.privateMessages'), hint: t('hub.hint.privateMessages') },
    { id: 'communities', door: 'assemblies', icon: '🏛️', label: t('admin.tabs.communities'), hint: t('hub.hint.communities') },
    { id: 'geographicAreas', door: 'assemblies', icon: '🌍', label: t('admin.tabs.geographicAreas'), hint: t('hub.hint.geographicAreas') },
    { id: 'overview', door: 'giving', icon: '📊', label: t('admin.tabs.overview'), hint: t('hub.hint.overview') },
    { id: 'giving', door: 'giving', icon: '💝', label: t('admin.tabs.giving'), hint: t('hub.hint.giving') },
    { id: 'growth', door: 'giving', icon: '📈', label: t('admin.tabs.growth'), hint: t('hub.hint.growth') },
    { id: 'settings', door: 'website', icon: '⚙️', label: t('admin.tabs.settings'), hint: t('hub.hint.settings') },
    { id: 'content', door: 'website', icon: '✏️', label: t('admin.tabs.content'), hint: t('hub.hint.content') },
    { id: 'contentPages', door: 'website', icon: '📄', label: t('admin.tabs.contentPages'), hint: t('hub.hint.contentPages') },
    { id: 'resources', door: 'website', icon: '📁', label: t('admin.tabs.resources'), hint: t('hub.hint.resources') },
    { id: 'account', door: 'website', icon: '👤', label: t('admin.tabs.account'), hint: t('hub.hint.account') },
    { id: 'audit', door: 'website', icon: '🧾', label: t('admin.tabs.audit'), hint: t('hub.hint.audit') },
  ];

  return (
    <PageShell minimal>
      <section className="mx-auto max-w-6xl px-4 py-8">
        <div className="mb-6 flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-brand-900">{t('admin.dashboard_title')}</h1>
            <p className="text-sm text-slate-500">{user?.name}</p>
          </div>
          <div className="flex items-center gap-2">
            <NotificationBell />
            <button onClick={() => logout()} className="btn-secondary">
              {t('admin.logout')}
            </button>
          </div>
        </div>

        <AdminHub
          name={user?.name}
          doors={doors}
          tools={tools.map((x) => (x.id === 'needsMe' ? { ...x, badge: needs.needsMe || undefined } : x.id === 'myLeaders' ? { ...x, badge: needs.lateReports || undefined } : x))}
          needs={[
            { key: 'needsMe', tool: 'needsMe', count: needs.needsMe, label: t('hub.need_needsMe') },
            { key: 'reports', tool: 'myLeaders', count: needs.lateReports, label: t('hub.need_reports') },
          ]}
          storageKey="website"
          topRight={
            <label className="flex items-center gap-2 whitespace-nowrap text-xs text-slate-600">
              <input type="checkbox" checked={includeTestData} onChange={(e) => setIncludeTestData(e.target.checked)} />
              {t('admin.include_test_data')}
            </label>
          }
          renderTool={(id) => (
            <>
            {id === 'overview' && <AdminOnlineNow />}
            {id === 'overview' && <OverviewTab includeTestData={includeTestData} />}
            {id === 'leaders' && <LeadersTab includeTestData={includeTestData} />}
            {id === 'registrations' && <RegistrationsTab includeTestData={includeTestData} />}
            {id === 'settings' && <SettingsTab />}
            {id === 'content' && <ContentTab />}
            {id === 'contentPages' && <ContentPagesTab />}
            {id === 'messages' && <MessagesTab />}
            {id === 'people' && <PeopleTab includeTestData={includeTestData} />}
            {id === 'communities' && <CommunitiesTab />}
            {id === 'devotionals' && <DevotionalsTab />}
            {id === 'assessments' && <AssessmentsTab />}
            {id === 'results' && (
              <div className="space-y-3">
                <h2 className="text-lg font-semibold text-brand-900">{t('admin.results.title')}</h2>
                <p className="text-sm text-slate-600">{t('admin.results.intro')}</p>
                <ExamResults />
              </div>
            )}
            {id === 'library' && <LibraryTab />}
            {id === 'roleAssignments' && <RoleAssignmentsTab />}
            {id === 'giving' && <GivingPanel base="/api/admin/giving" />}
            {id === 'joinedToday' && <JoinedTodayPanel base="/api/admin/joined-today" />}
            {id === 'peopleSex' && <PeopleSexPanel base="/api/admin/people-sex" />}
              {id === 'needsMe' && <NeedsMePanel base="/api/admin/needs-me" />}
            {id === 'instructions' && <InstructionsPanel base="/api/admin/instructions" />}
            {id === 'bulkMembers' && <BulkMembersPanel base="/api/admin/bulk-members" />}
            {id === 'sanctions' && <SanctionsPanel base="/api/admin/sanctions" />}
            {id === 'representatives' && <RepresentativesPanel base="/api/admin/representatives" />}
            {id === 'myLeaders' && <LeadersReportPanel base="/api/admin/weekly-reports" mode="admin" />}
            {id === 'teachingRota' && <TeachingRotaPanel base="/api/admin/teaching-rota" />}
            {id === 'celebration' && <CelebrationPanel base="/api/admin/celebration" />}
            {id === 'broadcastLog' && <BroadcastLogPanel base="/api/admin/broadcast-log" />}
            {id === 'faith' && <FaithJourneysPanel base="/api/admin/faith" />}
            {id === 'leaderRooms' && <LeaderRoomsPanel base="/api/admin/leader-rooms" />}
            {id === 'teachingDone' && <TeachingCompletionPanel base="/api/admin/teaching-completion" />}
            {id === 'refReport' && <LeaderReferralReportPanel base="/api/admin/leader-referral-report" />}
            {id === 'growth' && <GrowthPanel base="/api/admin/growth" />}
            {id === 'dailyRecords' && <DailyRecordsPanel base="/api/admin/daily-records" />}
            {id === 'knowledge' && <KnowledgePanel base="/api/admin/knowledge" />}
            {id === 'geographicAreas' && <GeographicAreasTab />}
            {id === 'areaRepresentationRequests' && <AreaRepresentationRequestsTab />}
            {id === 'followUps' && <FollowUpsTab />}
            {id === 'alerts' && <AlertsPanel />}
            {id === 'announcements' && <AnnouncementsTab />}
            {id === 'headquartersPosts' && <HeadquartersPostsTab />}
            {id === 'prayerRequests' && <PrayerRequests />}
            {id === 'updates' && (
              <div className="space-y-6">
                <AdminLiveControl />
                <UpdatesFeed showComposer={false} />
              </div>
            )}
            {id === 'privateMessages' && <PrivateMessagesTab />}
            {id === 'memberReports' && <ReportsList basePath="/api/admin/member-reports" />}
            {id === 'accountDeletions' && <AccountDeletionsTab />}
            {id === 'signInTrouble' && <SignInTroubleTab />}
            {id === 'resources' && <ResourcesTab />}
            {id === 'locations' && <LocationsTab includeTestData={includeTestData} />}
            {id === 'memberMap' && <MemberMapTab includeTestData={includeTestData} />}
            {id === 'account' && <AccountTab />}
            {id === 'audit' && <AuditTab />}
            </>
          )}
        />
      </section>
    </PageShell>
  );
}
