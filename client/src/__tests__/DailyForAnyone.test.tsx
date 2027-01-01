import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { DailyForAnyone } from '../components/daily/DailyForAnyone';

const auth = vi.hoisted(() => ({ member: null as null | { personId: string }, loading: false }));
vi.mock('../lib/MemberAuthContext', () => ({ useMemberAuth: () => auth }));
vi.mock('../components/RequireMember', () => ({ RequireMember: ({ children }: { children: React.ReactNode }) => (auth.member ? <>{children}</> : <p>sign in</p>) }));

function PublicDay() {
  const { id } = useParams();
  return <p data-testid="public">{id}{useLocation().search}</p>;
}

const open = (url: string) =>
  render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/member/daily/:id" element={<DailyForAnyone><p>in the app</p></DailyForAnyone>} />
        <Route path="/daily/:id" element={<PublicDay />} />
      </Routes>
    </MemoryRouter>,
  );

describe('a day’s app address sent to someone', () => {
  beforeEach(() => {
    auth.member = null;
    auth.loading = false;
  });

  it('opens the public teaching for whoever is not signed in', () => {
    open('/member/daily/d1?lang=fr');
    expect(screen.getByTestId('public')).toHaveTextContent('d1?lang=fr');
  });

  it('opens the day in the app for a member', () => {
    auth.member = { personId: 'p1' };
    open('/member/daily/d1');
    expect(screen.getByText('in the app')).toBeInTheDocument();
  });
});
