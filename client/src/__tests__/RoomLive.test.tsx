import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ApiError } from '../lib/api';
import type { LiveState } from '../lib/liveEvent';
import { useQuietWhile } from '../lib/liveQuiet';
import { MemoryRouter } from 'react-router-dom';
import { GatheringRoom } from '../components/chat/GatheringRoom';
import type { GatheringInfo, RoomInfo } from '../components/chat/GatheringCard';
import { RoomLive, type RoomVoices } from '../components/live/RoomLive';

// The live inside the prayer room: the National Coordinator's switch, and what the people in the room see and tap.
let state: LiveState | null = null;
const refresh = vi.fn(async () => {});
const api = vi.hoisted(() => ({ providers: vi.fn(), here: vi.fn(), join: vi.fn(), raise: vi.fn(), lower: vi.fn(), startTurn: vi.fn(), sendCaption: vi.fn(), openMics: vi.fn() }));
const sound = vi.hoisted(() => ({ status: 'idle' as 'idle' | 'connected', talking: new Set<string>(), micOn: false, error: '', join: vi.fn(async () => {}), leave: vi.fn(), setMic: vi.fn(async () => true), setQuiet: vi.fn(), heard: () => [], localTrack: () => null }));
vi.mock('../lib/liveEvent', async (orig) => ({ ...(await orig<typeof import('../lib/liveEvent')>()), liveApi: api, useLiveEvent: () => ({ state, error: null, refresh, secondsLeft: () => 100, startLeft: () => 12 }) }));
const recorder = vi.hoisted(() => ({ start: vi.fn(), stop: vi.fn() }));
vi.mock('../lib/liveRecorder', () => ({ startLiveRecorder: recorder.start }));
vi.mock('../lib/useLiveRoom', () => ({ useLiveRoom: () => sound }));
vi.mock('../lib/useLiveCaptions', () => ({ useLiveCaptions: () => [], useCaptionChoice: () => ['en', vi.fn()] }));
vi.mock('../lib/useCaptionSender', () => ({ useCaptionSender: () => {} }));

const P = (id: string, name: string) => ({ personId: id, name, photoUrl: null });
const base = (over: Partial<LiveState> = {}): LiveState => ({
  serverNow: new Date().toISOString(),
  event: { id: 'l1', communityId: 'g1', provider: 'livekit', title: 'Meditation', status: 'LIVE', doorOpen: false, turnSeconds: 180, startedAt: '', endedAt: null, warningSeconds: 30, callWindowSeconds: 15 },
  host: P('h', 'Evangelist Stanley'), speaking: null, called: null, line: [],
  me: { isHost: false, personId: 'me', handId: null, status: null, position: null }, listening: 4, ...over,
});
const off = { app: null, youtube: null, canSwitch: false, lastYoutube: null };
const app = (id = 'l1') => ({ ...off, app: { id, provider: 'livekit' } });
const turnOn = vi.fn(async (_b: unknown) => {});
const turnOff = vi.fn(async () => {});
const view = (live: typeof off | ReturnType<typeof app> | Record<string, unknown>) => <RoomLive live={live as never} communityId="g1" turnOn={turnOn} turnOff={turnOff} />;

beforeEach(() => {
  recorder.start.mockReset().mockReturnValue(recorder.stop);
  recorder.stop.mockReset();
  state = base();
  sound.status = 'idle';
  sound.join.mockClear();
  Object.values(api).forEach((f) => f.mockReset().mockResolvedValue({}));
  api.providers.mockResolvedValue({ providers: [{ id: 'livekit', label: 'LiveKit', configured: true, isDefault: true }, { id: 'agora', label: 'Agora', configured: true, isDefault: false }, { id: 'daily', label: 'Daily', configured: false, isDefault: false }] });
  api.join.mockResolvedValue({ role: 'listener', provider: 'livekit' });
  turnOn.mockReset().mockResolvedValue(undefined);
  turnOff.mockClear();
});

