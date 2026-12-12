import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '../../i18n';
import { api, ApiError } from '../../lib/api';
import { usePublicSettings } from '../../lib/usePublicSettings';
import { Avatar } from '../Avatar';

// The leader's home, made as simple as ABC (the founder, 12 December 2026): one ring that says how the week is going, "N things to
// do today" and one big Start button. Start shows one person at a time with the message already written (in that person's
// language); the leader taps Send, changes the words, sends it on WhatsApp instead, or taps Later. The instructions waiting for the
// leader come as one more card. The central admin can change the ready messages (Admin > Content > Leader messages).

type Kind = 'welcome' | 'check' | 'hello' | 'noreply' | 'study';

interface PersonCard {
  personId: string;
  name: string;
  whatsapp: string | null;
  language: 'en' | 'fr';
  whatsappConsent?: 'AGREED' | 'NONE' | 'OPTED_OUT';
  assignedAt: string;
  contactDaysThisWeek: number;
  flags: string[];
  conversationId: string | null;
  photoUrl?: string | null;
}

export type TodayTask = { type: 'person'; kind: Kind; person: PersonCard } | { type: 'instructions'; count: number } | { type: 'report' };

/** Most needing first (the server already orders people that way), five at most a day, plus the instructions waiting. */
export function buildTasks(people: PersonCard[], pendingInstructions: number, max = 5, reportDue = false): TodayTask[] {
  const kindOf = (flags: string[]): Kind | null => {
    if (flags.some((f) => f === 'EMERGENCY' || f === 'NEEDS_ATTENTION' || f === 'UNABLE_TO_REACH' || f === 'OVERDUE')) return 'check';
    if (flags.includes('NOT_YET_CONTACTED')) return 'welcome';
    if (flags.includes('NO_REPLY')) return 'noreply';
    if (flags.includes('CONTACT_TWICE_WEEK')) return 'hello';
    if (flags.includes('SCHOOL_SLOW')) return 'study';
    return null;
  };
  const tasks: TodayTask[] = [];
  if (pendingInstructions > 0) tasks.push({ type: 'instructions', count: pendingInstructions });
  for (const p of people) {
    const kind = kindOf(p.flags);
    if (kind && tasks.filter((t) => t.type === 'person').length < max) tasks.push({ type: 'person', kind, person: p });
  }
  // The weekly report, when this week's is still to be sent: the last card.
  if (reportDue) tasks.push({ type: 'report' });
  return tasks;
}

const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;
const capital = (k: Kind) => k.charAt(0).toUpperCase() + k.slice(1);

/** The ready message for this person: the central admin's own wording if set, else the app's, in the person's language. */
export function readyMessage(kind: Kind, person: { name: string; language: 'en' | 'fr' }, leaderName: string, content: Record<string, string>): string {
  const lang = person.language === 'fr' ? 'Fr' : 'En';
  const custom = (content[`leaderMsg${capital(kind)}${lang}`] ?? '').trim();
  const vars = { name: firstName(person.name), leader: leaderName };
  if (custom) return custom.split('{{name}}').join(vars.name).split('{{leader}}').join(vars.leader);
  return i18n.t(`leaderMsg.${kind}`, { ...vars, lng: person.language });
}

function Ring({ done, total }: { done: number; total: number }) {
  const { t } = useTranslation();
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  return (
    <div className="mx-auto flex h-[150px] w-[150px] items-center justify-center rounded-full" style={{ background: `conic-gradient(#16a34a 0 ${pct}%, #e2e8f0 ${pct}% 100%)` }} data-testid="leader-ring" aria-label={t('leaderToday.ring_label', { done, total }) ?? ''}>
      <div className="flex h-[120px] w-[120px] flex-col items-center justify-center rounded-full bg-white">
        <b className="text-[34px] font-black leading-none text-brand-900">
          {done}/{total}
        </b>
        <span className="mt-1 text-center text-[11.5px] font-bold leading-tight text-slate-500">{t('leaderToday.ring_sub')}</span>
      </div>
    </div>
  );
}

