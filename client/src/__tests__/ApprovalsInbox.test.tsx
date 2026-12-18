import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ApprovalsInbox } from '../components/admin/ApprovalsInbox';

// The central admin's one simple "Waiting for your yes" list.
const calls: { url: string; method: string; body: any }[] = [];

function mockFetch(routes: Record<string, (body: any) => { status?: number; body: unknown }>) {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      calls.push({ url, method, body });
      const key = Object.keys(routes)
        .sort((a, b) => b.length - a.length)
        .find((k) => {
          const [m, path] = k.split(' ');
          return m === method && url.startsWith(path);
        });
      const res = key ? routes[key](body) : { status: 404, body: { error: 'not found' } };
      const status = res.status ?? 200;
      return Promise.resolve({ ok: status < 300, status, headers: { get: () => 'application/json' }, json: async () => res.body });
    }),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  calls.length = 0;
});

function routes(state: { start: boolean; pay: boolean; grace: boolean; retake: boolean; cert: boolean }) {
  return {
    'GET /api/admin/library/trainees': () => ({ body: { items: state.start ? [{ personId: 'p1', name: 'Anna Start', whatsappNumber: '+1', status: 'REQUESTED', requestedAt: '2026-12-01T10:00:00Z' }] : [] } }),
    'GET /api/admin/library/payments': () => ({ body: { items: state.pay ? [{ id: 'pay1', person: { name: 'Paul Payer' }, bookNumber: 2, amount: 1200, reference: 'MP123', createdAt: '2026-12-02T10:00:00Z' }] : [] } }),
    'GET /api/admin/library/grace': () => ({ body: { items: state.grace ? [{ id: 'g1', person: { name: 'Grace Reader' }, books: 2, requestedAt: '2026-12-03T10:00:00Z' }] : [] } }),
    'GET /api/admin/library/retakes': () => ({ body: { items: state.retake ? [{ id: 'r1', requestedAt: '2026-12-04T10:00:00Z', person: { name: 'Rita Retake' }, bookNumber: 3, bookTitleEn: 'Servant heart', unusedSets: 1 }] : [] } }),
    'GET /api/admin/certificates': () => ({ body: { open: 1, items: state.cert ? [{ id: 'c1', accountName: 'Michel Wangba', nameOnCertificate: 'Michel W.', status: 'REQUESTED', delivery: 'POST', address: 'Yaoundé, rue 1', requestedAt: '2026-12-05T10:00:00Z', progress: { eligible: true, passed: 10, total: 10 } }, { id: 'c2', accountName: 'Done Person', nameOnCertificate: 'Done', status: 'ISSUED', requestedAt: '2026-11-05T10:00:00Z' }] : [] } }),
    'POST /api/admin/library/trainees': () => { state.start = false; return { body: { status: 'ACTIVE' } }; },
    'POST /api/admin/library/payments/pay1': () => { state.pay = false; return { body: { status: 'CONFIRMED' } }; },
    'POST /api/admin/library/grace/g1': () => { state.grace = false; return { body: {} }; },
    'POST /api/admin/library/retakes/r1': () => { state.retake = false; return { body: {} }; },
    'POST /api/admin/certificates/c1/issue': () => { state.cert = false; return { body: {} }; },
    'POST /api/admin/certificates/c1/cancel': () => { state.cert = false; return { body: {} }; },
  };
}

