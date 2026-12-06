import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { MemberTokensPage } from '../pages/MemberTokensPage';
import { MemberClinicPage } from '../pages/MemberClinicPage';
import { TokensCard } from '../components/admin/TokensCard';
import { PayBookPanel } from '../components/learn/TrainingPayments';

// King's Tokens: the member's balance page, the tokens shown in the Dominion
// Clinic results, and the central admin's "Start counting" card.
const calls: { url: string; method: string; body: any }[] = [];
function mockFetch(handlers: Record<string, (init?: RequestInit) => unknown>) {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(init.body as string) : undefined });
      const key = Object.keys(handlers).sort((a, b) => b.length - a.length).find((k) => url.includes(k));
      return Promise.resolve({ ok: Boolean(key), status: key ? 200 : 404, headers: { get: () => 'application/json' }, json: async () => (key ? handlers[key](init) : {}) });
    }),
  );
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  calls.length = 0;
});

const schedule = [
  { era: 1, fromBlock: 1, toBlock: 1461, from: '2026-12-01T00:00:00.000Z', to: '2030-11-30T00:00:00.000Z', dailyEarly: 2, dailyNormal: 1, exam: 1, memberCeiling: 239561.943873 },
  { era: 2, fromBlock: 1462, toBlock: 2922, from: '2030-12-01T00:00:00.000Z', to: '2034-11-30T00:00:00.000Z', dailyEarly: 1, dailyNormal: 0.5, exam: 0.5, memberCeiling: 119780.971936 },
];
const protocol = {
  block: 2,
  genesis: '2026-12-01T00:00:00.000Z',
  blocksPerHalving: 1461,
  halvings: 0,
  blockInEra: 2,
  rates: { dailyEarly: 2, dailyNormal: 1, exam: 1, teacher: 25 },
  memberCeiling: 239561.943873,
  nextHalving: { block: 1462, on: '2030-12-01T00:00:00.000Z', rates: { dailyEarly: 1, dailyNormal: 0.5, exam: 0.5 } },
  maxSupply: 1_000_000_000,
  memberPercent: 70,
  lastBlock: 30681,
  endsOn: '2110-11-30T00:00:00.000Z',
  mined: 1430,
  minedThisBlock: 120,
};
const started = {
  started: true,
  startsAt: '2026-11-15T00:00:00Z',
  usable: false,
  balance: { earned: 7, bought: 0, total: 7 },
  foundation: { total: 3 },
  clinicRate: 1,
  nextHalving: { at: '2030-12-01T00:00:00.000Z', rate: 0.5 },
  protocol,
  schedule,
  history: [
    { id: 'h1', at: '2026-11-20T10:00:00Z', reason: 'CLINIC_EXAM', kind: 'EARNED', amount: 7, correctAnswers: 7, ratePerAnswer: 1, examNumber: 1, monthTitleEn: 'November', monthTitleFr: 'Novembre' },
  ],
};

