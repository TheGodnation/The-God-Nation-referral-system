import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Avatar } from '../components/Avatar';

// Tapping someone's photo in the member app opens their profile; on the admin dashboard (or outside the app) it stays a picture.
describe('Avatar', () => {
  it('opens the person’s profile when tapped, inside the member app', () => {
    render(
      <MemoryRouter initialEntries={['/member/updates']}>
        <Avatar name="Grace Atangana" photoUrl={null} personId="p1" />
      </MemoryRouter>,
    );
    expect(screen.getByRole('link', { name: 'Grace Atangana' })).toHaveAttribute('href', '/member/people/p1');
  });

  it('stays a picture on the admin dashboard, without a person, or outside the router', () => {
    const { unmount } = render(
      <MemoryRouter initialEntries={['/admin']}>
        <Avatar name="Grace Atangana" photoUrl={null} personId="p1" />
      </MemoryRouter>,
    );
    expect(screen.queryByRole('link')).toBeNull();
    unmount();
    render(<Avatar name="Grace Atangana" photoUrl={null} personId="p1" />);
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByRole('img', { name: 'Grace Atangana' })).toBeInTheDocument();
  });
});
