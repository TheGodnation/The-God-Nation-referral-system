import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { UpdatesFeed } from '../components/updates/UpdatesFeed';
import { LiveBanner } from '../components/updates/LiveBanner';
import { AdminLiveControl } from '../components/updates/AdminLiveControl';

const calls: { url: string; method: string; body: any }[] = [];

function mockFetch(routes: Record<string, (method: string, body: any) => { status?: number; body: unknown }>) {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const body = init?.body && typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
      calls.push({ url, method, body });
      const key = Object.keys(routes)
        .sort((a, b) => b.length - a.length)
        .find((k) => {
          const [m, path] = k.split(' ');
          return m === method && url.startsWith(path);
        });
      const res = key ? routes[key](method, body) : { status: 404, body: { error: 'not found' } };
      const status = res.status ?? 200;
      return Promise.resolve({
        ok: status >= 200 && status < 300,
        status,
        headers: { get: () => 'application/json' },
        json: async () => res.body,
      });
    }),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  calls.length = 0;
});

const POST = {
  id: 'post-1',
  author: { personId: 'p-ada', name: 'Ada Obi', photoUrl: null },
  body: 'Praise God for this week!',
  youtubeVideoId: null,
  createdAt: '2026-10-05T08:00:00.000Z',
  photos: [],
  reactionCounts: { LIKE: 2 },
  myReaction: null,
  commentCount: 0,
  canDelete: false,
};

function feed(viewer: { canPost: boolean; canModerate: boolean }, items: unknown[] = [POST]) {
  return { viewer: { ...viewer, personId: 'p-me' }, items, nextBefore: null };
}