describe('MemberTokensPage in the Play Store version', () => {
  afterEach(() => sessionStorage.removeItem('godnation:store-app'));

  it('is "Study points": a reward for studying, with nothing about paying, using, halving, burning or the foundation', async () => {
    sessionStorage.setItem('godnation:store-app', '1');
    const withSpend = {
      ...started,
      usable: true,
      spend: { enabled: true, valueFcfa: 1, maxPercent: 30 },
      balance: { earned: 56, bought: 4, total: 60 },
      history: [
        ...started.history,
        { id: 'h2', at: '2026-11-21T10:00:00Z', reason: 'SPEND_HOLD', kind: 'EARNED', amount: -10, correctAnswers: null, ratePerAnswer: null, examNumber: null, monthTitleEn: null, monthTitleFr: null, bookNumber: 3 },
        { id: 'h3', at: '2026-11-22T10:00:00Z', reason: 'FOUNDATION_SHARE', kind: 'EARNED', amount: 24, correctAnswers: null, ratePerAnswer: null, examNumber: null, monthTitleEn: null, monthTitleFr: null, bookNumber: null },
      ],
    };
    mockFetch({ '/api/member/tokens': () => withSpend });
    render(<MemoryRouter><MemberTokensPage /></MemoryRouter>);
    const balance = await screen.findByTestId('tokens-balance');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Study points');
    expect(balance).toHaveTextContent('56');
    expect(screen.getByText(/a reward for studying and have no cash value/)).toBeInTheDocument();
    expect(screen.getByTestId('tokens-rate')).toHaveTextContent('Each correct answer in a Dominion Clinic exam or a teaching quiz earns 1 point.');
    expect(screen.getByTestId('tokens-history')).toHaveTextContent('Dominion Clinic, exam 1 (November): 7 correct × 1');
    // Nothing that reads like money or crypto.
    const page = document.body.textContent ?? '';
    for (const word of [/token/i, /halve/i, /burn/i, /foundation/i, /price/i, /\bpay/i, /bought/i, /Used toward/i, /for ever/i]) expect(page).not.toMatch(word);
    expect(screen.queryByTestId('tokens-foundation')).toBeNull();
    expect(screen.queryByTestId('tokens-uses')).toBeNull();
  });
});