/** One card at a time: the person, why, the message ready, Send / Later. */
function TaskRunner({ tasks, leaderName, onOpenInstructions, onOpenReport, onClose }: { tasks: TodayTask[]; leaderName: string; onOpenInstructions: () => void; onOpenReport: () => void; onClose: (sent: number) => void }) {
  const { t } = useTranslation();
  const { content } = usePublicSettings();
  const [index, setIndex] = useState(0);
  const [sent, setSent] = useState(0);
  const [text, setText] = useState('');
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const task = tasks[index] ?? null;

  useEffect(() => {
    setEditing(false);
    setError(null);
    if (task?.type === 'person') setText(readyMessage(task.kind, task.person, leaderName, content ?? {}));
  }, [index, task, leaderName, content]);

  const next = () => setIndex((i) => i + 1);

  async function send(p: PersonCard) {
    const body = text.trim();
    if (!body) return;
    setBusy(true);
    setError(null);
    try {
      const conversationId = p.conversationId ?? (await api.post<{ conversationId: string }>(`/api/leader/my-people/${p.personId}/chat`, {})).conversationId;
      await api.post(`/api/private-messages/conversations/${conversationId}/messages`, { body });
      setSent((n) => n + 1);
      next();
    } catch (err) {
      setError(err instanceof ApiError && err.message ? err.message : t('leaderToday.send_failed'));
    } finally {
      setBusy(false);
    }
  }

  const whatsappLink = (p: PersonCard) => {
    const digits = (p.whatsapp ?? '').replace(/\D/g, '');
    return digits ? `https://wa.me/${digits}?text=${encodeURIComponent(text.trim())}` : null;
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-slate-50" role="dialog" aria-modal="true" aria-label={t('leaderToday.title') ?? ''} data-testid="leader-runner">
      <div className="flex items-center justify-between px-4 pb-1 pt-3">
        <button type="button" onClick={() => onClose(sent)} className="rounded-full px-2 py-1 text-xl text-slate-500" aria-label={t('leaderToday.close') ?? ''} data-testid="runner-close">
          ✕
        </button>
        <b className="text-[15px] text-brand-900">{task ? t('leaderToday.n_of', { n: index + 1, total: tasks.length }) : ''}</b>
        <span className="w-8" />
      </div>
      {task && (
        <div className="flex justify-center gap-1.5 pb-2" aria-hidden="true">
          {tasks.map((_, i) => (
            <i key={i} className={`block h-[7px] rounded-full ${i === index ? 'w-5 bg-brand-700' : i < index ? 'w-[7px] bg-emerald-500' : 'w-[7px] bg-slate-300'}`} />
          ))}
        </div>
      )}
      <div className="mx-auto w-full max-w-md flex-1 overflow-y-auto px-4 pb-6">
        {!task ? (
          <div className="mt-16 text-center" data-testid="runner-done">
            <p className="text-[54px] leading-none">🎉</p>
            <p className="mt-2 text-[22px] font-black text-brand-900">{t('leaderToday.all_done')}</p>
            <p className="text-[14px] text-slate-600">{t('leaderToday.all_done_sub', { count: sent })}</p>
            <button type="button" onClick={() => onClose(sent)} className="mt-5 w-full rounded-2xl bg-brand-700 py-3.5 text-[17px] font-black text-white">
              {t('leaderToday.back_home')}
            </button>
          </div>
        ) : task.type === 'report' ? (
          <div className="mt-4 space-y-3 rounded-[24px] bg-white p-5 text-center shadow-[0_12px_30px_rgba(15,34,96,0.12)]" data-testid="runner-card" data-kind="report">
            <p className="text-[46px] leading-none">📝</p>
            <h3 className="text-[20px] font-black text-brand-900">{t('leaderToday.report_title')}</h3>
            <p className="text-[13.5px] text-slate-600">{t('leaderToday.report_sub')}</p>
            <button type="button" onClick={onOpenReport} className="w-full rounded-2xl bg-brand-700 py-3.5 text-[17px] font-black text-white" data-testid="runner-report">
              {t('leaderToday.write_report')}
            </button>
            <button type="button" onClick={next} className="w-full py-2 text-[14px] font-bold text-slate-500" data-testid="runner-later">
              {t('leaderToday.later')}
            </button>
          </div>
        ) : task.type === 'instructions' ? (
          <div className="mt-4 space-y-3 rounded-[24px] bg-white p-5 text-center shadow-[0_12px_30px_rgba(15,34,96,0.12)]" data-testid="runner-card">
            <p className="text-[46px] leading-none">📌</p>
            <h3 className="text-[20px] font-black text-brand-900">{t('leaderToday.instructions_title', { count: task.count })}</h3>
            <p className="text-[13.5px] text-slate-600">{t('leaderToday.instructions_sub')}</p>
            <button type="button" onClick={onOpenInstructions} className="w-full rounded-2xl bg-brand-700 py-3.5 text-[17px] font-black text-white" data-testid="runner-read">
              {t('leaderToday.read')}
            </button>
            <button type="button" onClick={next} className="w-full py-2 text-[14px] font-bold text-slate-500" data-testid="runner-later">
              {t('leaderToday.later')}
            </button>
          </div>
        ) : (
          <div className="mt-2 space-y-3 rounded-[24px] bg-white p-5 shadow-[0_12px_30px_rgba(15,34,96,0.12)]" data-testid="runner-card" data-kind={task.kind}>
            <div className="flex flex-col items-center text-center">
              <Avatar name={task.person.name} photoUrl={task.person.photoUrl ?? null} size={64} />
              <h3 className="mt-2 text-[20px] font-black text-brand-900">{t(`leaderToday.title_${task.kind}`, { name: firstName(task.person.name) })}</h3>
              <p className="text-[12.5px] text-slate-500">{t(`leaderToday.why_${task.kind}`)}</p>
            </div>
            {editing ? (
              <textarea value={text} onChange={(e) => setText(e.target.value)} rows={5} className="w-full rounded-2xl border border-slate-300 px-3 py-2.5 text-[14.5px] leading-relaxed" data-testid="runner-text" />
            ) : (
              <p className="whitespace-pre-line rounded-[16px_16px_16px_4px] bg-emerald-50 px-3.5 py-3 text-[14.5px] leading-relaxed text-emerald-950" data-testid="runner-message">
                {text}
              </p>
            )}
            {!editing && (
              <button type="button" onClick={() => setEditing(true)} className="block w-full text-right text-[12.5px] font-extrabold text-brand-700" data-testid="runner-edit">
                ✏️ {t('leaderToday.change_words')}
              </button>
            )}
            {error && <p role="alert" className="text-center text-sm text-red-700">{error}</p>}
            <div className="flex gap-2">
              <button type="button" onClick={() => void send(task.person)} disabled={busy || !text.trim()} className="flex-1 rounded-2xl bg-emerald-600 py-3.5 text-[18px] font-black text-white disabled:opacity-60" data-testid="runner-send">
                {busy ? t('leaderToday.sending') : t('leaderToday.send')}
              </button>
              <button type="button" onClick={next} className="w-24 rounded-2xl py-3.5 text-[15px] font-bold text-slate-500" data-testid="runner-later">
                {t('leaderToday.later')}
              </button>
            </div>
            {task.person.whatsappConsent !== 'OPTED_OUT' && whatsappLink(task.person) && (
              <a href={whatsappLink(task.person)!} target="_blank" rel="noopener noreferrer" className="block text-center text-[13px] font-bold text-emerald-700 underline" data-testid="runner-whatsapp">
                🟢 {t('leaderToday.on_whatsapp')}
              </a>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** The ring, "N things to do today", Start, and the three main doors. */
export function LeaderToday({ leaderName, pendingInstructions, representative = false, onOpenSection }: { leaderName: string; pendingInstructions: number; representative?: boolean; onOpenSection: (key: string) => void }) {
  const { t } = useTranslation();
  const [people, setPeople] = useState<PersonCard[] | null>(null);
  // The cards are fixed when Start is tapped, so nothing moves under the leader's finger while they work through them.
  const [running, setRunning] = useState<TodayTask[] | null>(null);
  const load = useCallback(() => {
    api
      .get<{ items: PersonCard[] }>('/api/leader/my-people')
      .then((r) => setPeople(r.items ?? []))
      .catch(() => setPeople([]));
  }, []);
  useEffect(load, [load]);
  // This week's report still to send (shown as the last card of Start).
  const [reportDue, setReportDue] = useState(false);
  useEffect(() => {
    api
      .get<{ report: unknown; canEdit: boolean }>('/api/member/weekly-report/current')
      .then((r) => setReportDue(!r.report && r.canEdit))
      .catch(() => setReportDue(false));
  }, []);

  const list = people ?? [];
  const tasks = buildTasks(list, pendingInstructions, 5, reportDue);
  const reached = list.filter((p) => p.contactDaysThisWeek > 0).length;
  const minutes = Math.max(1, tasks.length * 2);

  return (
    <section className="space-y-4" data-testid="leader-today">
      {people && list.length > 0 && <Ring done={reached} total={list.length} />}
      <div className="text-center">
        <p className="text-[21px] font-black text-brand-900" data-testid="leader-today-count">
          {tasks.length > 0 ? t('leaderToday.things', { count: tasks.length }) : people ? t('leaderToday.nothing') : '…'}
        </p>
        {tasks.length > 0 && <p className="text-[13px] text-slate-500">{t('leaderToday.minutes', { count: minutes })}</p>}
      </div>
      {tasks.length > 0 && (
        <button type="button" onClick={() => setRunning(tasks)} className="block w-full rounded-[18px] bg-gradient-to-b from-brand-500 to-brand-700 py-4 text-center text-[19px] font-black text-white shadow-[0_8px_20px_rgba(28,63,160,0.3)]" data-testid="leader-start">
          ▶ {t('leaderToday.start')}
          <small className="block text-[12px] font-bold opacity-80">{t('leaderToday.one_at_a_time')}</small>
        </button>
      )}
      <div className={`grid gap-2 ${representative ? 'grid-cols-2' : 'grid-cols-3'}`}>
        {(
          [
            ['👥', 'people', t('leaderToday.door_people')],
            ['✉️', 'messages', t('leaderToday.door_messages')],
            ...(representative ? ([['⭕', 'repLeaders', t('leaderToday.door_my_leaders')]] as const) : []),
            ['🆘', 'together', t('leaderToday.door_help')],
          ] as const
        ).map(([icon, key, label]) => (
          <button key={key} type="button" onClick={() => onOpenSection(key)} className="rounded-2xl bg-white px-1 py-3 text-center text-[12.5px] font-extrabold text-brand-900 shadow-[0_4px_12px_rgba(15,34,96,0.06)]" data-testid={`leader-door-${key}`}>
            <b className="block text-[24px] leading-tight">{icon}</b>
            {label}
          </button>
        ))}
      </div>
      {running && (
        <TaskRunner
          tasks={running}
          leaderName={leaderName}
          onOpenInstructions={() => {
            setRunning(null);
            onOpenSection('instructions');
          }}
          onOpenReport={() => {
            setRunning(null);
            onOpenSection('weeklyReport');
          }}
          onClose={() => {
            setRunning(null);
            load();
          }}
        />
      )}
    </section>
  );
}