describe('UpdatesFeed', () => {
  it('shows posts with author, text and reactions', async () => {
    mockFetch({ 'GET /api/updates': () => ({ body: feed({ canPost: true, canModerate: false }) }) });
    render(<UpdatesFeed />);
    const card = await screen.findByRole('article', { name: 'Post by Ada Obi' });
    expect(within(card).getByText('Praise God for this week!')).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: '2 reactions — see who' })).toHaveTextContent('👍2');
    expect(within(card).queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
  });

  it('shows a translated post with the original one tap away', async () => {
    const translatedPost = { ...POST, body: 'Louons Dieu pour cette semaine !', translation: { sourceLanguage: 'fr' as const, translatedBody: 'Praise God for this week!' } };
    mockFetch({ 'GET /api/updates': () => ({ body: feed({ canPost: true, canModerate: false }, [translatedPost]) }) });
    render(<UpdatesFeed />);

    expect(await screen.findByText('Praise God for this week!')).toBeInTheDocument();
    expect(screen.getByText('Translated from Français')).toBeInTheDocument();
    expect(screen.queryByText('Louons Dieu pour cette semaine !')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Show original' }));
    expect(screen.getByText('Louons Dieu pour cette semaine !')).toBeInTheDocument();
    expect(screen.queryByText('Praise God for this week!')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show translation' })).toBeInTheDocument();
  });

  it('shows no translation badge for a post needing none', async () => {
    mockFetch({ 'GET /api/updates': () => ({ body: feed({ canPost: true, canModerate: false }, [{ ...POST, translation: null }]) }) });
    render(<UpdatesFeed />);
    await screen.findByText('Praise God for this week!');
    expect(screen.queryByText(/Translated from/)).not.toBeInTheDocument();
  });

  it('lets a member write a post', async () => {
    let posted: any = null;
    mockFetch({
      'GET /api/updates': () => ({ body: feed({ canPost: true, canModerate: false }, posted ? [POST] : []) }),
      'POST /api/updates': (_m, body) => {
        posted = body;
        return { status: 201, body: { id: 'new' } };
      },
    });
    render(<UpdatesFeed />);
    const box = await screen.findByLabelText('Write a post');
    fireEvent.change(box, { target: { value: 'Hello family' } });
    fireEvent.click(screen.getByRole('button', { name: 'Post' }));
    await waitFor(() => expect(posted).toEqual({ body: 'Hello family', photos: [], audience: 'EVERYONE' }));
    await screen.findByText('Praise God for this week!');
  });

  it('lets the author choose Everyone or Friends for a post, and a Friends post is marked', async () => {
    let posted: any = null;
    mockFetch({
      'GET /api/updates': () => ({ body: feed({ canPost: true, canModerate: false }, [{ ...POST, id: 'post-2', audience: 'FRIENDS' }, POST]) }),
      'POST /api/updates': (_m, body) => {
        posted = body;
        return { status: 201, body: { id: 'new' } };
      },
    });
    render(<UpdatesFeed />);
    const choice = await screen.findByTestId('post-audience');
    expect(within(choice).getByRole('radio', { name: 'Everyone' })).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(within(choice).getByRole('radio', { name: 'Friends' }));
    expect(within(choice).getByRole('radio', { name: 'Friends' })).toHaveAttribute('aria-checked', 'true');
    fireEvent.change(screen.getByLabelText('Write a post'), { target: { value: 'Only for my friends' } });
    fireEvent.click(screen.getByRole('button', { name: 'Post' }));
    await waitFor(() => expect(posted).toEqual({ body: 'Only for my friends', photos: [], audience: 'FRIENDS' }));
    // The friends-only post is marked with the friends sign instead of the globe.
    expect(await screen.findByLabelText('Friends only')).toBeInTheDocument();
  });

  it('shows a pasted teaching organised: headings stand out, paragraphs are apart, and a table keeps its columns', async () => {
    const body = '## The Government of God\n\nA kingdom needs a king.\n\n| Day | Topic |\n| --- | --- |\n| Monday | Faith |\n\n> “Your kingdom come.”\n> — Matthew 6:10';
    mockFetch({ 'GET /api/updates': () => ({ body: feed({ canPost: true, canModerate: false }, [{ ...POST, body }]) }) });
    render(<UpdatesFeed />);
    const heading = await screen.findByText('The Government of God');
    expect(heading.tagName).toBe('P');
    expect(heading.className).toContain('font-bold');
    const table = screen.getByRole('table');
    expect(within(table).getAllByRole('columnheader').map((c) => c.textContent)).toEqual(['Day', 'Topic']);
    expect(within(table).getByText('Monday')).toBeInTheDocument();
    expect(screen.getByText('A kingdom needs a king.').tagName).toBe('P');
  });

  it('pasting a document into the post box keeps its headings and table, like the teaching box', async () => {
    mockFetch({ 'GET /api/updates': () => ({ body: feed({ canPost: true, canModerate: false }, []) }) });
    render(<UpdatesFeed />);
    const box = (await screen.findByLabelText('Write a post')) as HTMLTextAreaElement;
    fireEvent.paste(box, { clipboardData: { getData: (k: string) => ({ 'text/html': '<h2>Faith</h2><p>Trust <b>God</b>.</p><table><tr><th>Day</th><th>Verse</th></tr><tr><td>Mon</td><td>Heb 11:1</td></tr></table>', 'text/plain': 'Faith' }[k] ?? '') } });
    expect(box.value).toBe('## Faith\n\nTrust *God*.\n\n| Day | Verse |\n| --- | --- |\n| Mon | Heb 11:1 |');
  });

  it('does not send an empty post', async () => {
    mockFetch({ 'GET /api/updates': () => ({ body: feed({ canPost: true, canModerate: false }, []) }) });
    render(<UpdatesFeed />);
    fireEvent.click(await screen.findByRole('button', { name: 'Post' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Write something, or add a photo.');
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('hides the writing box for viewers who cannot post (admin)', async () => {
    mockFetch({ 'GET /api/updates': () => ({ body: feed({ canPost: false, canModerate: true }, [{ ...POST, canDelete: true }]) }) });
    render(<UpdatesFeed showComposer={false} />);
    await screen.findByText('Praise God for this week!');
    expect(screen.queryByLabelText('Write a post')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument();
  });

  it('gives an ordinary member no delete icon, but a way to report someone else’s post', async () => {
    mockFetch({ 'GET /api/updates': () => ({ body: feed({ canPost: true, canModerate: false }) }) });
    render(<UpdatesFeed />);
    await screen.findByText('Praise God for this week!');
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Report this post' })).toBeInTheDocument();
  });

  it('has no report button on your own post', async () => {
    mockFetch({ 'GET /api/updates': () => ({ body: feed({ canPost: true, canModerate: false }, [{ ...POST, author: { ...POST.author, personId: 'p-me' } }]) }) });
    render(<UpdatesFeed />);
    await screen.findByText('Praise God for this week!');
    expect(screen.queryByRole('button', { name: 'Report this post' })).not.toBeInTheDocument();
  });

  it('reports a post with a reason and says it was sent', async () => {
    mockFetch({
      'GET /api/updates': () => ({ body: feed({ canPost: true, canModerate: false }) }),
      'POST /api/member/reports': () => ({ status: 201, body: { id: 'r1' } }),
    });
    render(<UpdatesFeed />);
    fireEvent.click(await screen.findByRole('button', { name: 'Report this post' }));
    const form = screen.getByTestId('report-form');
    fireEvent.click(within(form).getByLabelText('False or ungodly teaching'));
    fireEvent.change(within(form).getByLabelText('Anything you want to add (optional)'), { target: { value: 'It praises sin' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Send the report' }));
    expect(await screen.findByText('Thank you. Your report was sent to the leaders.')).toBeInTheDocument();
    const sent = calls.find((c) => c.method === 'POST' && c.url === '/api/member/reports');
    expect(sent?.body).toEqual({ personId: 'p-ada', targetType: 'UPDATE_POST', targetId: 'post-1', reason: 'False or ungodly teaching: It praises sin' });
    expect(screen.queryByRole('button', { name: 'Report this post' })).not.toBeInTheDocument();
  });

  it('removes a post after a moderator deletes it', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    mockFetch({
      'GET /api/updates': () => ({ body: feed({ canPost: false, canModerate: true }, [{ ...POST, canDelete: true }]) }),
      'DELETE /api/updates/post-1': () => ({ body: { ok: true } }),
    });
    render(<UpdatesFeed showComposer={false} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(screen.queryByText('Praise God for this week!')).not.toBeInTheDocument());
  });

  it('reacts with the chosen emoji', async () => {
    mockFetch({
      'GET /api/updates': () => ({ body: feed({ canPost: true, canModerate: false }) }),
      'PUT /api/updates/post-1/reaction': (_m, body) => ({ body: { myReaction: body.type } }),
    });
    render(<UpdatesFeed />);
    fireEvent.click(await screen.findByRole('button', { name: /^Like$/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Praying' }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ type: 'PRAY' }),
    );
    expect(screen.getByRole('button', { name: '3 reactions — see who' })).toHaveTextContent(/👍.*🙏.*3|🙏.*👍.*3/);
  });
});

describe('Live', () => {
  it('shows the live banner when the admin is live', async () => {
    mockFetch({ 'GET /api/updates/live': () => ({ body: { live: { youtubeVideoId: 'dQw4w9WgXcQ', title: 'Sunday prayer', startedAt: '2026-10-05T08:00:00Z' } } }) });
    render(<LiveBanner />);
    expect(await screen.findByText('Sunday prayer')).toBeInTheDocument();
    expect(screen.getByTitle('Sunday prayer')).toHaveAttribute('src', expect.stringContaining('youtube-nocookie.com/embed/dQw4w9WgXcQ'));
  });

  it('shows nothing when not live', async () => {
    mockFetch({ 'GET /api/updates/live': () => ({ body: { live: null } }) });
    const { container } = render(<LiveBanner />);
    await waitFor(() => expect(calls.length).toBe(1));
    expect(container).toBeEmptyDOMElement();
  });

  it('lets the admin start a live from a YouTube link', async () => {
    mockFetch({
      'GET /api/updates/live': () => ({ body: { live: null } }),
      'PUT /api/updates/live': (_m, body) => ({ body: { live: { youtubeVideoId: 'dQw4w9WgXcQ', title: body.title, startedAt: 'x' } } }),
    });
    render(<AdminLiveControl />);
    fireEvent.change(await screen.findByLabelText('YouTube live link'), { target: { value: 'https://youtu.be/dQw4w9WgXcQ' } });
    fireEvent.change(screen.getByLabelText('Title (optional)'), { target: { value: 'Evening prayer' } });
    fireEvent.click(screen.getByRole('button', { name: 'Show live to everyone' }));
    expect(await screen.findByRole('button', { name: 'End live' })).toBeInTheDocument();
    expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ youtubeUrl: 'https://youtu.be/dQw4w9WgXcQ', title: 'Evening prayer', postAsSelf: false });
  });
});

describe('UpdatesFeed — editing your own post', () => {
  it('the author opens ⋯, edits the text, saves, and sees it marked edited', async () => {
    const mine = { ...POST, author: { personId: 'p-me', name: 'Me Myself', photoUrl: null }, body: 'Helo church', canEdit: true };
    mockFetch({
      'GET /api/updates': () => ({ body: feed({ canPost: true, canModerate: false }, [mine]) }),
      'PATCH /api/updates/post-1': (_m, body) => ({ body: { id: 'post-1', body: body.body, editedAt: '2026-11-16T10:00:00.000Z' } }),
    });
    render(<UpdatesFeed />);
    const card = await screen.findByRole('article', { name: 'Post by Me Myself' });
    expect(within(card).queryByTestId('post-edited')).not.toBeInTheDocument();

    fireEvent.click(within(card).getByRole('button', { name: 'More options' }));
    fireEvent.click(within(card).getByRole('menuitem', { name: /Edit/ }));
    const box = within(card).getByLabelText('Edit your post');
    expect(box).toHaveValue('Helo church');
    fireEvent.change(box, { target: { value: 'Hello church' } });
    fireEvent.click(within(card).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(within(card).getByText('Hello church')).toBeInTheDocument());
    expect(within(card).getByTestId('post-edited')).toHaveTextContent('edited');
    const patch = calls.find((c) => c.method === 'PATCH')!;
    expect(patch.body).toEqual({ body: 'Hello church' });
  });

  it('someone else’s post has no ⋯ edit menu', async () => {
    mockFetch({ 'GET /api/updates': () => ({ body: feed({ canPost: true, canModerate: false }, [{ ...POST, canEdit: false }]) }) });
    render(<UpdatesFeed />);
    const card = await screen.findByRole('article', { name: 'Post by Ada Obi' });
    expect(within(card).queryByRole('button', { name: 'More options' })).not.toBeInTheDocument();
  });
});