describe('MemberTokensPage', () => {
  it('says why the balance is what it is: earned 100, used 15 toward training books (waiting for the payment), 85 left', async () => {
    mockFetch({ '/api/member/tokens': () => ({ ...started, balance: { earned: 85, bought: 0, total: 85 }, breakdown: { studied: 100, usedOnBooks: 15, waiting: 15 } }) });
    render(<MemoryRouter><MemberTokensPage /></MemoryRouter>);
    const bd = await screen.findByTestId('tokens-breakdown');
    expect(bd).toHaveTextContent('Earned by studying100');
    expect(bd).toHaveTextContent('Used toward training books−15');
    expect(bd).toHaveTextContent('Your tokens85');
    expect(screen.getByTestId('tokens-waiting')).toHaveTextContent('15 of these are waiting for the payment to be confirmed');
  });

  it('shows no "used" line and no waiting note when nothing was used', async () => {
    mockFetch({ '/api/member/tokens': () => ({ ...started, breakdown: { studied: 7, usedOnBooks: 0, waiting: 0 } }) });
    render(<MemoryRouter><MemberTokensPage /></MemoryRouter>);
    const bd = await screen.findByTestId('tokens-breakdown');
    expect(bd).toHaveTextContent('Earned by studying7');
    expect(bd).not.toHaveTextContent('Used toward');
    expect(screen.queryByTestId('tokens-waiting')).toBeNull();
  });

  it('shows the balance, that it cannot be used yet, the rate now with the next halving, the history and the foundation', async () => {
    mockFetch({ '/api/member/tokens': () => started });
    render(<MemoryRouter><MemberTokensPage /></MemoryRouter>);
    const balance = await screen.findByTestId('tokens-balance');
    expect(balance).toHaveTextContent('7');
    expect(balance).toHaveTextContent('You cannot use them yet');
    // The Block Explorer: today's block, the rewards now, the next halving, what is mined out of 1 billion, and the schedule.
    expect(screen.getByTestId('explorer-block')).toHaveTextContent('#2');
    expect(screen.getByTestId('block-explorer')).toHaveTextContent('2 of 1,461 blocks before the next halving');
    expect(screen.getByTestId('explorer-daily')).toHaveTextContent('2 early · 1 after');
    expect(screen.getByTestId('explorer-exam')).toHaveTextContent('1');
    expect(screen.getByTestId('explorer-teacher')).toHaveTextContent("Teacher's reward");
    expect(screen.getByTestId('explorer-teacher')).toHaveTextContent('25');
    expect(screen.getByTestId('explorer-teacher')).toHaveTextContent('for each teaching taught');
    expect(screen.getByTestId('explorer-halving')).toHaveTextContent('Block 1,462 · 1 December 2030');
    expect(screen.getByTestId('explorer-halving')).toHaveTextContent('Then: 1 early · 0.5 after · exams 0.5');
    expect(screen.getByTestId('explorer-mined')).toHaveTextContent('1,430 of 1,000,000,000');
    expect(screen.getByTestId('explorer-mined')).toHaveTextContent('members have earned 120 (the ceiling is 239,562)');
    expect(screen.getByTestId('explorer-how')).toHaveTextContent('no more than 1,000,000,000 tokens will ever exist');
    expect(screen.getByTestId('explorer-how')).toHaveTextContent('mining ends, around 2110');
    expect(screen.getByTestId('explorer-schedule')).toHaveTextContent('Era 1 · 2026 – 2030');
    expect(screen.getByTestId('explorer-schedule')).toHaveTextContent('Daily 1 / 0.5 · exams 0.5');
    expect(screen.getByTestId('tokens-history')).toHaveTextContent('Dominion Clinic, exam 1 (November): 7 correct × 1');
    expect(screen.getByTestId('tokens-history')).toHaveTextContent('+7');
    expect(screen.getByTestId('tokens-foundation')).toHaveTextContent('The general treasury holds 3 tokens');
  });

  it('explains Faithfulness Mining, and shows the digital seals of the closed blocks', async () => {
    const chain = {
      sealed: 2, intact: true, brokenAt: null,
      recent: [{ number: 2, day: '2026-12-02T00:00:00.000Z', entries: 4, total: 20, hash: 'ab'.repeat(32), prevHash: 'cd'.repeat(32), bitcoin: 'CONFIRMED', bitcoinHeight: 873536 }],
      nextSeal: { block: 3, on: '2026-12-11T00:00:00.000Z' },
    };
    mockFetch({ '/api/member/tokens': () => ({ ...started, chain }) });
    render(<MemoryRouter><MemberTokensPage /></MemoryRouter>);
    const mining = await screen.findByTestId('faithfulness-mining');
    expect(mining).toHaveTextContent('Proof of Faithfulness (PoF)');
    expect(mining).toHaveTextContent('Faithfulness Mining');
    expect(mining).toHaveTextContent("we do not mine King's Tokens with expensive machines or powerful computers");
    expect(mining).toHaveTextContent("Recorded in the day's block");
    expect(mining).toHaveTextContent("King's Token Earner");
    const seals = screen.getByTestId('explorer-seals');
    expect(seals).toHaveTextContent('Digital seals: a real chain of blocks');
    expect(screen.getByTestId('seal-intact')).toHaveTextContent('All 2 sealed blocks match');
    expect(screen.getByTestId('seal-next')).toHaveTextContent('Next seal: block #3, on 11 December 2026');
    expect(screen.getByTestId('seal-recent')).toHaveTextContent('#2 · 2 December 2026');
    expect(screen.getByTestId('seal-recent')).toHaveTextContent(`Seal: ${'ab'.repeat(8)}…`);
    expect(screen.getByTestId('seal-public')).toHaveTextContent('written into the Bitcoin blockchain');
    expect(screen.getByTestId('seal-bitcoin-2')).toHaveTextContent('Written in Bitcoin (Bitcoin block 873,536)');
    expect(screen.getByText('Bitcoin proof (.ots)').closest('a')).toHaveAttribute('href', '/api/member/tokens/blocks/2/seal.txt.ots');
  });

  it('shows where every 100 tokens go: members, the general treasury, the Faithful Keeper pool and each project share with its lock', async () => {
    const allocations = {
      members: 49,
      rows: [
        { reason: 'FOUNDATION_SHARE', side: 'community', percent: 16, total: 16, lock: 'RELEASE', locked: 16, firstUnlock: '2030-11-30T23:00:00.000Z' },
        { reason: 'KEEPER_POOL_SHARE', side: 'community', percent: 5, total: 5, lock: 'KEEPER', locked: 5, firstUnlock: '2028-11-30T23:00:00.000Z' },
        { reason: 'FOUNDER_SHARE', side: 'project', percent: 10, total: 10, lock: 'RELEASE', locked: 10, firstUnlock: '2030-11-30T23:00:00.000Z' },
        { reason: 'TEAM_SHARE', side: 'project', percent: 5, total: 5, lock: 'RELEASE', locked: 5, firstUnlock: '2030-11-30T23:00:00.000Z' },
        { reason: 'PARTNERS_SHARE', side: 'project', percent: 5, total: 5, lock: null, locked: 0, firstUnlock: null },
        { reason: 'ECOSYSTEM_SHARE', side: 'project', percent: 5, total: 5, lock: null, locked: 0, firstUnlock: null },
        { reason: 'LIQUIDITY_SHARE', side: 'project', percent: 5, total: 5, lock: 'LISTING', locked: 5, firstUnlock: null },
      ],
    };
    mockFetch({ '/api/member/tokens': () => ({ ...started, allocations }) });
    render(<MemoryRouter><MemberTokensPage /></MemoryRouter>);
    const card = await screen.findByTestId('explorer-allocations');
    expect(card).toHaveTextContent('Where every 100 tokens go');
    expect(card).toHaveTextContent('70 go to the community: 49 to members for their faithfulness, and 21 for everyone');
    expect(screen.getByTestId('alloc-members')).toHaveTextContent('Members · 49');
    expect(screen.getByTestId('alloc-FOUNDER_SHARE')).toHaveTextContent('Founder · 10');
    expect(screen.getByTestId('alloc-FOUNDER_SHARE')).toHaveTextContent('Locked until 1 December 2030, then at most 5% a month');
    expect(screen.getByTestId('alloc-release')).toHaveTextContent('Everyone goes at the same pace');
    expect(screen.getByTestId('alloc-KEEPER_POOL_SHARE')).toHaveTextContent('Locked until 1 December 2028');
    expect(screen.getByTestId('alloc-PARTNERS_SHARE')).toHaveTextContent('Not locked');
    expect(screen.getByTestId('alloc-LIQUIDITY_SHARE')).toHaveTextContent('Liquidity reserve · 5');
    expect(screen.getByTestId('alloc-LIQUIDITY_SHARE')).toHaveTextContent('Only for the exchange pool, all at once on the day of listing');
  });

  it('names the teacher\'s reward in the history', async () => {
    const withTeacher = { ...started, history: [{ id: 't1', at: '2026-12-01T06:40:00Z', reason: 'TEACHER_REWARD', kind: 'EARNED', amount: 10, correctAnswers: null, ratePerAnswer: 2, examNumber: null, monthTitleEn: null, monthTitleFr: null, bookNumber: null }] };
    mockFetch({ '/api/member/tokens': () => withTeacher });
    render(<MemoryRouter><MemberTokensPage /></MemoryRouter>);
    expect(await screen.findByTestId('tokens-history')).toHaveTextContent("Teacher's reward: for teaching the day's teaching");
    expect(screen.getByTestId('tokens-history')).toHaveTextContent('+10');
  });

  it('shows "about" a reward of a day past its limit, with the day it becomes final', async () => {
    mockFetch({ '/api/member/tokens': () => ({ ...started, history: [{ ...started.history[0], amount: 35, estimate: 12.5, finalOn: '2026-12-15T00:00:00.000Z' }] }) });
    render(<MemoryRouter><MemberTokensPage /></MemoryRouter>);
    const est = await screen.findByTestId('token-estimate');
    expect(est).toHaveTextContent('about +12.5');
    expect(est).toHaveTextContent('final on 15 December 2026');
  });

  it('says how tokens are earned, and what they will be used for: a means of exchange, services and resources, projects, helping one another', async () => {
    mockFetch({ '/api/member/tokens': () => started });
    render(<MemoryRouter><MemberTokensPage /></MemoryRouter>);
    expect(await screen.findByText(/You earn King's Tokens by being faithful: answering the daily teaching and the Dominion Clinic exams, teaching, being present at the group meditation and prayer, inviting others/)).toBeInTheDocument();
    // "How King's Tokens work" opens the explanation page.
    expect(screen.getByTestId('kings-info-link')).toHaveAttribute('href', '/kings-tokens');
    const uses = screen.getByTestId('tokens-uses');
    expect(uses).toHaveTextContent('What they will be used for');
    expect(uses).toHaveTextContent("As the community grows, King's Tokens are meant to become a means of exchange within The God Nation.");
    expect(uses).toHaveTextContent('To access community services and resources.');
    expect(uses).toHaveTextContent('To support community projects.');
    expect(uses).toHaveTextContent('To help one another within the community.');
    expect(uses).toHaveTextContent('Each step will be announced when it is ready.');
    expect(uses).not.toHaveTextContent('Bible study tools');
  });

  it('says tokens have not started counting yet, with the start day', async () => {
    mockFetch({ '/api/member/tokens': () => ({ ...started, started: false, startsAt: '2099-01-02T00:00:00Z', clinicRate: null, nextHalving: null, balance: { earned: 0, bought: 0, total: 0 }, history: [] }) });
    render(<MemoryRouter><MemberTokensPage /></MemoryRouter>);
    expect(await screen.findByText('Tokens have not started counting yet.')).toBeInTheDocument();
    expect(screen.getByText(/They start counting on/)).toBeInTheDocument();
    expect(screen.getByText(/Nothing yet\. Take a Dominion Clinic exam/)).toBeInTheDocument();
  });

  it('is in French too', async () => {
    mockFetch({ '/api/member/tokens': () => started });
    const { default: i18n } = await import('../i18n');
    await i18n.changeLanguage('fr');
    render(<MemoryRouter><MemberTokensPage /></MemoryRouter>);
    expect(await screen.findByRole('heading', { level: 1, name: /Jetons du Roi/ })).toBeInTheDocument();
    expect(screen.getByTestId('tokens-history')).toHaveTextContent('Clinique de la Domination, examen 1 (Novembre)');
    await i18n.changeLanguage('en');
  });
});

describe('Dominion Clinic results show the tokens an exam earned', () => {
  it('shows tokens under the score', async () => {
    mockFetch({
      '/api/member/clinic': () => ({
        rhythm: { examEveryDays: 10, examQuestions: 10, topicRhythm: 'DAILY' },
        exams: [{ assessmentId: 'a1', number: 1, monthTitleEn: 'November', monthTitleFr: null, opensAt: '2026-11-01T00:00:00Z', open: true, score: 7, maxScore: 10, percentage: 70, passed: true, takenAt: '2026-11-03T00:00:00Z', tokens: 56 }],
        total: { exams: 1, score: 7, maxScore: 10 },
      }),
    });
    render(<MemoryRouter><MemberClinicPage /></MemoryRouter>);
    expect(await screen.findByText(/56 tokens earned/)).toBeInTheDocument();
  });
});

describe('TokensCard (central admin)', () => {
  const notStarted = { started: false, startsAt: null, clinicRate: null, earnedTotal: 0, foundationTotal: 0, members: 0 };

  it('starts counting now after a confirmation, then shows the totals and no more buttons', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    mockFetch({
      '/api/admin/tokens/summary': () => notStarted,
      '/api/admin/tokens/start': () => ({ ...notStarted, started: true, startsAt: '2026-11-15T00:00:00Z', clinicRate: 1 }),
    });
    render(<TokensCard base="/api/admin/tokens" />);
    expect(await screen.findByText('Not started yet.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Start counting now' }));
    expect(await screen.findByText('Tokens are counting.')).toBeInTheDocument();
    expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ now: true });
    expect(screen.getByText(/Now: 1 tokens per correct answer/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start counting now' })).not.toBeInTheDocument();
  });

  it('does not start when the confirmation is declined', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    mockFetch({ '/api/admin/tokens/summary': () => notStarted });
    render(<TokensCard base="/api/admin/tokens" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Start counting now' }));
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);
  });

  it('works from the central admin\'s own member profile too, on its own address', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    mockFetch({
      '/api/member/central-tokens/summary': () => notStarted,
      '/api/member/central-tokens/start': () => ({ ...notStarted, started: true, startsAt: '2026-11-15T00:00:00Z', clinicRate: 1 }),
    });
    render(<TokensCard base="/api/member/central-tokens" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Start counting now' }));
    expect(await screen.findByText('Tokens are counting.')).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'PUT' && c.url.includes('/api/member/central-tokens/start'))).toBe(true);
  });

  it('chooses a day and saves it', async () => {
    mockFetch({
      '/api/admin/tokens/summary': () => notStarted,
      '/api/admin/tokens/start': (init) => ({ ...notStarted, startsAt: `${JSON.parse(init!.body as string).date}T00:00:00.000Z` }),
    });
    render(<TokensCard base="/api/admin/tokens" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Set this day' }));
    expect(await screen.findByText('Choose a day.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Or choose the day'), { target: { value: '2099-03-01' } });
    fireEvent.click(screen.getByRole('button', { name: 'Set this day' }));
    expect(await screen.findByText('The start day is saved.')).toBeInTheDocument();
    expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ date: '2099-03-01' });
    expect(screen.getByText(/Starts on/)).toBeInTheDocument();
  });
});