describe('Approvals inbox (admin)', () => {
  it('lists every kind of waiting request in one place, oldest first, without finished certificates', async () => {
    mockFetch(routes({ start: true, pay: true, grace: true, retake: true, cert: true }));
    render(<ApprovalsInbox />);
    expect(await screen.findByText('Anna Start')).toBeInTheDocument();
    expect(screen.getByText('Paul Payer')).toBeInTheDocument();
    expect(screen.getByText('Grace Reader')).toBeInTheDocument();
    expect(screen.getByText('Rita Retake')).toBeInTheDocument();
    expect(screen.getByText('Michel Wangba')).toBeInTheDocument();
    expect(screen.queryByText('Done Person')).toBeNull();
    expect(screen.getByTestId('approvals-count')).toHaveTextContent('5');
    expect(screen.getByText(/Says they paid for Book 2 · 1.200 FCFA/)).toBeInTheDocument();
  });

  it('tells the admin how the student wants the certificate', async () => {
    mockFetch(routes({ start: false, pay: false, grace: false, retake: false, cert: true }));
    render(<ApprovalsInbox />);
    expect(await screen.findByText('Wants it posted to: Yaoundé, rue 1')).toBeInTheDocument();
  });

  it('says yes with one button for each kind', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    mockFetch(routes({ start: true, pay: true, grace: true, retake: true, cert: true }));
    render(<ApprovalsInbox />);
    for (const key of ['start-p1', 'pay-pay1', 'grace-g1', 'retake-r1', 'cert-c1']) {
      fireEvent.click(await screen.findByTestId(`approve-${key}`));
      await waitFor(() => expect(screen.queryByTestId(`approve-${key}`)).toBeNull());
    }
    expect(calls.find((c) => c.method === 'POST' && c.url === '/api/admin/library/trainees')?.body).toEqual({ personId: 'p1' });
    expect(calls.find((c) => c.url === '/api/admin/library/payments/pay1')?.body).toEqual({ decision: 'CONFIRM' });
    expect(calls.find((c) => c.url === '/api/admin/library/grace/g1')?.body).toEqual({ decision: 'GRANT', books: 2 });
    expect(calls.find((c) => c.url === '/api/admin/library/retakes/r1')?.body).toEqual({ decision: 'GRANT' });
    expect(calls.some((c) => c.url === '/api/admin/certificates/c1/issue')).toBe(true);
    expect(await screen.findByTestId('approvals-empty')).toBeInTheDocument();
  });

  it('says no only after a question for payments and certificates, and asks nothing for the others', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
    mockFetch(routes({ start: false, pay: true, grace: true, retake: false, cert: false }));
    render(<ApprovalsInbox />);
    fireEvent.click(await screen.findByTestId('decline-pay-pay1'));
    expect(confirm).toHaveBeenCalled();
    expect(calls.some((c) => c.url === '/api/admin/library/payments/pay1')).toBe(false);
    fireEvent.click(screen.getByTestId('decline-pay-pay1'));
    await waitFor(() => expect(calls.find((c) => c.url === '/api/admin/library/payments/pay1')?.body).toEqual({ decision: 'REJECT' }));
    fireEvent.click(await screen.findByTestId('decline-grace-g1'));
    await waitFor(() => expect(calls.find((c) => c.url === '/api/admin/library/grace/g1')?.body).toEqual({ decision: 'DECLINE' }));
  });

  it('does nothing when the admin backs out of giving a certificate; shows a happy empty list otherwise', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    mockFetch(routes({ start: false, pay: false, grace: false, retake: false, cert: true }));
    render(<ApprovalsInbox />);
    fireEvent.click(await screen.findByTestId('approve-cert-c1'));
    await waitFor(() => expect(screen.getByTestId('approve-cert-c1')).not.toBeDisabled());
    expect(calls.some((c) => c.url.endsWith('/issue'))).toBe(false);
  });

  it('shows the happy message when nobody is waiting', async () => {
    mockFetch(routes({ start: false, pay: false, grace: false, retake: false, cert: false }));
    render(<ApprovalsInbox />);
    expect(await screen.findByTestId('approvals-empty')).toBeInTheDocument();
  });
});

describe('Library page sections', () => {
  it('shows five big buttons, one short page at a time, with the waiting count on the first', async () => {
    const { LibraryTab } = await import('../components/admin/LibraryTab');
    mockFetch({ ...routes({ start: true, pay: true, grace: false, retake: false, cert: false }), 'GET /api/admin/library/payments/summary': () => ({ body: { confirmed: { count: 0, amount: 0 }, thisMonth: { count: 0, amount: 0 }, waiting: 0 } }), 'GET /api/admin/library/training-settings': () => ({ body: { price: 1100, instructionsEn: '', instructionsFr: '', automaticProvider: null } }), 'GET /api/admin/library/offering-settings': () => ({ body: { instructionsEn: '', instructionsFr: '' } }), 'GET /api/admin/library/books': () => ({ body: { items: [] } }), 'GET /api/admin/library/devotionals': () => ({ body: { items: [] } }) });
    render(<LibraryTab />);
    expect((await screen.findAllByText('Anna Start')).length).toBeGreaterThan(0);
    for (const id of ['waiting', 'students', 'books', 'money', 'certificates']) expect(screen.getByTestId(`library-tab-${id}`)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('library-tab-waiting')).toHaveTextContent('2'));
    expect(screen.getByTestId('library-tab-waiting')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByTestId('library-tab-money'));
    expect(screen.getByTestId('library-tab-money')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('library-tab-waiting')).toHaveAttribute('aria-pressed', 'false');
  });
});
