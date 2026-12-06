import { useEffect, useState } from 'react';
import { api } from './api';

// Today's King's Token amounts (they halve every 4 years), for screens that name one (the Learn page's "each book earns...").
export interface TokenRates {
  dailyEarly: number;
  dailyNormal: number;
  exam: number;
  teacher: number;
  gathering: number;
  invite: number;
  book: number;
}

const FALLBACK: TokenRates = { dailyEarly: 10, dailyNormal: 5, exam: 5, teacher: 200, gathering: 200, invite: 400, book: 200 };

export function useTokenRates(): TokenRates {
  const [rates, setRates] = useState<TokenRates>(FALLBACK);
  useEffect(() => {
    let alive = true;
    api
      .get<{ rates?: TokenRates }>('/api/token-rules')
      .then((r) => alive && r?.rates && setRates({ ...FALLBACK, ...r.rates }))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  return rates;
}
