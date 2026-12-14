import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { PartEditor, type SeriesData, type PartData } from '../components/admin/TeachingPartEditor';

// One part of a teaching in parts: a box for English and a box for French. Each recording is saved at once, can be added to at the end,
// deleted (after "are you sure"), and Pause saves what was recorded so far. Recording and uploading are faked.
let uploadFails = 0;
vi.mock('../lib/chatMedia', async (orig) => ({
  ...(await orig<typeof import('../lib/chatMedia')>()),
  uploadChatFile: vi.fn(async () => {
    if (uploadFails > 0) {
      uploadFails -= 1;
      throw new Error('network');
    }
    return { storageKey: 'communities/h/attachments/k', mimeType: 'audio/webm', byteSize: 100 };
  }),
}));
let ms = 5000;
vi.mock('../components/chat/useVoiceRecorder', () => ({
  useVoiceRecorder: () => ({ active: false, elapsed: 1000, error: null, start: async () => true, stop: async () => ({ blob: new Blob(['x'], { type: 'audio/webm' }), mime: 'audio/webm', durationMs: ms }) }),
}));

const calls: { url: string; method: string; body: any }[] = [];
const BASE = '/api/member/teaching-series/s1';
const part = (over: Partial<PartData> = {}): PartData => ({ id: 'p1', partNumber: 1, languages: [], ready: false, complete: false, waitForBoth: false, released: false, clips: [], ...over });
const series = (p: PartData, mode: 'AUTOMATIC' | 'MANUAL' = 'AUTOMATIC'): SeriesData => ({ id: 's1', homeCommunityId: 'h', mode, parts: [p] });
const withClip = (lang: 'en' | 'fr', over: Partial<PartData> = {}) => part({ languages: [lang], ready: true, clips: [{ language: lang, audioUrl: `https://dl/${lang}` }], ...over });

