import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

// "Mark all as read" on the Chats page: only while something is unread, asks first, then reads everything and the numbers fall.
const state = vi.hoisted(() => ({ unread: 5, chats: 2, posts: [] as string[], failPost: false }));
vi.mock('../lib/api', () => ({
  api: {
    get: vi.fn(async (url: string) => {
      if (url.includes('unread-summary')) return { total: state.unread, chats: state.chats };
      return {};
    }),
    post: vi.fn(async (url: string) => {
      state.posts.push(url);
      if (state.failPost) throw new Error('offline');
      state.unread = 0;
      state.chats = 0;
      return { ok: true };
    }),
  },
}));

import { MarkAllReadButton } from '../components/member/MarkAllReadButton';
import i18n from '../i18n';

beforeEach(async () => {
  await i18n.changeLanguage('en');
  state.unread = 5;
  state.chats = 2;
  state.posts = [];
  state.failPost = false;
});

const show = () =>
  render(
    <MemoryRouter>
      <MarkAllReadButton />
    </MemoryRouter>,
  );

describe('Mark all as read', () => {
  it('is not shown when nothing is unread', async () => {
    state.unread = 0;
    state.chats = 0;
    const { container } = show();
    await new Promise((r) => setTimeout(r, 50));
    expect(container).toBeEmptyDOMElement();
  });

  it('asks first; "No" changes nothing', async () => {
    show();
    fireEvent.click(await screen.findByTestId('mark-all-read'));
    expect(screen.getByTestId('mark-all-read-ask')).toHaveTextContent('Mark all chats as read?');
    expect(state.posts).toEqual([]);
    fireEvent.click(screen.getByTestId('mark-all-read-no'));
    expect(screen.queryByTestId('mark-all-read-ask')).toBeNull();
    expect(state.posts).toEqual([]);
  });

  it('"Yes" reads everything and the button goes away', async () => {
    show();
    fireEvent.click(await screen.findByTestId('mark-all-read'));
    fireEvent.click(screen.getByTestId('mark-all-read-yes'));
    await waitFor(() => expect(state.posts).toEqual(['/api/private-messages/read-all']));
    await waitFor(() => expect(screen.queryByTestId('mark-all-read')).toBeNull());
    expect(screen.queryByTestId('mark-all-read-ask')).toBeNull();
  });

  it('says so if it could not be done, and keeps the question open', async () => {
    state.failPost = true;
    show();
    fireEvent.click(await screen.findByTestId('mark-all-read'));
    fireEvent.click(screen.getByTestId('mark-all-read-yes'));
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be done');
    expect(screen.getByTestId('mark-all-read-ask')).toBeInTheDocument();
  });

  it('speaks French', async () => {
    await i18n.changeLanguage('fr');
    show();
    expect(await screen.findByTestId('mark-all-read')).toHaveTextContent('Tout marquer comme lu');
  });
});