describe('the live switch', () => {
  it('members never see it; with the live off the room is as before', () => {
    const { container } = render(view(off));
    expect(container).toBeEmptyDOMElement();
  });

  it('goes live in our app with the chosen sound service', async () => {
    render(view({ ...off, canSwitch: true }));
    expect(screen.getByTestId('live-switch-state')).toHaveTextContent('LIVE OFF');
    fireEvent.click(await screen.findByRole('radio', { name: 'Agora' }));
    expect(screen.queryByRole('radio', { name: 'Daily' })).toBeNull();
    fireEvent.click(screen.getByTestId('live-on-app'));
    await waitFor(() => expect(turnOn).toHaveBeenCalledWith({ by: 'app', provider: 'agora' }));
  });

  it('goes live by YouTube with a link, says when the link is wrong, and turns the live off', async () => {
    turnOn.mockRejectedValueOnce(new ApiError(400, 'This is not a YouTube link.', 'BAD_LINK'));
    const { rerender } = render(view({ ...off, canSwitch: true }));
    fireEvent.click(screen.getByTestId('live-on-youtube'));
    fireEvent.change(screen.getByTestId('live-link'), { target: { value: 'hello' } });
    fireEvent.click(screen.getByTestId('live-link-go'));
    expect(await screen.findByRole('alert')).toHaveTextContent('not a YouTube link');
    fireEvent.change(screen.getByTestId('live-link'), { target: { value: 'https://youtube.com/live/dQw4w9WgXcQ' } });
    fireEvent.click(screen.getByTestId('live-link-go'));
    await waitFor(() => expect(turnOn).toHaveBeenLastCalledWith({ by: 'youtube', link: 'https://youtube.com/live/dQw4w9WgXcQ' }));
    await act(async () => rerender(view({ ...off, youtube: 'dQw4w9WgXcQ', canSwitch: true, lastYoutube: 'dQw4w9WgXcQ' })));
    expect(screen.getByTestId('live-switch-state')).toHaveTextContent('LIVE ON');
    // The teacher's own phone does not play it.
    expect(screen.queryByTestId('youtube-live')).toBeNull();
    fireEvent.click(screen.getByTestId('live-off'));
    await waitFor(() => expect(turnOff).toHaveBeenCalled());
  });
});

describe('the live for the people in the room', () => {
  it('YouTube shows at the top, with a way to open it in YouTube', () => {
    render(view({ ...off, youtube: 'dQw4w9WgXcQ' }));
    expect(screen.getByTitle('The live')).toHaveAttribute('src', expect.stringContaining('/embed/dQw4w9WgXcQ'));
    expect(screen.getByText('Open in YouTube')).toHaveAttribute('href', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  });

  it('one tap joins; the next live of the evening starts by itself', async () => {
    const { rerender } = render(view(app('l1')));
    expect(sound.join).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('room-live-join'));
    await waitFor(() => expect(sound.join).toHaveBeenCalledTimes(1));
    await act(async () => rerender(view(off)));
    await act(async () => rerender(view(app('l2'))));
    await waitFor(() => expect(sound.join).toHaveBeenCalledTimes(2));
    expect(api.join).toHaveBeenLastCalledWith('l2');
  });

  it('everybody can speak: each their own button; muted: told to listen', () => {
    sound.status = 'connected';
    sound.micOn = false;
    state = base({ event: { ...base().event, openMics: true } });
    const { rerender } = render(view(app()));
    fireEvent.click(screen.getByRole('button', { name: /Turn my microphone on/ }));
    expect(sound.setMic).toHaveBeenCalledWith(true);
    state = base();
    rerender(view(app()));
    expect(screen.queryByTestId('live-own-mic')).toBeNull();
    expect(screen.getByTestId('live-muted')).toHaveTextContent('The microphones are off');
    expect(screen.getByTestId('turn-ask')).toHaveTextContent('I want to speak');
  });

  it('the host has the one button here, without a second "End" button', () => {
    sound.status = 'connected';
    state = base({ me: { isHost: true, personId: 'h', handId: null, status: null, position: null }, listeners: [] });
    render(view({ ...app(), canSwitch: true }));
    expect(screen.getByTestId('live-mics-switch')).toHaveTextContent('Turn on all microphones');
    expect(screen.queryByText('End the event')).toBeNull();
  });
});

