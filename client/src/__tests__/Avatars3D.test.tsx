import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Avatar } from '../components/Avatar';
import { MemberNav } from '../components/member/MemberNav';
import { PeopleSexPanel } from '../components/admin/PeopleSexPanel';

// 3D avatars for brothers and sisters without a photo (gold initials badge), and the clay 3D bottom bar.
function mockFetch(routes: Record<string, (init?: RequestInit) => { status?: number; body: unknown }>, calls: { url: string; method: string; body?: unknown }[] = []) {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      const key = Object.keys(routes)
        .sort((a, b) => b.length - a.length)
        .find((k) => {
          const [m, path] = k.split(' ');
          return m === method && url.startsWith(path!);
        });
      const res = key ? routes[key]!(init) : { status: 404, body: { error: 'not found' } };
      const status = res.status ?? 200;
      return Promise.resolve({ ok: status < 300, status, headers: { get: () => 'application/json' }, json: async () => res.body });
    }),
  );
  return calls;
}
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  window.history.pushState({}, '', '/');
});

describe('3D avatars', () => {
  it('someone without a photo whose sex is known shows a brother or sister with the gold initials badge; unknown keeps the initials', async () => {
    window.history.pushState({}, '', '/member/chats');
    const calls = mockFetch({ 'GET /api/member/people-sex': () => ({ body: { sexes: { p1: 'FEMALE' } } }) });
    render(
      <MemoryRouter initialEntries={['/member/chats']}>
        <Avatar name="Grace Atangana" personId="p1" size={48} />
        <Avatar name="Paul Tchinda" personId="p2" size={48} />
      </MemoryRouter>,
    );
    const avatar = await screen.findByTestId('avatar-3d');
    expect(avatar).toHaveAttribute('data-sex', 'FEMALE');
    expect(screen.getByTestId('avatar-initials')).toHaveTextContent('GA');
    expect(screen.getByRole('img', { name: 'Paul Tchinda' })).toHaveTextContent('PT');
    // One request for both pictures.
    expect(calls.filter((c) => c.url.startsWith('/api/member/people-sex')).length).toBe(1);
  });

  it('a real photo always wins', () => {
    mockFetch({});
    render(<Avatar name="Ruth" photoUrl="/x.jpg" personId="p3" />);
    expect(screen.getByRole('img', { name: 'Ruth' }).tagName).toBe('IMG');
  });
});

describe('The clay 3D bottom bar', () => {
  it('shows the four 3D icons and, for Me without a photo or a choice, the little child face', () => {
    mockFetch({});
    render(
      <MemoryRouter initialEntries={['/member/chats']}>
        <MemberNav />
      </MemoryRouter>,
    );
    for (const name of ['chats', 'home', 'learn', 'people']) expect(screen.getByTestId(`clay-${name}`)).toBeInTheDocument();
    expect(screen.getByTestId('child-face')).toBeInTheDocument();
  });
});

describe('Brother or sister, set by the central admin', () => {
  it('lists those not set yet and saves a tap', async () => {
    const calls = mockFetch({
      'GET /api/member/central-people-sex': () => ({ body: { total: 1, unset: 1, page: 1, pageSize: 50, items: [{ personId: 'p9', name: 'Marie Nkeng', sex: null, photoUrl: null, place: 'Douala' }] } }),
      'PATCH /api/member/central-people-sex/p9': () => ({ body: { ok: true } }),
      'GET /api/auth/csrf': () => ({ body: { csrfToken: 't' } }),
    });
    render(<PeopleSexPanel base="/api/member/central-people-sex" />);
    expect(await screen.findByTestId('people-sex-unset')).toHaveTextContent('1 person not set yet');
    fireEvent.click(screen.getByTestId('people-sex-female-p9'));
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH' && c.url === '/api/member/central-people-sex/p9')).toBe(true));
    expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ sex: 'FEMALE' });
    expect(await screen.findByTestId('avatar-3d')).toHaveAttribute('data-sex', 'FEMALE');
  });
});
