import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { MemberAuthProvider } from '../lib/MemberAuthContext';
import { MemberMePage } from '../pages/MemberMePage';
import { MemberEditProfilePage } from '../pages/MemberEditProfilePage';

// The crop screen needs a real image to work on, so here it is replaced by a
// button that confirms the crop straight away (the screen has its own tests).
vi.mock('../components/ImageCropper', () => ({
  ImageCropper: ({ file, onDone }: { file: File; onDone: (f: File) => void }) => (
    <button type="button" onClick={() => onDone(file)}>
      Confirm crop
    </button>
  ),
}));

const calls: { url: string; method: string; body: any }[] = [];

function mockFetch(routes: Record<string, (body: any) => { status?: number; body: unknown }>) {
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
      const res = key ? routes[key](body) : { status: 404, body: { error: 'not found' } };
      const status = res.status ?? 200;
      return Promise.resolve({ ok: status < 300, status, headers: { get: () => 'application/json' }, json: async () => res.body });
    }),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  calls.length = 0;
});

const ME = {
  member: {
    name: 'Grace Ngwa',
    email: 'grace@example.com',
    preferredLanguage: 'en',
    locationCountry: 'Cameroon',
    locationCity: 'Fako',
    locationArea: 'Molyko',
    personId: 'me1',
    photoUrl: null,
    coverUrl: '/api/people/me1/cover?v=1',
    bio: 'Serving God in Buea',
  },
};

const EMPTY_FEED = { viewer: { canPost: true, canModerate: false, personId: 'me1' }, items: [], nextBefore: null };

function baseRoutes(extra: Record<string, (body: any) => { status?: number; body: unknown }> = {}) {
  return {
    'GET /api/member/auth/me': () => ({ body: ME }),
    'GET /api/member/me/community-memberships': () => ({ body: { items: [{ communityId: 'g1', communityName: 'Buea Group', status: 'ACTIVE' }] } }),
    'GET /api/member/people/me1': () => ({ body: { referredCount: 3, communityCount: 2 } }),
    'GET /api/updates': () => ({ body: EMPTY_FEED }),
    ...extra,
  };
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <MemberAuthProvider>
        <Routes>
          <Route path="/member/me" element={<MemberMePage />} />
          <Route path="/member/me/edit" element={<MemberEditProfilePage />} />
        </Routes>
      </MemberAuthProvider>
    </MemoryRouter>,
  );
}