describe('a weak network, and playing a recording to everyone', () => {
  const sent = { id: 's1', name: 'Ruth Example', durationMs: 72_000, createdAt: new Date().toISOString() };
  const voices = (over: Partial<RoomVoices> = {}): RoomVoices => ({ record: null, sent: [], play: vi.fn(async () => {}), playing: null, ...over });
  const withVoices = (v: RoomVoices, live: Record<string, unknown> = app()) => <RoomLive live={live as never} communityId="g1" turnOn={turnOn} turnOff={turnOff} voices={v} />;

  it('offers to record instead, also before joining the live', () => {
    const record = vi.fn();
    render(withVoices(voices({ record })));
    fireEvent.click(screen.getByRole('button', { name: /My network is weak: record instead/ }));
    expect(record).toHaveBeenCalled();
  });

  it('the live microphone goes off while they record', async () => {
    sound.status = 'connected';
    sound.micOn = true;
    state = base({ event: { ...base().event, openMics: true } });
    render(<><Recording on />{withVoices(voices())}</>);
    await waitFor(() => expect(sound.setMic).toHaveBeenCalledWith(false));
  });

  it('the host sees what was sent and plays it to everyone, muting first; their own microphone is off while it plays, then on again', async () => {
    sound.status = 'connected';
    sound.micOn = true;
    state = base({ me: { isHost: true, personId: 'h', handId: null, status: null, position: null }, listeners: [] });
    const v = voices({ sent: [sent] });
    const { rerender } = render(withVoices(v, { ...app(), canSwitch: true }));
    expect(screen.getByTestId('live-sent')).toHaveTextContent('Ruth Example · 1:12');
    fireEvent.click(screen.getByRole('button', { name: /Play to everyone/ }));
    await waitFor(() => expect(v.play).toHaveBeenCalledWith('s1'));
    expect(api.openMics).toHaveBeenCalledWith('l1', false);
    await act(async () => rerender(withVoices(voices({ sent: [sent], playing: 's1' }), { ...app(), canSwitch: true })));
    expect(sound.setMic).toHaveBeenLastCalledWith(false);
    sound.micOn = false;
    await act(async () => rerender(withVoices(voices({ sent: [sent], playing: null }), { ...app(), canSwitch: true })));
    expect(sound.setMic).toHaveBeenLastCalledWith(true);
  });

  it('a member never sees what others sent in the live card', () => {
    sound.status = 'connected';
    render(withVoices(voices({ sent: [sent] })));
    expect(screen.queryByTestId('live-sent')).toBeNull();
  });
});

function Recording({ on }: { on: boolean }) {
  useQuietWhile(on);
  return null;
}

