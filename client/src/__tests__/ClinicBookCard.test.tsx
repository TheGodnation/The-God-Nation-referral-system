import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ClinicBookCard } from '../components/leader/ClinicBookCard';

// The monthly Dominion Clinic book: a leader sends it to their people in one tap.
const calls: { url: string; method: string; body?: any }[] = [];
function mockFetch(handlers: Record<string, () => unknown>) {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined });
      const key = Object.keys(handlers).sort((a, b) => b.length - a.length).find((k) => url.includes(k));
      const body = key ? handlers[key]() : {};
      return Promise.resolve({ ok: Boolean(key), status: key ? 200 : 404, headers: { get: () => 'application/json' }, json: async () => body });
    }),
  );
}
afterEach(() => {
  vi.unstubAllGlobals();
  calls.length = 0;
});

describe('ClinicBookCard', () => {
  it('shows how many of my people have the book and sends it to the rest with one tap', async () => {
    let sent = 4;
    mockFetch({
      '/api/leader/clinic/send': () => {
        sent = 10;
        return { sent: 6, alreadyHad: 4 };
      },
      '/api/leader/clinic': () => ({ book: { id: 'b1', titleEn: 'Kingdom Secrets', titleFr: null }, people: 10, sent, waiting: 10 - sent }),
    });
    render(<ClinicBookCard mode="leader" statusUrl="/api/leader/clinic" sendUrl="/api/leader/clinic/send" />);
    expect(await screen.findByText(/Kingdom Secrets\. 4 of your 10 people already have it\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Send it to my 6 people who do not have it' }));
    expect(await screen.findByText('Sent to 6 people, each as a private message.')).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/api/leader/clinic/send'))).toBe(true);
    expect(screen.queryByRole('button', { name: /Send it to my/ })).not.toBeInTheDocument();
  });

  it('shows nothing when there is no book open, or a leader has nobody to send to', async () => {
    mockFetch({ '/api/leader/clinic': () => ({ book: null, people: 3, sent: 0, waiting: 0 }) });
    const { container, unmount } = render(<ClinicBookCard mode="leader" statusUrl="/api/leader/clinic" sendUrl="x" />);
    await vi.waitFor(() => expect(calls.length).toBeGreaterThan(0));
    expect(container.querySelector('[data-testid="clinic-book-card"]')).toBeNull();
    unmount();
    mockFetch({ '/api/leader/clinic': () => ({ book: { id: 'b1', titleEn: 'B', titleFr: null }, people: 0, sent: 0, waiting: 0 }) });
    const second = render(<ClinicBookCard mode="leader" statusUrl="/api/leader/clinic" sendUrl="x" />);
    await vi.waitFor(() => expect(calls.length).toBeGreaterThan(1));
    expect(second.container.querySelector('[data-testid="clinic-book-card"]')).toBeNull();
  });

  it('the central admin sends it to everyone who does not have it', async () => {
    mockFetch({
      '/api/admin/cells/clinic/send-all': () => ({ sent: 30, alreadyHad: 20 }),
      '/api/admin/cells/clinic': () => ({ book: { id: 'b1', titleEn: 'Kingdom Secrets', titleFr: null }, members: 50, sent: 20, waiting: 30 }),
    });
    render(<ClinicBookCard mode="central" statusUrl="/api/admin/cells/clinic" sendUrl="/api/admin/cells/clinic/send-all" />);
    expect(await screen.findByText(/20 of 50 members have it/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Send it now to the 30 who do not have it' }));
    expect(await screen.findByText(/Sent to 30 members/)).toBeInTheDocument();
  });

  it('shows the message that goes with the book, lets the central admin edit it, and send it once to those who already have the book', async () => {
    let waiting = 12;
    mockFetch({
      '/api/admin/cells/clinic/message/test': () => ({ sent: 2 }),
      '/api/admin/cells/clinic/message/send': () => {
        waiting = 0;
        return { sent: 12 };
      },
      '/api/admin/cells/clinic/message': () => ({ book: { id: 'b1', titleEn: 'December', titleFr: null }, members: 50, sent: 50, waiting: 0, message: { en: 'New EN', fr: 'Nouveau FR', saved: true }, messageWaiting: waiting }),
      '/api/admin/cells/clinic': () => ({ book: { id: 'b1', titleEn: 'December', titleFr: null }, members: 50, sent: 50, waiting: 0, message: { en: 'Shalom EN', fr: 'Shalom FR', saved: false }, messageWaiting: waiting }),
    });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<ClinicBookCard mode="central" statusUrl="/api/admin/cells/clinic" sendUrl="/api/admin/cells/clinic/send-all" />);
    expect(await screen.findByText(/Each member receives this message from you as a private message, in their language/)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('clinic-message-toggle'));
    expect(screen.getByTestId('clinic-message-en')).toHaveValue('Shalom EN');
    expect(screen.getByTestId('clinic-message-fr')).toHaveValue('Shalom FR');
    fireEvent.change(screen.getByTestId('clinic-message-en'), { target: { value: 'New EN' } });
    fireEvent.click(screen.getByTestId('clinic-message-save'));
    expect(await screen.findByText(/Message saved/)).toBeInTheDocument();
    expect(calls.find((c) => c.method === 'PUT' && c.url.endsWith('/clinic/message'))!.body).toEqual({ en: 'New EN', fr: 'Shalom FR' });
    fireEvent.click(screen.getByTestId('clinic-message-test'));
    expect(await screen.findByText(/Sent to you only/)).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/clinic/message/test'))).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Send the message to the 12 members who already have the book' }));
    expect(await screen.findByText('Message sent to 12 members.')).toBeInTheDocument();
    expect(screen.queryByTestId('clinic-message-send')).not.toBeInTheDocument();
  });

  it('lets the central admin pick members by name, send to them, and see that automatic sending is off', async () => {
    mockFetch({
      '/api/admin/cells/clinic/people': () => ({ items: [{ id: 'p1', name: 'Grace Ngwa', hasBook: false }, { id: 'p2', name: 'Grace Tabi', hasBook: true }] }),
      '/api/admin/cells/clinic/send': () => ({ sent: 1, alreadyHad: 0 }),
      '/api/admin/cells/clinic': () => ({ book: { id: 'b1', titleEn: 'Dominion Clinic, Month 1', titleFr: null }, members: 40, sent: 0, waiting: 40, autoSend: false }),
    });
    render(<ClinicBookCard mode="central" statusUrl="/api/admin/cells/clinic" sendUrl="/api/admin/cells/clinic/send-all" />);
    expect(await screen.findByTestId('clinic-auto-send')).not.toBeChecked();
    fireEvent.click(screen.getByTestId('clinic-choose-people'));
    fireEvent.change(screen.getByTestId('clinic-people-search'), { target: { value: 'Grace' } });
    const paula = await screen.findByLabelText('Grace Ngwa', {}, { timeout: 2000 });
    expect(screen.getByLabelText(/Grace Tabi/)).toBeDisabled(); // already has it
    fireEvent.click(paula);
    fireEvent.click(screen.getByRole('button', { name: 'Send to 1 person' }));
    expect((await screen.findAllByRole('status')).some((el) => /Sent to 1/.test(el.textContent ?? ''))).toBe(true);
    expect(calls.find((c) => c.method === 'POST' && c.url.endsWith('/api/admin/cells/clinic/send'))!.body).toEqual({ personIds: ['p1'] });
  });
});