describe('Me wall', () => {
  it('shows the cover, name, short line and group — but not private details', async () => {
    mockFetch(baseRoutes());
    renderAt('/member/me');
    expect(await screen.findByRole('heading', { name: 'Grace Ngwa' })).toBeInTheDocument();
    expect(screen.getByAltText("Grace Ngwa's cover picture")).toHaveAttribute('src', '/api/people/me1/cover?v=1');
    expect(screen.getByText('Serving God in Buea')).toBeInTheDocument();
    // The description is shown as an italic quote with a gold bar, and the name in the display serif.
    expect(screen.getByTestId('wall-bio').className).toContain('font-quote');
    expect(screen.getByTestId('wall-bio').className).toContain('italic');
    expect(screen.getByRole('heading', { name: 'Grace Ngwa' }).className).toContain('font-display');
    expect(screen.getByTestId('wall-role')).toHaveTextContent('MEMBER');
    // The assembly is a button, and the three numbers each open their list.
    expect(await screen.findByTestId('assembly-link')).toHaveAttribute('href', '/member/chats/group/g1');
    const referred = await screen.findByTestId('referred-link');
    expect(referred).toHaveTextContent('3');
    expect(referred).toHaveTextContent('Referred');
    expect(referred).toHaveAttribute('href', '/member/referrals#people');
    expect(screen.getByTestId('community-link')).toHaveTextContent('2');
    expect(screen.queryByText(/Molyko/)).not.toBeInTheDocument();
    expect(screen.queryByText(/grace@example.com/)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Edit profile/ })).toHaveAttribute('href', '/member/me/edit');
    // Posts tab first, showing this member's own posts.
    await waitFor(() => expect(calls.some((c) => c.url.startsWith('/api/updates?authorPersonId=me1'))).toBe(true));
  });

  it('an ordinary member sees just Posts, Photos and My progress, and the contact choices folded away', async () => {
    mockFetch(baseRoutes({ 'GET /api/member/contact-consent': () => ({ body: { whatsapp: true, email: null } }) }));
    renderAt('/member/me');
    await screen.findByRole('heading', { name: 'Grace Ngwa' });
    expect(screen.queryByTestId('profile-sections')).not.toBeInTheDocument();
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Posts', 'Photos', 'My progress']);
    const fold = (await screen.findByTestId('prefs-fold')) as HTMLDetailsElement;
    expect(fold.open).toBe(false);
    expect(fold.querySelector('summary')).toHaveTextContent('How we may contact you');
  });

  it('a teacher allowed by the central admin sees a Scheduled teachings tab in their own space, and no admin tools', async () => {
    mockFetch(baseRoutes({ 'GET /api/member/auth/me': () => ({ body: { member: { ...ME.member, canTeach: true } } }), 'GET /api/member/scheduled-teachings': () => ({ body: { items: [] } }) }));
    renderAt('/member/me');
    await screen.findByRole('heading', { name: 'Grace Ngwa' });
    expect(screen.queryByTestId('profile-sections')).not.toBeInTheDocument();
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Posts', 'Photos', 'My progress', 'Scheduled teachings']);
    fireEvent.click(screen.getByRole('tab', { name: 'Scheduled teachings' }));
    expect(await screen.findByTestId('scheduled-panel')).toBeInTheDocument();
  });

  it('the central admin gets a second layer: My space and Admin, where his tools sit behind six doors', async () => {
    mockFetch(
      baseRoutes({
        'GET /api/member/auth/me': () => ({ body: { member: { ...ME.member, isCentralAdmin: true } } }),
        'GET /api/member/central-needs-me': () => ({ body: { counts: { today: 4 } } }),
        'GET /api/member/central-weekly-reports/overview': () => ({ body: { counts: { RED: 2 } } }),
        'GET /api/member/contact/messages': () => ({ body: { waiting: [{}], answered: [] } }),
      }),
    );
    renderAt('/member/me');
    await screen.findByRole('heading', { name: 'Grace Ngwa' });
    const switcher = await screen.findByTestId('profile-sections');
    expect(within(switcher).getByRole('button', { name: /My space/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Posts', 'Photos', 'My progress']);
    // Something waits: a red dot on the Admin button.
    expect(await screen.findByTestId('admin-waiting-dot')).toBeInTheDocument();

    fireEvent.click(within(switcher).getByRole('button', { name: /Admin/ }));
    const hub = await screen.findByTestId('admin-hub');
    expect(screen.queryByRole('tab', { name: 'Posts' })).not.toBeInTheDocument();
    // What needs him now, with the numbers.
    expect(within(hub).getByTestId('hub-need-needsMe')).toHaveTextContent('4');
    expect(within(hub).getByTestId('hub-need-reports')).toHaveTextContent('2');
    expect(within(hub).getByTestId('hub-need-visitors')).toHaveTextContent('1');
    // Six doors; every one of the old 22 tools is behind one of them.
    const doors = within(hub).getByTestId('hub-doors');
    expect(within(doors).getAllByRole('button').map((b) => b.querySelector('b')?.textContent)).toEqual(['People', 'Leaders', 'Teaching', 'Messages & posts', 'Assemblies', 'Giving & growth']);
    const names = ['People who need me', 'Headquarters Posts', 'Scheduled teachings', 'Teachers', 'Instructions', 'Add many people', 'Sanctions', 'Representatives', 'My leaders', 'Weekly teaching', 'Congratulations page', 'Group messages', 'Groups', "Leaders' rooms", 'Who did the teachings', "Leaders' referral report", 'Assemblies', 'Faith journeys', 'Giving', 'Growth', 'Daily teaching records', 'Knowledge Centre'];
    let behindDoors = '';
    for (const door of ['people', 'leaders', 'teaching', 'messages', 'assemblies', 'giving']) {
      fireEvent.click(screen.getByTestId(`hub-door-${door}`));
      behindDoors += screen.getByTestId('admin-hub').textContent;
      fireEvent.click(screen.getByTestId('hub-back'));
    }
    for (const name of names) expect(behindDoors).toContain(name);

    // A door opens its short list; a tool opens inside, with a way back.
    fireEvent.click(within(hub).getByTestId('hub-door-giving'));
    fireEvent.click(screen.getByTestId('hub-tool-growth'));
    expect(screen.getByTestId('admin-hub')).toHaveAttribute('data-view', 'tool');
    expect(screen.getByTestId('hub-back')).toHaveTextContent('Giving & growth');
    fireEvent.click(screen.getByTestId('hub-back'));
    fireEvent.click(screen.getByTestId('hub-back'));
    // Used lately keeps it at hand, and the search finds any tool.
    expect(screen.getByTestId('hub-recent')).toHaveTextContent('Growth');
    fireEvent.change(screen.getByTestId('hub-search'), { target: { value: 'teach' } });
    expect(screen.getByTestId('hub-tool-teachingRota')).toBeInTheDocument();
    expect(screen.queryByTestId('hub-doors')).not.toBeInTheDocument();
  });

  it('shows the worship photo with the blue shade behind someone who has no cover picture of their own', async () => {
    mockFetch(baseRoutes({ 'GET /api/member/auth/me': () => ({ body: { member: { ...ME.member, coverUrl: null } } }) }));
    renderAt('/member/me');
    await screen.findByRole('heading', { name: 'Grace Ngwa' });
    const cover = screen.getByTestId('wall-cover');
    expect(cover).toHaveAttribute('data-default-cover', 'true');
    expect(cover.getAttribute('style')).toContain('/site/revival-worship.jpg');
    expect(screen.queryByAltText("Grace Ngwa's cover picture")).toBeNull();
    // The default picture stays, and the owner can still change it.
    expect(within(cover).getByRole('button', { name: /Change cover/ })).toBeInTheDocument();
    expect(screen.getByTestId('cover-input')).toBeInTheDocument();
  });

  it('keeps their own cover picture, with no default photo behind it, when they have one', async () => {
    mockFetch(baseRoutes());
    renderAt('/member/me');
    await screen.findByRole('heading', { name: 'Grace Ngwa' });
    expect(screen.getByTestId('wall-cover')).not.toHaveAttribute('data-default-cover');
  });

  it('tapping the cover picture zooms it full-screen, like Facebook', async () => {
    mockFetch(baseRoutes());
    renderAt('/member/me');
    await screen.findByRole('heading', { name: 'Grace Ngwa' });
    fireEvent.click(screen.getByRole('button', { name: "Grace Ngwa's cover picture" }));
    const dialog = await screen.findByRole('dialog', { name: "Grace Ngwa's cover picture" });
    expect(dialog.querySelector('img')).toHaveAttribute('src', '/api/people/me1/cover?v=1');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('Photos tab shows a grid of posted photos', async () => {
    mockFetch(
      baseRoutes({
        'GET /api/updates/photo-wall': () => ({ body: { items: [{ id: 'ph1', postId: 'u1', url: '/api/updates/photos/ph1' }] } }),
      }),
    );
    renderAt('/member/me');
    fireEvent.click(await screen.findByRole('tab', { name: 'Photos' }));
    const btn = await screen.findByRole('button', { name: 'Open photo' });
    expect(btn.querySelector('img')).toHaveAttribute('src', '/api/updates/photos/ph1');
    expect(calls.some((c) => c.url === '/api/updates/photo-wall?authorPersonId=me1')).toBe(true);
  });

  it('My progress tab shows exam scores and books passed', async () => {
    mockFetch(
      baseRoutes({
        'GET /api/member/exam-world': () => ({
          body: {
            offering: { instructionsEn: null, instructionsFr: null },
            devotionals: [{ id: 'd1', titleEn: 'October Devotional', titleFr: null, exams: [{ id: 'e1', weekNumber: 1, firstScore: 85, firstPassed: true }] }],
            training: {
              enrollment: 'ACTIVE',
              books: [
                { id: 'b1', trainingOrder: 1, titleEn: 'Foundations', titleFr: null, exam: { passed: true, bestPercentage: 90 } },
                { id: 'b2', trainingOrder: 2, titleEn: 'Prayer', titleFr: null, exam: null },
              ],
            },
          },
        }),
      }),
    );
    renderAt('/member/me');
    fireEvent.click(await screen.findByRole('tab', { name: 'My progress' }));
    expect(await screen.findByText('Week 1: 85%')).toBeInTheDocument();
    expect(screen.getByText('1 of 2 books passed')).toBeInTheDocument();
    expect(screen.getByText(/Book 1: Foundations \(90%\)/)).toBeInTheDocument();
  });

  it('says clearly when pictures cannot be uploaded yet', async () => {
    mockFetch(
      baseRoutes({
        'POST /api/member/me/cover/authorize': () => ({ status: 503, body: { error: 'x', code: 'STORAGE_UNAVAILABLE' } }),
      }),
    );
    renderAt('/member/me');
    await screen.findByRole('heading', { name: 'Grace Ngwa' });
    const file = new File(['x'], 'cover.jpg', { type: 'image/jpeg' });
    fireEvent.change(screen.getByTestId('cover-input'), { target: { files: [file] } });
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm crop' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("Pictures can't be uploaded yet");
  });
});

describe('Edit profile', () => {
  it('saves name, short line and private details, then goes back to the wall', async () => {
    mockFetch(
      baseRoutes({
        'PATCH /api/member/me/profile': () => ({ body: { name: 'Grace N.', bio: 'Praying daily' } }),
      }),
    );
    renderAt('/member/me/edit');
    const bio = await screen.findByLabelText('About me');
    expect(bio).toHaveValue('Serving God in Buea');
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Grace N.' } });
    fireEvent.change(bio, { target: { value: 'Praying daily' } });
    expect(screen.getByText('13/160')).toBeInTheDocument();
    // No explanation about who can see these details: the places are simply asked.
    expect(screen.queryByText(/Only you and the leaders see these/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Private details/)).not.toBeInTheDocument();
    expect((screen.getByLabelText('Country') as HTMLSelectElement).value).toBe('Cameroon');
    fireEvent.change(screen.getByLabelText('Region'), { target: { value: 'South-West' } });
    // Division, subdivision and quarter are picked from lists that follow the region.
    fireEvent.change(screen.getByLabelText('Division'), { target: { value: 'Fako' } });
    fireEvent.change(screen.getByLabelText('Subdivision'), { target: { value: 'Buea' } });
    fireEvent.change(screen.getByLabelText('Quarter'), { target: { value: 'Molyko' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      const patch = calls.find((c) => c.method === 'PATCH');
      expect(patch?.body).toEqual({
        name: 'Grace N.',
        bio: 'Praying daily',
        preferredLanguage: 'en',
        locationCountry: 'Cameroon',
        locationRegion: 'South-West',
        locationDivision: 'Fako',
        locationSubdivision: 'Buea',
        locationQuarter: 'Molyko',
        locationCity: 'Fako',
        locationArea: 'Molyko',
      });
    });
    expect(await screen.findByRole('tab', { name: 'Posts' })).toBeInTheDocument();
  });
});
