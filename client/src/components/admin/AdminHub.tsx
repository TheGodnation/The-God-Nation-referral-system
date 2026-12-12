import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';

// The central admin's tools behind a few doors (decided by the central admin on 12 December 2026): first what waits for him, then
// today's gathering, then six doors, each a short list where every tool has a picture and one line saying what it is for. A search
// finds any tool by its name, and the last tools used are kept at hand. The same hub serves the app (his profile) and the website.

export interface HubDoor {
  id: string;
  icon: string;
  label: string;
}

export interface HubTool {
  id: string;
  door: string;
  icon: string;
  label: string;
  hint?: string;
  /** Something waiting in this tool (a red number). */
  badge?: number;
  /** A tool that is its own page: opened by a link instead of inside the hub. */
  to?: string;
}

export interface HubNeed {
  key: string;
  tool: string;
  count: number;
  label: string;
}

type View = { door: string | null; tool: string | null };

const RECENT_MAX = 3;

function readRecent(key: string): string[] {
  try {
    const raw = window.localStorage.getItem(key);
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string').slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

function writeRecent(key: string, list: string[]) {
  try {
    window.localStorage.setItem(key, JSON.stringify(list.slice(0, RECENT_MAX)));
  } catch {
    // Private window or storage blocked: the list simply is not kept.
  }
}

function greetingKey(now = new Date()): string {
  const h = now.getHours();
  return h < 12 ? 'hub.hello_morning' : h < 17 ? 'hub.hello_afternoon' : 'hub.hello_evening';
}

export function AdminHub({
  name,
  doors,
  tools,
  needs,
  today,
  storageKey,
  initialTool,
  topRight,
  renderTool,
}: {
  name?: string | null;
  doors: HubDoor[];
  tools: HubTool[];
  needs: HubNeed[];
  today?: ReactNode;
  storageKey: string;
  initialTool?: string | null;
  /** A small control shown on every screen of the hub (the website's "include test data"). */
  topRight?: ReactNode;
  renderTool: (id: string) => ReactNode;
}) {
  const { t } = useTranslation();
  const byId = useMemo(() => new Map(tools.map((x) => [x.id, x])), [tools]);
  const recentKey = `admin-hub-recent:${storageKey}`;
  const [view, setView] = useState<View>(() => {
    const start = initialTool ? tools.find((x) => x.id === initialTool && !x.to) : undefined;
    return start ? { door: start.door, tool: start.id } : { door: null, tool: null };
  });
  const [query, setQuery] = useState('');
  const [recent, setRecent] = useState<string[]>(() => readRecent(recentKey));

  // Each new screen starts at its top (not in the test browser, which has no scrolling).
  useEffect(() => {
    if (navigator.userAgent.includes('jsdom')) return;
    window.scrollTo({ top: 0 });
  }, [view.door, view.tool]);

  const openTool = (id: string) => {
    const tool = byId.get(id);
    if (!tool) return;
    const next = [id, ...recent.filter((r) => r !== id)].slice(0, RECENT_MAX);
    setRecent(next);
    writeRecent(recentKey, next);
    if (tool.to) return;
    setQuery('');
    setView({ door: tool.door, tool: id });
  };

  const doorLabel = (id: string | null) => doors.find((d) => d.id === id)?.label ?? t('hub.back');
  const doorTools = (id: string) => tools.filter((x) => x.door === id);
  const doorBadge = (id: string) => doorTools(id).reduce((n, x) => n + (x.badge ?? 0), 0);

  const toolRow = (tool: HubTool) => {
    const inner = (
      <>
        <span className="flex h-10 w-10 flex-none items-center justify-center rounded-xl bg-brand-50 text-[20px]" aria-hidden="true">
          {tool.icon}
        </span>
        <span className="min-w-0 flex-1">
          <b className="block text-[14.5px] text-brand-900">{tool.label}</b>
          {tool.hint && <small className="block text-[12px] leading-snug text-slate-500">{tool.hint}</small>}
        </span>
        {tool.badge ? (
          <span className="rounded-full bg-red-600 px-2 py-0.5 text-[11px] font-extrabold text-white">{tool.badge}</span>
        ) : (
          <span className="text-lg text-slate-400" aria-hidden="true">›</span>
        )}
      </>
    );
    const cls = 'flex w-full items-center gap-3 border-b border-slate-100 px-3.5 py-3 text-left no-underline last:border-b-0';
    return tool.to ? (
      <Link key={tool.id} to={tool.to} className={cls} onClick={() => openTool(tool.id)} data-testid={`hub-tool-${tool.id}`}>
        {inner}
      </Link>
    ) : (
      <button key={tool.id} type="button" className={cls} onClick={() => openTool(tool.id)} data-testid={`hub-tool-${tool.id}`}>
        {inner}
      </button>
    );
  };
  const list = (items: HubTool[]) => (
    <div className="overflow-hidden rounded-[18px] border border-slate-200 bg-white shadow-[0_5px_14px_rgba(15,34,96,0.07)]">{items.map(toolRow)}</div>
  );
  const kicker = (text: string) => <h3 className="mb-2 mt-5 text-[11px] font-extrabold uppercase tracking-[0.12em] text-amber-700">{text}</h3>;
  const chip = (key: string, label: string, onClick: () => void) => (
    <button key={key} type="button" onClick={onClick} className="rounded-full border border-slate-300 bg-white px-3 py-1.5 text-[12.5px] font-bold text-brand-900">
      {label}
    </button>
  );

  // ---- A tool opened ----
  if (view.tool) {
    const tool = byId.get(view.tool);
    return (
      <div data-testid="admin-hub" data-view="tool">
        <div className="mb-3 flex items-center justify-between gap-2">
          <button type="button" className="text-sm font-bold text-brand-700" onClick={() => setView({ door: view.door, tool: null })} data-testid="hub-back">
            ‹ {doorLabel(view.door)}
          </button>
          {topRight}
        </div>
        {tool && (
          <h2 className="mb-3 font-serif text-[21px] font-bold text-brand-900">
            <span aria-hidden="true">{tool.icon}</span> {tool.label}
          </h2>
        )}
        {renderTool(view.tool)}
      </div>
    );
  }

  // ---- A door opened ----
  if (view.door) {
    const door = doors.find((d) => d.id === view.door);
    return (
      <div data-testid="admin-hub" data-view="door">
        <div className="mb-3 flex items-center justify-between gap-2">
          <button type="button" className="text-sm font-bold text-brand-700" onClick={() => setView({ door: null, tool: null })} data-testid="hub-back">
            ‹ {t('hub.back')}
          </button>
          {topRight}
        </div>
        <h2 className="mb-3 font-serif text-[22px] font-bold text-brand-900">
          <span aria-hidden="true">{door?.icon}</span> {door?.label}
        </h2>
        {list(doorTools(view.door))}
        {kicker(t('hub.other_doors'))}
        <div className="flex flex-wrap gap-1.5">
          {doors.filter((d) => d.id !== view.door).map((d) => chip(d.id, `${d.icon} ${d.label}`, () => setView({ door: d.id, tool: null })))}
        </div>
      </div>
    );
  }

  // ---- Home ----
  const q = query.trim().toLowerCase();
  const found = q ? tools.filter((x) => `${x.label} ${x.hint ?? ''}`.toLowerCase().includes(q)) : [];
  const waiting = needs.filter((n) => n.count > 0);
  return (
    <div data-testid="admin-hub" data-view="home">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="font-serif text-[21px] font-bold text-brand-900">
            {t(greetingKey())}
            {name ? `, ${name}` : ''}
          </h2>
          <p className="text-[13px] text-slate-500">{t('hub.sub')}</p>
        </div>
        {topRight}
      </div>
      <input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={t('hub.search') ?? ''}
        aria-label={t('hub.search') ?? ''}
        className="mt-3 w-full rounded-[14px] border border-slate-300 bg-white px-3.5 py-3 text-[14px]"
        data-testid="hub-search"
      />
      {q ? (
        <div className="mt-3">{found.length ? list(found) : <p className="text-sm text-slate-500">{t('hub.no_match')}</p>}</div>
      ) : (
        <>
          {kicker(t('hub.needs'))}
          {waiting.length ? (
            <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1" data-testid="hub-needs">
              {waiting.map((n) => (
                <button
                  key={n.key}
                  type="button"
                  onClick={() => openTool(n.tool)}
                  className="w-[116px] flex-none rounded-2xl border border-amber-200 bg-white p-2.5 text-left shadow-[0_4px_12px_rgba(15,34,96,0.06)]"
                  data-testid={`hub-need-${n.key}`}
                >
                  <b className="block text-[24px] leading-tight text-red-700">{n.count}</b>
                  <span className="block text-[12px] font-bold leading-tight text-brand-900">{n.label}</span>
                </button>
              ))}
            </div>
          ) : (
            <p className="text-sm text-slate-500" data-testid="hub-nothing">{t('hub.nothing')}</p>
          )}
          {today && (
            <>
              {kicker(t('hub.today'))}
              {today}
            </>
          )}
          {kicker(t('hub.tools'))}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3" data-testid="hub-doors">
            {doors.map((d) => {
              const badge = doorBadge(d.id);
              const names = doorTools(d.id).map((x) => x.label);
              return (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => setView({ door: d.id, tool: null })}
                  className="relative rounded-[18px] border border-slate-200 bg-white p-3 text-left shadow-[0_5px_14px_rgba(15,34,96,0.07)]"
                  data-testid={`hub-door-${d.id}`}
                >
                  {badge > 0 && <span className="absolute right-2.5 top-2.5 rounded-full bg-red-600 px-2 py-0.5 text-[11px] font-extrabold text-white">{badge}</span>}
                  <span className="block text-[26px]" aria-hidden="true">{d.icon}</span>
                  <b className="mt-1 block text-[15px] text-brand-900">{d.label}</b>
                  <small className="mt-0.5 block text-[11.5px] leading-snug text-slate-500">
                    {names.slice(0, 3).join(', ')}
                    {names.length > 3 ? '…' : ''}
                  </small>
                </button>
              );
            })}
          </div>
          {recent.some((id) => byId.has(id)) && (
            <>
              {kicker(t('hub.recent'))}
              <div className="flex flex-wrap gap-1.5" data-testid="hub-recent">
                {recent
                  .map((id) => byId.get(id))
                  .filter((x): x is HubTool => Boolean(x))
                  .map((x) =>
                    x.to ? (
                      <Link key={x.id} to={x.to} className="rounded-full border border-slate-300 bg-white px-3 py-1.5 text-[12.5px] font-bold text-brand-900 no-underline">
                        {x.icon} {x.label}
                      </Link>
                    ) : (
                      chip(x.id, `${x.icon} ${x.label}`, () => openTool(x.id))
                    ),
                  )}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
