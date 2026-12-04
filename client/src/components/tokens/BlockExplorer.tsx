import { useTranslation } from 'react-i18next';

export interface Rates {
  dailyEarly: number;
  dailyNormal: number;
  exam: number;
  teacher?: number;
}
export interface Protocol {
  block: number | null;
  genesis: string;
  blocksPerHalving: number;
  halvings: number;
  blockInEra: number | null;
  rates: Rates;
  memberCeiling: number;
  nextHalving: { block: number; on: string; rates: Rates } | null;
  maxSupply: number;
  memberPercent: number;
  lastBlock: number;
  endsOn: string;
  mined: number;
  minedThisBlock: number;
}
export interface ChainView {
  sealed: number;
  intact: boolean;
  brokenAt: number | null;
  recent: { number: number; day: string; entries: number; total: number; hash: string; prevHash: string; bitcoin?: 'NONE' | 'PENDING' | 'CONFIRMED'; bitcoinHeight?: number | null }[];
  nextSeal: { block: number; on: string } | null;
  inBitcoin?: number;
}
export interface AllocationRow {
  reason: 'FOUNDATION_SHARE' | 'KEEPER_POOL_SHARE' | 'FOUNDER_SHARE' | 'TEAM_SHARE' | 'PARTNERS_SHARE' | 'ECOSYSTEM_SHARE' | 'LIQUIDITY_SHARE';
  side: 'community' | 'project';
  percent: number;
  total: number;
  lock: 'RELEASE' | 'KEEPER' | 'LISTING' | null;
  locked: number;
  firstUnlock: string | null;
}
export interface Allocations {
  members: number;
  rows: AllocationRow[];
}
export interface EraRow {
  era: number;
  fromBlock: number;
  toBlock: number;
  from: string;
  to: string;
  dailyEarly: number;
  dailyNormal: number;
  exam: number;
  memberCeiling: number;
}

