import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { ApiError } from '../lib/api';
import { startDetails } from '../lib/startDetails';
import { StartPage } from '../pages/StartPage';
import { PhoneInput } from '../components/PhoneInput';
import { NumbersLeft } from '../components/admin/NumbersLeft';

const post = vi.fn();
const get = vi.fn();
vi.mock('../lib/api', async (orig) => ({ ...(await orig<typeof import('../lib/api')>()), ensureCsrfReady: async () => {}, api: { post: (...a: unknown[]) => post(...a), get: (...a: unknown[]) => get(...a) } }));
vi.mock('../components/ContinueIfSignedIn', () => ({ ContinueIfSignedIn: ({ children }: { children: React.ReactNode }) => <>{children}</> }));

function open() {
  render(
    <MemoryRouter initialEntries={['/start']}>
      <Routes>
        <Route path="/start" element={<StartPage />} />
        <Route path="/member/join" element={<p>join form</p>} />
      </Routes>
    </MemoryRouter>,
  );
}
const type = (name: string, phone: string) => {
  fireEvent.change(screen.getByLabelText('What is your first name?'), { target: { value: name } });
  fireEvent.change(screen.getByLabelText('Your WhatsApp number'), { target: { value: phone } });
};
const go = () => fireEvent.click(screen.getByTestId('start-continue'));
const leads = () => post.mock.calls.filter((c) => c[0] === '/api/leads');

beforeEach(() => {
  sessionStorage.clear();
  post.mockReset().mockResolvedValue({ ok: true });
  get.mockReset();
});

describe('the page the ads lead to', () => {
  it('keeps the number when the visitor agrees, and goes on to joining with what they typed', async () => {
    open();
    type('Ada', '677123456');
    fireEvent.click(screen.getByRole('checkbox'));
    go();
    expect(await screen.findByText('join form')).toBeTruthy();
    expect(leads()).toEqual([['/api/leads', { name: 'Ada', whatsapp: '+237677123456', language: 'en', consentWhatsapp: true }]]);
    expect(startDetails()).toEqual({ name: 'Ada', whatsapp: '+237677123456' });
  });

  it('without the tick nothing is kept, and the visitor goes on all the same', async () => {
    open();
    type('Ada', '677123456');
    go();
    expect(await screen.findByText('join form')).toBeTruthy();
    expect(leads()).toEqual([]);
  });

  it('asks for what is missing; a wrong number stops, a weak network does not', async () => {
    open();
    go();
    expect(screen.getByRole('alert').textContent).toMatch(/name/);
    type('Ada', '677123456');
    fireEvent.click(screen.getByRole('checkbox'));
    post.mockRejectedValueOnce(new ApiError(400, 'no', 'INVALID_PHONE'));
    go();
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/valid phone number/));
    post.mockRejectedValueOnce(new Error('offline'));
    go();
    expect(await screen.findByText('join form')).toBeTruthy();
  });

  it('the phone box shows a number already known, in its country', () => {
    render(<PhoneInput id="x" initial="+33612345678" onChange={() => {}} />);
    expect(screen.getByTestId('phone-code').textContent).toBe('+33');
    expect((document.getElementById('x') as HTMLInputElement).value).toBe('612345678');
  });
});

describe('those who left their number', () => {
  it('has one WhatsApp button for each, with a message in their own language; nothing when there is nobody', async () => {
    get.mockResolvedValue({ total: 1, items: [{ id: '1', name: 'Marie Claire', whatsapp: '+237677123456', language: 'fr', createdAt: '2026-12-27T10:00:00Z', campaign: 'noel' }] });
    render(<NumbersLeft base="/api/x" />);
    const link = (await screen.findByText('WhatsApp')) as HTMLAnchorElement;
    expect(get).toHaveBeenCalledWith('/api/x/numbers-left');
    expect(link.href).toMatch(/^https:\/\/wa\.me\/237677123456\?text=/);
    expect(decodeURIComponent(link.href)).toMatch(/Salutations Marie,/);
    get.mockResolvedValue({ total: 0, items: [] });
    const { container } = render(<NumbersLeft base="/api/y" />);
    await waitFor(() => expect(get).toHaveBeenCalledWith('/api/y/numbers-left'));
    expect(container.innerHTML).toBe('');
  });
});