function mockFetch(next: (url: string, method: string, body: any) => SeriesData) {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const body = init?.body && typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
      calls.push({ url, method, body });
      return Promise.resolve({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => next(url, method, body) });
    }),
  );
}
function Host({ start }: { start: SeriesData }) {
  const [s, setS] = useState(start);
  return <PartEditor series={s} partId="p1" onChange={setS} onBack={() => {}} />;
}
beforeEach(() => {
  ms = 5000;
  window.HTMLMediaElement.prototype.pause = vi.fn();
  window.HTMLMediaElement.prototype.play = vi.fn(async () => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  calls.length = 0;
  uploadFails = 0;
});

describe('One part of a teaching in parts', () => {
  it('an empty part says so, and has a big microphone for each language', () => {
    render(<Host start={series(part())} />);
    expect(screen.getByTestId('part-banner')).toHaveTextContent('Nothing recorded yet');
    expect(screen.getByTestId('part-record-en')).toBeInTheDocument();
    expect(screen.getByTestId('part-record-fr')).toBeInTheDocument();
  });

  it('records one language and saves it at once; the part is then ready with that language, and the other can be added later', async () => {
    mockFetch((url, method, body) => (url === `${BASE}/parts/p1/append` && body.language === 'en' ? series(withClip('en')) : series(part())));
    render(<Host start={series(part())} />);
    fireEvent.click(screen.getByTestId('part-record-en'));
    fireEvent.click(await screen.findByTestId('part-finish-en'));
    await waitFor(() => expect(screen.getByTestId('part-banner')).toHaveTextContent('This part is ready. It will go out in one language: English.'));
    expect(calls.find((c) => c.url === `${BASE}/parts/p1/append`)?.body).toMatchObject({ language: 'en', storageKey: 'communities/h/attachments/k' });
    // English has its player and the two buttons; French still waits, with the "wait" tick.
    expect(screen.getByTestId('part-more-en')).toBeInTheDocument();
    expect(screen.getByTestId('part-record-fr')).toBeInTheDocument();
    expect(screen.getByTestId('part-wait')).not.toBeChecked();
  });

  it('Pause saves what was recorded so far; Continue adds to the end; I am finished closes it', async () => {
    mockFetch((url) => (url.endsWith('/append') ? series(withClip('fr')) : series(part())));
    render(<Host start={series(part())} />);
    fireEvent.click(screen.getByTestId('part-record-fr'));
    fireEvent.click(await screen.findByTestId('part-pause-fr'));
    expect(await screen.findByTestId('part-resume-fr')).toBeInTheDocument();
    expect(calls.filter((c) => c.url.endsWith('/append'))).toHaveLength(1);
    fireEvent.click(screen.getByTestId('part-resume-fr'));
    await screen.findByTestId('part-pause-fr');
    fireEvent.click(screen.getByTestId('part-finish-fr'));
    await waitFor(() => expect(calls.filter((c) => c.url.endsWith('/append'))).toHaveLength(2));
    await waitFor(() => expect(screen.getByTestId('part-more-fr')).toBeInTheDocument());
  });

  it('while paused you can listen to what is saved so far, and delete it to start again', async () => {
    mockFetch((url, method) => (method === 'DELETE' ? series(part()) : url.endsWith('/append') ? series(withClip('en')) : series(part())));
    render(<Host start={series(part())} />);
    fireEvent.click(screen.getByTestId('part-record-en'));
    fireEvent.click(await screen.findByTestId('part-pause-en'));
    await screen.findByTestId('part-resume-en');
    expect(screen.getByTestId('part-player')).toBeInTheDocument();
    expect(screen.getByTestId('part-speed-0.75')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('part-delete-en'));
    fireEvent.click(screen.getByTestId('part-delete-yes-en'));
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE' && c.url === `${BASE}/parts/p1/clip/en`)).toBe(true));
    await waitFor(() => expect(screen.getByTestId('part-record-en')).toBeInTheDocument());
  });

  it('"Add more at the end" records a new piece that is joined to the saved one', async () => {
    mockFetch(() => series(withClip('en')));
    render(<Host start={series(withClip('en'))} />);
    fireEvent.click(screen.getByTestId('part-more-en'));
    fireEvent.click(await screen.findByTestId('part-finish-en'));
    await waitFor(() => expect(calls.some((c) => c.url === `${BASE}/parts/p1/append` && c.method === 'POST')).toBe(true));
  });

  it('delete asks first; "no" keeps it, "yes" deletes only that language', async () => {
    mockFetch(() => series(part()));
    render(<Host start={series(withClip('en'))} />);
    fireEvent.click(screen.getByTestId('part-delete-en'));
    fireEvent.click(screen.getByText('No, keep it'));
    expect(calls).toHaveLength(0);
    fireEvent.click(screen.getByTestId('part-delete-en'));
    fireEvent.click(screen.getByTestId('part-delete-yes-en'));
    await waitFor(() => expect(calls[0]).toMatchObject({ url: `${BASE}/parts/p1/clip/en`, method: 'DELETE' }));
    await waitFor(() => expect(screen.getByTestId('part-record-en')).toBeInTheDocument());
  });

  it('when saving fails the recording is kept and "try again" saves it; nothing is lost', async () => {
    uploadFails = 1;
    mockFetch(() => series(withClip('en')));
    render(<Host start={series(part())} />);
    fireEvent.click(screen.getByTestId('part-record-en'));
    fireEvent.click(await screen.findByTestId('part-finish-en'));
    fireEvent.click(await screen.findByTestId('part-retry-en'));
    await waitFor(() => expect(screen.getByTestId('part-more-en')).toBeInTheDocument());
  });

  it('a very short recording (a slip of the finger) is not saved', async () => {
    ms = 300;
    mockFetch(() => series(part()));
    render(<Host start={series(part())} />);
    fireEvent.click(screen.getByTestId('part-record-en'));
    fireEvent.click(await screen.findByTestId('part-finish-en'));
    await waitFor(() => expect(screen.getByTestId('part-record-en')).toBeInTheDocument());
    expect(calls).toHaveLength(0);
  });

  it('the "wait for the French" tick is for automatic sending, and is saved when ticked', async () => {
    mockFetch(() => series(withClip('en', { waitForBoth: true })));
    render(<Host start={series(withClip('en'))} />);
    fireEvent.click(screen.getByTestId('part-wait'));
    await waitFor(() => expect(calls[0]).toMatchObject({ url: `${BASE}/parts/p1`, method: 'PATCH', body: { waitForBoth: true } }));
    await waitFor(() => expect(screen.getByTestId('part-banner')).toHaveTextContent('Waiting for French before this part goes out.'));
  });

  it('with "I send each part" there is no wait tick; a part with both languages says so; a sent part cannot be changed', () => {
    const { unmount } = render(<Host start={series(withClip('en'), 'MANUAL')} />);
    expect(screen.queryByTestId('part-wait')).toBeNull();
    unmount();
    const both = part({ languages: ['en', 'fr'], ready: true, complete: true, clips: [{ language: 'en', audioUrl: 'https://dl/en' }, { language: 'fr', audioUrl: 'https://dl/fr' }] });
    const r2 = render(<Host start={series(both)} />);
    expect(screen.getByTestId('part-banner')).toHaveTextContent('ready, in English and in French');
    r2.unmount();
    render(<Host start={series({ ...both, released: true })} />);
    expect(screen.getByTestId('part-banner')).toHaveTextContent('has gone out');
    expect(screen.queryByTestId('part-more-en')).toBeNull();
    expect(screen.queryByTestId('part-delete-fr')).toBeNull();
  });

  it('the player has three speeds', () => {
    render(<Host start={series(withClip('en'))} />);
    fireEvent.click(screen.getByTestId('part-speed-0.75'));
    expect(screen.getByTestId('part-speed-0.75')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByTestId('part-speed-1.5'));
    expect(screen.getByTestId('part-speed-1.5')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('part-speed-1')).toHaveAttribute('aria-pressed', 'false');
  });
});