// "Block Explorer": where the King's Token protocol stands today (Proof of Faithfulness). Today's block and how far it is to
// the next halving, what one correct answer earns now and after the halving, the tokens mined out of 1 billion, how it works,
// and the halving schedule.
export function BlockExplorer({ protocol, schedule, chain, allocations }: { protocol: Protocol; schedule: EraRow[]; chain?: ChainView; allocations?: Allocations }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language.startsWith('fr') ? 'fr-FR' : 'en-GB';
  const nf = (n: number, digits = 6) => n.toLocaleString(locale, { maximumFractionDigits: digits });
  const day = (iso: string) => new Date(iso).toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  const year = (iso: string) => new Date(iso).getUTCFullYear();
  const eraProgress = protocol.blockInEra ? Math.min(100, (protocol.blockInEra / protocol.blocksPerHalving) * 100) : 0;
  const minedProgress = Math.min(100, (protocol.mined / protocol.maxSupply) * 100);

  return (
    <section className="space-y-3" data-testid="block-explorer">
      <div className="overflow-hidden rounded-2xl bg-gradient-to-br from-brand-900 via-brand-800 to-slate-900 p-4 text-white shadow-md">
        <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-gold-400">{t('tokens.explorer_kicker')}</p>
        <div className="mt-1 flex flex-wrap items-end justify-between gap-2">
          <h2 className="text-lg font-extrabold">{t('tokens.explorer_title')}</h2>
          {protocol.block !== null && (
            <span className="rounded-full bg-white/10 px-3 py-1 font-mono text-sm font-bold tracking-wider text-gold-400" data-testid="explorer-block">
              #{protocol.block.toLocaleString(locale)}
            </span>
          )}
        </div>
        {protocol.block !== null && protocol.blockInEra !== null ? (
          <div className="mt-3 space-y-1">
            <div className="h-2 overflow-hidden rounded-full bg-white/15" aria-hidden="true">
              <div className="h-full rounded-full bg-gradient-to-r from-gold-400 to-amber-300" style={{ width: `${Math.max(eraProgress, 1)}%` }} />
            </div>
            <p className="text-xs text-brand-100">{t('tokens.block_progress', { inEra: protocol.blockInEra.toLocaleString(locale), per: protocol.blocksPerHalving.toLocaleString(locale) })}</p>
          </div>
        ) : (
          <p className="mt-2 text-sm text-brand-100">{t('tokens.block_before', { date: day(protocol.genesis) })}</p>
        )}

        <div className="mt-4 grid gap-2 sm:grid-cols-2">
          <div className="rounded-xl bg-white/10 p-3" data-testid="explorer-daily">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-brand-100">{t('tokens.reward_daily')}</p>
            <p className="mt-0.5 text-xl font-extrabold text-white">{t('tokens.reward_daily_value', { early: nf(protocol.rates.dailyEarly), normal: nf(protocol.rates.dailyNormal) })}</p>
            <p className="text-[11px] text-brand-100">{t('tokens.reward_daily_note')}</p>
          </div>
          <div className="rounded-xl bg-white/10 p-3" data-testid="explorer-exam">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-brand-100">{t('tokens.reward_exam')}</p>
            <p className="mt-0.5 text-xl font-extrabold text-white">{nf(protocol.rates.exam)}</p>
            <p className="text-[11px] text-brand-100">{t('tokens.per_correct')}</p>
          </div>
          {protocol.rates.teacher !== undefined && (
            <div className="rounded-xl bg-white/10 p-3 sm:col-span-2" data-testid="explorer-teacher">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-brand-100">{t('tokens.reward_teacher')}</p>
              <p className="mt-0.5 text-xl font-extrabold text-white">{nf(protocol.rates.teacher)}</p>
              <p className="text-[11px] text-brand-100">{t('tokens.per_teaching')}</p>
            </div>
          )}
        </div>

        <div className="mt-3 rounded-xl border border-gold-400/40 bg-gold-400/10 p-3" data-testid="explorer-halving">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-gold-400">{t('tokens.next_halving_title')}</p>
          {protocol.nextHalving ? (
            <>
              <p className="mt-0.5 font-bold">{t('tokens.next_halving_line', { block: protocol.nextHalving.block.toLocaleString(locale), date: day(protocol.nextHalving.on) })}</p>
              <p className="text-xs text-brand-100">{t('tokens.next_halving_after', { early: nf(protocol.nextHalving.rates.dailyEarly), normal: nf(protocol.nextHalving.rates.dailyNormal), exam: nf(protocol.nextHalving.rates.exam) })}</p>
            </>
          ) : (
            <p className="mt-0.5 font-bold">{t('tokens.mining_ended')}</p>
          )}
        </div>

        <div className="mt-3 space-y-1" data-testid="explorer-mined">
          <div className="flex items-baseline justify-between gap-2 text-xs">
            <span className="font-semibold uppercase tracking-wider text-brand-100">{t('tokens.mined_title')}</span>
            <span className="font-mono text-white">{t('tokens.mined_of', { mined: nf(protocol.mined, 2), max: nf(protocol.maxSupply, 0) })}</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-white/15" aria-hidden="true">
            <div className="h-full rounded-full bg-emerald-400" style={{ width: `${Math.max(minedProgress, 0.5)}%` }} />
          </div>
          {protocol.block !== null && (
            <p className="text-[11px] text-brand-100">{t('tokens.this_block', { given: nf(protocol.minedThisBlock, 2), ceiling: nf(protocol.memberCeiling, 0) })}</p>
          )}
        </div>
      </div>

      <div className="card space-y-2" data-testid="explorer-how">
        <h3 className="font-semibold text-brand-900">{t('tokens.how_title')}</h3>
        <ul className="space-y-1.5 text-sm text-slate-700">
          <li className="flex gap-2"><span aria-hidden="true">⛓️</span><span>{t('tokens.how_blocks')}</span></li>
          <li className="flex gap-2"><span aria-hidden="true">⚖️</span><span>{t('tokens.how_fair')}</span></li>
          <li className="flex gap-2"><span aria-hidden="true">🔒</span><span>{t('tokens.how_ceiling')}</span></li>
          <li className="flex gap-2"><span aria-hidden="true">🏛️</span><span>{t('tokens.how_treasury')}</span></li>
          <li className="flex gap-2"><span aria-hidden="true">⏳</span><span>{t('tokens.how_end', { year: year(protocol.endsOn) })}</span></li>
        </ul>
        <h3 className="pt-2 font-semibold text-brand-900">{t('tokens.schedule_title')}</h3>
        <ul className="text-sm text-slate-700" data-testid="explorer-schedule">
          {schedule.map((r) => {
            const current = protocol.halvings === r.era - 1 && protocol.block !== null;
            return (
              <li key={r.era} className={`flex flex-wrap justify-between gap-x-3 border-t border-slate-100 py-1.5 ${current ? 'font-semibold text-brand-900' : ''}`}>
                <span>{current ? '▸ ' : ''}{t('tokens.schedule_era', { era: r.era, from: year(r.from), to: year(r.to) })}</span>
                <span>{t('tokens.schedule_row', { early: nf(r.dailyEarly), normal: nf(r.dailyNormal), exam: nf(r.exam) })}</span>
              </li>
            );
          })}
        </ul>
        <p className="text-xs text-slate-500">{t('tokens.schedule_more', { year: year(protocol.endsOn) })}</p>
      </div>

      {allocations && (
        <div className="card space-y-2" data-testid="explorer-allocations">
          <h3 className="font-semibold text-brand-900">🥧 {t('tokens.alloc_title')}</h3>
          <p className="text-sm text-slate-700">{t('tokens.alloc_intro')}</p>
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-950" data-testid="alloc-release">⚖️ {t('tokens.alloc_release')}</p>
          {(['community', 'project'] as const).map((side) => (
            <div key={side} className="rounded-lg border border-slate-100">
              <p className="bg-slate-50 px-3 py-1.5 text-xs font-bold uppercase tracking-wider text-brand-900">{t(`tokens.alloc_${side}`)}</p>
              <ul className="divide-y divide-slate-100 text-sm">
                {side === 'community' && (
                  <li className="flex flex-wrap justify-between gap-x-3 px-3 py-1.5" data-testid="alloc-members">
                    <span className="font-medium text-slate-800">{t('tokens.alloc_members')} · 49</span>
                    <span className="font-mono text-slate-700">{nf(allocations.members, 2)}</span>
                    <span className="w-full text-xs text-slate-500">{t('tokens.lock_free')}</span>
                  </li>
                )}
                {allocations.rows.filter((r) => r.side === side).map((r) => (
                  <li key={r.reason} className="flex flex-wrap justify-between gap-x-3 px-3 py-1.5" data-testid={`alloc-${r.reason}`}>
                    <span className="font-medium text-slate-800">{t(`tokens.alloc_${r.reason}`)} · {r.percent}</span>
                    <span className="font-mono text-slate-700">{nf(r.total, 2)}</span>
                    <span className="w-full text-xs text-slate-500">
                      {r.lock === 'RELEASE'
                        ? t('tokens.lock_release', { date: day('2030-12-01T00:00:00Z') })
                        : r.lock === 'LISTING'
                        ? t('tokens.lock_listing')
                        : r.lock === 'KEEPER'
                          ? t('tokens.lock_keeper', { date: day('2028-12-01T00:00:00Z') })
                          : t('tokens.lock_free')}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}

      {chain && (
        <div className="card space-y-2" data-testid="explorer-seals">
          <h3 className="font-semibold text-brand-900">🔏 {t('tokens.seal_title')}</h3>
          <p className="text-sm text-slate-700">{t('tokens.seal_explain')}</p>
          <p className="text-sm text-slate-700" data-testid="seal-public">⛓️ {t('tokens.seal_public')}</p>
          {chain.sealed === 0 ? null : chain.intact ? (
            <p className="rounded-lg bg-green-50 px-3 py-2 text-sm font-semibold text-green-900" data-testid="seal-intact">✓ {t('tokens.seal_intact', { count: chain.sealed })}</p>
          ) : (
            <p className="rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-800" data-testid="seal-broken">⚠️ {t('tokens.seal_broken', { block: chain.brokenAt })}</p>
          )}
          {chain.nextSeal && <p className="text-xs text-slate-600" data-testid="seal-next">{t('tokens.seal_next', { block: chain.nextSeal.block.toLocaleString(locale), date: day(chain.nextSeal.on) })}</p>}
          {chain.recent.length > 0 && (
            <ul className="text-sm text-slate-700" data-testid="seal-recent">
              {chain.recent.map((b) => (
                <li key={b.number} className="border-t border-slate-100 py-1.5">
                  <div className="flex flex-wrap justify-between gap-x-3">
                    <span className="font-semibold">#{b.number.toLocaleString(locale)} · {day(b.day)}</span>
                    <span>{t('tokens.seal_tokens', { total: nf(b.total, 2), count: b.entries })}</span>
                  </div>
                  <p className="font-mono text-[11px] text-slate-500">{t('tokens.seal_code')}: {b.hash.slice(0, 16)}… · {t('tokens.seal_prev')}: {b.prevHash.slice(0, 8)}…</p>
                  {b.bitcoin === 'CONFIRMED' ? (
                    <p className="text-xs font-semibold text-emerald-700" data-testid={`seal-bitcoin-${b.number}`}>⛓️ {t('tokens.seal_bitcoin_confirmed', { height: (b.bitcoinHeight ?? 0).toLocaleString(locale) })}</p>
                  ) : b.bitcoin === 'PENDING' ? (
                    <p className="text-xs text-amber-700" data-testid={`seal-bitcoin-${b.number}`}>⏳ {t('tokens.seal_bitcoin_pending')}</p>
                  ) : null}
                  {b.bitcoin && b.bitcoin !== 'NONE' && (
                    <p className="text-xs">
                      <a href={`/api/member/tokens/blocks/${b.number}/seal.txt`} className="text-brand-700 underline" download>{t('tokens.seal_file')}</a>
                      {' · '}
                      <a href={`/api/member/tokens/blocks/${b.number}/seal.txt.ots`} className="text-brand-700 underline" download>{t('tokens.seal_proof')}</a>
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