const quote = { enabled: true, price: 1200, count: 1, balance: 500, perBookCap: 360, maxTokens: 360, maxFrancs: 360, valueFcfa: 1, maxPercent: 30 };

describe('paying a book with tokens', () => {
  async function openPanel() {
    render(
      <MemoryRouter>
        <PayBookPanel bookId="b1" bookNumber={1} price={1200} instructions="Pay to MTN 670" automatic={false} onDone={() => {}} />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: /Pay/ }));
  }

  it('offers the tokens when spending is on, says what the member then pays, and sends useTokens with the claim', async () => {
    mockFetch({
      '/api/member/tokens/spend-quote': () => quote,
      '/api/member/pay/agents': () => ({ items: [], activeOrder: null }),
      '/api/member/training/books/b1/payments': () => ({ id: 'p1', status: 'CLAIMED' }),
    });
    await openPanel();
    const box = await screen.findByTestId('use-tokens');
    expect(box).toHaveTextContent('360 tokens take 360 FCFA off');
    expect(box).toHaveTextContent('Tokens can pay up to 30% of the price');
    fireEvent.click(screen.getByRole('checkbox'));
    expect(box).toHaveTextContent('You then pay 840 FCFA');
    fireEvent.change(screen.getByLabelText(/transaction ID/i), { target: { value: 'MP-123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'I have paid' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url.includes('/books/b1/payments'))).toBe(true));
    expect(calls.find((c) => c.method === 'POST' && c.url.includes('/books/b1/payments'))?.body).toMatchObject({ reference: 'MP-123456', useTokens: true });
  });

  it('shows nothing about tokens when spending is off or the member has none', async () => {
    mockFetch({
      '/api/member/tokens/spend-quote': () => ({ ...quote, enabled: false, maxTokens: 0, maxFrancs: 0 }),
      '/api/member/pay/agents': () => ({ items: [], activeOrder: null }),
    });
    await openPanel();
    await waitFor(() => expect(calls.some((c) => c.url.includes('spend-quote'))).toBe(true));
    expect(screen.queryByTestId('use-tokens')).not.toBeInTheDocument();
  });

  it('sends an ordinary claim, without useTokens, when the box is left unticked', async () => {
    mockFetch({
      '/api/member/tokens/spend-quote': () => quote,
      '/api/member/pay/agents': () => ({ items: [], activeOrder: null }),
      '/api/member/training/books/b1/payments': () => ({ id: 'p1', status: 'CLAIMED' }),
    });
    await openPanel();
    await screen.findByTestId('use-tokens');
    fireEvent.change(screen.getByLabelText(/transaction ID/i), { target: { value: 'MP-654321' } });
    fireEvent.click(screen.getByRole('button', { name: 'I have paid' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url.includes('/books/b1/payments'))).toBe(true));
    expect(calls.find((c) => c.method === 'POST' && c.url.includes('/books/b1/payments'))?.body).not.toHaveProperty('useTokens');
  });
});

describe('the member tokens page with spending', () => {
  it('says tokens can be used toward a book once spending is on, and lists a spend in the history', async () => {
    mockFetch({
      '/api/member/tokens': () => ({
        ...started,
        usable: true,
        spend: { enabled: true, valueFcfa: 1, maxPercent: 30 },
        balance: { earned: 140, bought: 0, total: 140 },
        history: [
          { id: 'h2', at: '2026-12-01T10:00:00Z', reason: 'SPEND_HOLD', kind: 'EARNED', amount: -360, correctAnswers: null, ratePerAnswer: null, examNumber: null, monthTitleEn: null, monthTitleFr: null, bookNumber: 1 },
          ...started.history.map((h) => ({ ...h, bookNumber: null })),
        ],
      }),
    });
    render(<MemoryRouter><MemberTokensPage /></MemoryRouter>);
    expect(await screen.findByText(/You can use tokens toward a book when you pay for it: up to 30%/)).toBeInTheDocument();
    expect(screen.getByTestId('tokens-history')).toHaveTextContent('Used toward Book 1');
    expect(screen.getByTestId('tokens-history')).toHaveTextContent('-360');
  });
});

describe('TokensCard spending controls', () => {
  const base = { started: true, startsAt: '2026-11-15T00:00:00Z', clinicRate: 1, earnedTotal: 100, foundationTotal: 43, members: 2, burnedTotal: 0, spentTotal: 0, spend: { enabled: false, valueFcfa: 1, maxPercent: 30 } };

  it('switches spending on after a confirmation and saves the rate and limit', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    mockFetch({
      '/api/admin/tokens/summary': () => base,
      '/api/admin/tokens/spend-settings': (init) => ({ ...base, spend: JSON.parse(init!.body as string) }),
    });
    render(<TokensCard base="/api/admin/tokens" />);
    fireEvent.click(await screen.findByLabelText('Members can use tokens toward books'));
    fireEvent.change(screen.getByLabelText('Francs one token takes off'), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('Most of a price tokens can pay (%)'), { target: { value: '40' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save spending settings' }));
    expect(await screen.findByText('Spending settings saved.')).toBeInTheDocument();
    expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ enabled: true, valueFcfa: 2, maxPercent: 40 });
  });

  it('does not switch spending on when the confirmation is declined, and refuses a bad value', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    mockFetch({ '/api/admin/tokens/summary': () => base });
    render(<TokensCard base="/api/admin/tokens" />);
    fireEvent.click(await screen.findByLabelText('Members can use tokens toward books'));
    fireEvent.click(screen.getByRole('button', { name: 'Save spending settings' }));
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);
    fireEvent.change(screen.getByLabelText('Francs one token takes off'), { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save spending settings' }));
    expect(await screen.findByText('Enter more than 0 francs, and a limit from 1 to 100.')).toBeInTheDocument();
  });

  it('shows how much was used on books and burned', async () => {
    mockFetch({ '/api/admin/tokens/summary': () => ({ ...base, spentTotal: 360, burnedTotal: 180, spend: { enabled: true, valueFcfa: 1, maxPercent: 30 } }) });
    render(<TokensCard base="/api/admin/tokens" />);
    const box = await screen.findByTestId('tokens-spend');
    expect(box).toHaveTextContent('Tokens used on books');
    expect(box).toHaveTextContent('360');
    expect(box).toHaveTextContent('180');
  });
});
