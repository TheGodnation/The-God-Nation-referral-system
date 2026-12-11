import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { CreditTokensPanel, WhatsAppCredit } from '../components/admin/WhatsAppCredit';
import { BookStatusLines, type SchoolBook } from '../components/learn/schoolBits';

const calls: { url: string; method: string; body: any }[] = [];
let credited = 2;
const pending = [
  { personId: 'p2', name: 'Anna Biya', books: 2, missing: 2, tokens: 400 },
  { personId: 'p3', name: 'Paul Etoa', books: 15, missing: 15, tokens: 3000 },
];

function mockFetch() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const body = init?.body && typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
      calls.push({ url, method, body });
      let res: unknown = {};
      if (url.startsWith('/api/admin/people')) res = { items: [{ id: 'p1', name: 'Marie Ngono', whatsappNumber: '+237600000001' }] };
      else if (url === '/api/admin/library/trainees/p1/credit' && method === 'GET')
        res = { personId: 'p1', name: 'Marie Ngono', whatsappNumber: '+237600000001', enrolled: true, booksCredited: credited, booksPaid: credited, totalBooks: 16, booksOnSite: 15, passedByExam: 0 };
      else if (url === '/api/admin/library/trainees/p1/credit' && method === 'POST') res = { booksCredited: body.books, booksPaid: body.paid, notified: body.notify, tokens: body.tokens ? body.books * 200 : 0, tokenBooks: body.tokens ? body.books : 0 };
      else if (url === '/api/admin/library/credit-tokens' && method === 'GET') res = { items: pending };
      else if (url === '/api/admin/library/credit-tokens' && method === 'POST') res = { results: [{ personId: 'p2', books: 2, tokens: 400 }], items: [pending[1]] };
      return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => res };
    }),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  calls.length = 0;
  credited = 2;
});

async function choosePerson() {
  fireEvent.change(screen.getByPlaceholderText(/Search a person/), { target: { value: 'Marie' } });
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  await screen.findByRole('option', { name: /Marie Ngono \(\+237600000001\)/ });
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'p1' } });
  fireEvent.click(screen.getByRole('button', { name: 'Choose' }));
  await screen.findByTestId('credit-input');
}

describe('The 200 King\'s Tokens for the WhatsApp books (admin)', () => {
  it('has a box for the tokens, ticked at the start; the result says how many were given; unticking sends no tokens', async () => {
    mockFetch();
    render(<WhatsAppCredit />);
    await choosePerson();
    expect((screen.getByTestId('credit-tokens') as HTMLInputElement).checked).toBe(true);
    expect(screen.getByTestId('credit-tokens-box')).toHaveTextContent('Also give 200');
    fireEvent.change(screen.getByTestId('credit-input'), { target: { value: '7' } });
    fireEvent.click(screen.getByTestId('credit-save'));
    await screen.findByText(/7 book\(s\) rewarded: 1400 King's Tokens given/);
    fireEvent.click(screen.getByTestId('credit-tokens'));
    fireEvent.click(screen.getByTestId('credit-save'));
    await waitFor(() => expect(calls.filter((c) => c.method === 'POST')).toHaveLength(2));
    expect(calls.filter((c) => c.method === 'POST')[1].body).toMatchObject({ books: 7, tokens: false });
  });

  it('lists the people credited earlier; nothing is given until the admin chooses people and confirms', async () => {
    mockFetch();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<CreditTokensPanel />);
    const panel = await screen.findByTestId('credit-tokens-pending');
    expect(panel).toHaveTextContent('Anna Biya');
    expect(panel).toHaveTextContent('15 book(s) · 3000 tokens');
    expect(panel).toHaveTextContent('limit is shared fairly');
    expect(screen.getByTestId('pending-give')).toBeDisabled();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
    fireEvent.click(screen.getByTestId('pending-p2'));
    expect(screen.getByTestId('pending-give')).toHaveTextContent('Give the tokens to 1 people (400 in all)');
    fireEvent.click(screen.getByTestId('pending-give'));
    await screen.findByText(/Done: 2 book\(s\) rewarded, 400 King's Tokens given/);
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ personIds: ['p2'] });
    expect(screen.queryByText('Anna Biya')).toBeNull();
    expect(screen.getByText('Paul Etoa')).toBeInTheDocument();
  });
});

describe('Books already done on WhatsApp (admin)', () => {
  it('finds a person, shows what is recorded, saves the new number and tells them', async () => {
    mockFetch();
    render(<WhatsAppCredit />);
    await choosePerson();
    expect(screen.getByTestId('credit-now')).toHaveTextContent('Recorded now: 2 books');
    fireEvent.change(screen.getByTestId('credit-input'), { target: { value: '9' } });
    fireEvent.click(screen.getByTestId('credit-save'));
    await screen.findByText(/Marie Ngono now has 9 books counted as done/);
    expect(screen.getByText(/They were told by message/)).toBeInTheDocument();
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ books: 9, paid: 9, notify: true, tokens: true }); // paid follows studied until it is changed; the tokens box is ticked
  });

  it('records books studied and books paid for apart, and shows how many are owed', async () => {
    mockFetch();
    render(<WhatsAppCredit />);
    await choosePerson();
    fireEvent.change(screen.getByTestId('credit-input'), { target: { value: '15' } });
    expect((screen.getByTestId('paid-input') as HTMLInputElement).value).toBe('15');
    fireEvent.change(screen.getByTestId('paid-input'), { target: { value: '10' } });
    expect(screen.getByTestId('owing-line')).toHaveTextContent('Owes 5 books');
    fireEvent.click(screen.getByTestId('credit-save'));
    await screen.findByText(/Marie Ngono now has 15 books counted as done/);
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ books: 15, paid: 10, notify: true, tokens: true });
    // paid in advance, not studied yet
    fireEvent.change(screen.getByTestId('credit-input'), { target: { value: '0' } });
    fireEvent.change(screen.getByTestId('paid-input'), { target: { value: '15' } });
    expect(screen.queryByTestId('owing-line')).toBeNull();
    expect(screen.getByTestId('advance-line')).toHaveTextContent('Paid in advance for 15 books');
  });

  it('refuses a number above the programme, and asks before lowering one', async () => {
    mockFetch();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<WhatsAppCredit />);
    await choosePerson();
    fireEvent.change(screen.getByTestId('credit-input'), { target: { value: '17' } });
    fireEvent.click(screen.getByTestId('credit-save'));
    expect(await screen.findByText(/whole number from 0 to 16/)).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);

    fireEvent.change(screen.getByTestId('credit-input'), { target: { value: '1' } });
    fireEvent.click(screen.getByTestId('credit-save'));
    await waitFor(() => expect(confirm).toHaveBeenCalled());
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });
});

describe('A book completed on WhatsApp (student)', () => {
  it('says so, without an invented score or a "Paid" line', () => {
    const book = {
      id: 'b1',
      trainingOrder: 1,
      titleEn: 'Book 1',
      titleFr: null,
      unlocked: true,
      canRead: true,
      payment: 'PAID',
      credited: true,
      exam: { id: 'e1', passMark: 70, bestPercentage: null, passed: true },
    } as SchoolBook;
    render(<BookStatusLines book={book} />);
    expect(screen.getByText(/Completed on WhatsApp/)).toBeInTheDocument();
    expect(screen.queryByText(/Passed with/)).toBeNull();
    expect(screen.queryByText(/Paid/)).toBeNull();
  });
});