describe('recording and the live', () => {
  it('silences the live on this phone only while its person records', async () => {
    sound.status = 'connected';
    sound.setQuiet.mockClear();
    const page = (live: unknown, on: boolean) => <><RoomLive live={live as never} communityId="g1" turnOn={turnOn} turnOff={turnOff} /><Recording on={on} /></>;
    const { rerender } = render(page(app(), false));
    expect(sound.setQuiet).toHaveBeenLastCalledWith(false);
    rerender(page(app(), true));
    expect(sound.setQuiet).toHaveBeenLastCalledWith(true);
    // The YouTube player is taken away meanwhile, and comes back.
    rerender(page({ ...off, youtube: 'dQw4w9WgXcQ' }, true));
    expect(screen.queryByTitle('The live')).toBeNull();
    rerender(page({ ...off, youtube: 'dQw4w9WgXcQ' }, false));
    expect(screen.getByTitle('The live')).toBeInTheDocument();
  });

  const room = (over: Partial<RoomInfo> = {}): RoomInfo => ({
    step: 'SHARING', stepAt: null, closedAt: null, serverNow: new Date().toISOString(), sharingsOn: true, topicsOn: false, listening: 7, contributionsOpen: true, topicsOpen: false, meditationEndsAt: null,
    reactions: { AMEN: 0, POWER: 0, GLORY: 0, LOVE: 0 }, recentReactions: [], comments: [], myWord: null, closingWord: null, ordered: true, leaderWords: [], me: { minutes: 1, required: 30, counted: false, amen: false, reacted: false }, canLead: false,
    queue: { paused: false, heads: { en: null, fr: null }, items: [], suspended: [] }, live: { ...off, youtube: 'dQw4w9WgXcQ' },
    recordings: [{ id: 'r1', part: 1, videoId: null, ready: true, durationMs: 1_390_000, createdAt: new Date().toISOString() }, { id: 'r2', part: 2, videoId: 'dQw4w9WgXcQ', ready: true, durationMs: null, createdAt: new Date().toISOString() }, { id: 'r3', part: 3, videoId: null, ready: false, durationMs: null, createdAt: new Date().toISOString() }], ...over,
  });
  const show = (r: RoomInfo) => (
    <MemoryRouter>
      <GatheringRoom info={{ eventId: 'e1', startsAt: new Date(Date.now() - 600_000).toISOString(), endsAt: new Date(Date.now() + 3_600_000).toISOString(), rounds: [], topics: [], leaders: [], sharingOpen: true, room: r, canLead: r.canLead } as unknown as GatheringInfo} onInfo={() => {}} onRefresh={async () => {}} onClose={() => {}} canRemoveAll={false} />
    </MemoryRouter>
  );

  it('the page says only "listen to the live", and recording opens when the live is off; prayer points are as before', () => {
    const { rerender } = render(show(room()));
    expect(screen.getByTestId('room-live')).toHaveTextContent('7 people here');
    expect(screen.getByTestId('now-line')).toHaveTextContent('listen to the live');
    expect(screen.queryByTestId('room-status')).toBeNull();
    expect(screen.queryByTestId('room-banner')).toBeNull();
    expect(screen.queryByTestId('share-guide')).toBeNull();
    expect(screen.queryByTestId('gathering-share')).toBeNull();
    expect(screen.getByTestId('share-in-live')).toHaveTextContent('when the live is over');

    rerender(show(room({ step: 'TOPICS', topicsOpen: true })));
    expect(screen.getByTestId('room-banner')).toHaveTextContent('Prayer topics');

    rerender(show(room({ live: off })));
    expect(screen.getByTestId('room-status')).toHaveTextContent('Everyone is sharing');
    expect(screen.getByTestId('now-line')).toHaveTextContent('Speak for 5 minutes at most');
    expect(screen.queryByTestId('share-in-live')).toBeNull();
    expect(screen.getByTestId('gathering-share')).toBeInTheDocument();
  });

  it('whoever comes later finds the live teachings, first to last; not while a live is on', () => {
    const { rerender } = render(show(room()));
    expect(screen.queryByTestId('live-teachings')).toBeNull();
    rerender(show(room({ live: off })));
    expect(screen.getByTestId('live-teaching-1')).toHaveTextContent('Live teaching · Part 1');
    expect(screen.getByTestId('live-teaching-1')).toHaveTextContent('23:10');
    expect(screen.getByTestId('live-teaching-3')).toHaveTextContent('Getting ready');
    fireEvent.click(screen.getByText(/Watch/));
    expect(screen.getByTitle('Live teaching · Part 2')).toHaveAttribute('src', expect.stringContaining('/embed/dQw4w9WgXcQ'));
  });
});

describe('the recording of the live', () => {
  const recorded = { ...off, app: { id: 'l1', provider: 'livekit', recorded: true } };
  const asHost = () => base({ me: { isHost: true, personId: 'h', handId: null, status: null, position: null }, listeners: [] });

  it('everyone is told; only the host\'s page records, from when its sound is on until the live is off', () => {
    const { rerender, unmount } = render(view(recorded));
    expect(screen.getByTestId('room-live-recorded')).toHaveTextContent('This live is recorded');
    sound.status = 'connected';
    rerender(view(recorded));
    expect(recorder.start).not.toHaveBeenCalled();
    unmount();

    sound.status = 'idle';
    state = asHost();
    const mine = render(view({ ...recorded, canSwitch: true }));
    expect(recorder.start).not.toHaveBeenCalled();
    sound.status = 'connected';
    mine.rerender(view({ ...recorded, canSwitch: true }));
    expect(recorder.start).toHaveBeenCalledTimes(1);
    // The sound drops for a moment: still the same recording.
    sound.status = 'idle';
    mine.rerender(view({ ...recorded, canSwitch: true }));
    expect(recorder.stop).not.toHaveBeenCalled();
    mine.rerender(view({ ...off, canSwitch: true }));
    expect(recorder.stop).toHaveBeenCalledTimes(1);
    expect(recorder.start).toHaveBeenCalledTimes(1);
  });

  it('a host whose phone cannot record is told so', () => {
    recorder.start.mockReturnValue(null);
    sound.status = 'connected';
    state = asHost();
    render(view({ ...recorded, canSwitch: true }));
    expect(screen.getByTestId('room-live-recorded')).toHaveTextContent('cannot record the live');
  });
});
