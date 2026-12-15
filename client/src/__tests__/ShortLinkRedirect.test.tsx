import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import { ShortLinkRedirect } from '../components/ShortLinkRedirect';

// The short WhatsApp addresses, inside an app that is already installed on the phone.
function Where() {
  const l = useLocation();
  return <p data-testid="where">{l.pathname + l.search}</p>;
}
function renderAt(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/f/:key" element={<ShortLinkRedirect lang="fr" />} />
        <Route path="/j/:key" element={<ShortLinkRedirect lang="en" />} />
        <Route path="/bienvenue" element={<ShortLinkRedirect lang="fr" to="/member/welcome?lang=fr" />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('Short links', () => {
  it('/f/KEY goes to the private sign-up in French, keeping the key', () => {
    renderAt('/f/D8zt-LQPnYjDFy-k');
    expect(screen.getByTestId('where')).toHaveTextContent('/member/join?g=D8zt-LQPnYjDFy-k&lang=fr');
  });
  it('/j/KEY goes to the private sign-up in English', () => {
    renderAt('/j/D8zt-LQPnYjDFy-k');
    expect(screen.getByTestId('where')).toHaveTextContent('/member/join?g=D8zt-LQPnYjDFy-k&lang=en');
  });
  it('a key that is not shaped like one only leads to the public sign-up', () => {
    renderAt('/f/x');
    expect(screen.getByTestId('where')).toHaveTextContent('/member/join?lang=fr');
  });
  it('/bienvenue goes to the French "put the app on your phone" page', () => {
    renderAt('/bienvenue');
    expect(screen.getByTestId('where')).toHaveTextContent('/member/welcome?lang=fr');
  });
});
