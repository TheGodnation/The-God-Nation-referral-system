import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api';
import { useStoreApp } from '../../lib/storeApp';

const nf = (n: number, lang: string) => n.toLocaleString(lang.startsWith('fr') ? 'fr-FR' : 'en-GB');

/** The row of three numbers under a member's description: people they brought, their community, their King's Tokens. Each opens its list. */
export function ProfileNumbers({ personId, referredCount, communityCount }: { personId: string; referredCount: number | null; communityCount: number | null }) {
  const { t, i18n } = useTranslation();
  const store = useStoreApp();
  const [tokens, setTokens] = useState<number | null>(null);
  useEffect(() => {
    api
      .get<{ balance: { earned: number; total: number } }>('/api/member/tokens')
      .then((r) => setTokens(store ? r.balance.earned : r.balance.total))
      .catch(() => setTokens(null));
  }, [store]);
  // Same look as the assembly chip above (soft blue, blue border, ›), so it is clear each one opens.
  const cell = 'flex-1 rounded-xl border border-brand-100 bg-brand-50 px-1 py-2.5 text-center no-underline active:bg-brand-100';
  const num = (n: number | null) => (n === null ? '—' : nf(n, i18n.language));
  return (
    <div className="mt-4 flex gap-2" data-testid="profile-numbers">
      <Link to="/member/referrals#people" className={cell} data-testid="referred-link">
        <b className="block text-xl font-extrabold text-brand-900">{num(referredCount)}</b>
        <small className="text-xs font-bold text-brand-700">{t('people.referred_count_label')} <span aria-hidden="true">›</span></small>
      </Link>
      <Link to={`/member/people/${personId}?show=community`} className={cell} data-testid="community-link">
        <b className="block text-xl font-extrabold text-brand-900">{num(communityCount)}</b>
        <small className="text-xs font-bold text-brand-700">{t('people.community_count_label')} <span aria-hidden="true">›</span></small>
      </Link>
      <Link to="/member/tokens" className={cell} data-testid="tokens-link">
        <b className="block text-xl font-extrabold text-brand-900">{num(tokens)}</b>
        <small className="text-xs font-bold text-brand-700">{t(store ? 'storePoints.title' : 'meHome.stat_tokens')} <span aria-hidden="true">›</span></small>
      </Link>
    </div>
  );
}
