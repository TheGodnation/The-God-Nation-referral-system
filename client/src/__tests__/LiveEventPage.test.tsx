import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import type { LiveState } from '../lib/liveEvent';

// The live event screen: what a listener, a person who was called, a speaker and the host see, and what their buttons ask the server.
let state: LiveState | null = null;
let error: { status: number; message: string } | null = null;
const refresh = vi.fn(async () => {});
const api = vi.hoisted(() => ({ here: vi.fn(), start: vi.fn(), join: vi.fn(), raise: vi.fn(), lower: vi.fn(), startTurn: vi.fn(), door: vi.fn(), next: vi.fn(), call: vi.fn(), stop: vi.fn(), extend: vi.fn(), turnSeconds: vi.fn(), remove: vi.fn(), end: vi.fn(), openMics: vi.fn(), letSpeak: vi.fn(), mute: vi.fn(), sendCaption: vi.fn() }));
const room = vi.hoisted(() => ({ status: 'connected' as 'idle' | 'connecting' | 'connected' | 'error', talking: new Set<string>(), micOn: false, error: '', join: vi.fn(async () => {}), leave: vi.fn(), setMic: vi.fn(async () => true), soundBlocked: false, playSound: vi.fn() }));

vi.mock('../lib/liveEvent', async (orig) => {
  const real = await orig<typeof import('../lib/liveEvent')>();
  return {
    ...real,
    liveApi: api,
    useLiveEvent: () => ({ state, error, refresh, secondsLeft: (e: string | null) => (e ? Math.max(0, Math.ceil((Date.parse(e) - Date.parse(state!.serverNow)) / 1000)) : null), startLeft: (e: string | null) => (e ? Math.max(0, Math.ceil((Date.parse(e) - Date.parse(state!.serverNow)) / 1000)) : null) }),
    useCurrentLive: () => null,
  };
});
vi.mock('../lib/useLiveRoom', () => ({ useLiveRoom: () => room }));
let captionLines: import('../lib/useLiveCaptions').Caption[] = [];
let captionChoice: 'en' | 'fr' | 'off' = 'en';
const setCaptionChoice = vi.fn();
vi.mock('../lib/useLiveCaptions', () => ({ useLiveCaptions: () => captionLines, useCaptionChoice: () => [captionChoice, setCaptionChoice] }));
const senderOpts = vi.hoisted(() => ({ last: null as null | { active: boolean } }));
vi.mock('../lib/useCaptionSender', () => ({ useCaptionSender: (o: { active: boolean }) => { senderOpts.last = o; } }));

const NOW = '2026-12-26T20:00:00.000Z';
const at = (s: number) => new Date(Date.parse(NOW) + s * 1000).toISOString();
const P = (id: string, name: string) => ({ personId: id, name, photoUrl: null });
const base = (over: Partial<LiveState> = {}): LiveState => ({
  serverNow: NOW,
  event: { id: 'e1', communityId: 'g1', provider: 'livekit', title: 'Evening prayer', status: 'LIVE', doorOpen: false, turnSeconds: 180, startedAt: NOW, endedAt: null, warningSeconds: 30, callWindowSeconds: 15 },
  host: P('h', 'Evangelist Stanley'),
  speaking: null,
  called: null,
  line: [],
  me: { isHost: false, personId: 'me', handId: null, status: null, position: null },
  listening: 41,
  ...over,
});

async function show() {
  const { MemberLiveEventPage } = await import('../pages/MemberLiveEventPage');
  return render(
    <MemoryRouter initialEntries={['/member/live/e1']}>
      <Routes>
        <Route path="/member/live/:eventId" element={<MemberLiveEventPage />} />
        <Route path="/member/chats" element={<div>chats</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  state = base();
  error = null;
  captionLines = [];
  captionChoice = 'en';
  setCaptionChoice.mockClear();
  room.status = 'connected';
  room.micOn = false;
  room.error = '';
  room.soundBlocked = false;
  room.playSound.mockClear();
  Object.values(api).forEach((f) => f.mockReset().mockResolvedValue({}));
  room.setMic.mockClear();
  room.join.mockClear();
  refresh.mockClear();
});

describe('the live event: a listener', () => {
  it('has to tap to join (the phone only allows sound after a tap), then the host\'s microphone is not theirs', async () => {
    room.status = 'idle';
    api.join.mockResolvedValue({ url: 'wss://x', token: 't', role: 'listener' });
    await show();
    fireEvent.click(screen.getByRole('button', { name: /Join the live/ }));
    await waitFor(() => expect(room.join).toHaveBeenCalledWith({ url: 'wss://x', token: 't', role: 'listener' }, { speak: false, freshPass: expect.any(Function) }));
  });

  it('muted by the host: told to listen, with no door, hand or turn to understand', async () => {
    await show();
    expect(screen.getByTestId('live-muted')).toHaveTextContent('The microphones are off. Please listen.');
    expect(screen.queryByText(/door|time per turn/i)).toBeNull();
  });
});

describe('the live event: the host', () => {
  const me = { isHost: true, personId: 'h', handId: null, status: null, position: null };

  it('sees who is in the live, mutes their own microphone, and ends the event after asking', async () => {
    state = base({ me, listening: 2, listeners: [P('a', 'Grace Nkwain'), P('b', 'Samuel Tabe')] });
    room.micOn = true;
    await show();
    expect(screen.getByTestId('live-people')).toHaveTextContent('In the live: 2');
    expect(screen.getByTestId('live-people')).toHaveTextContent('Grace');
    for (const gone of [/Door/, /Time per turn/, /HANDS RAISED/i, /The line is empty/]) expect(screen.queryByText(gone)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Microphone on/ }));
    expect(room.setMic).toHaveBeenCalledWith(false);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: /End the event/ }));
    await waitFor(() => expect(api.end).toHaveBeenCalledWith('e1'));
  });
});

describe('the live event: speaking in turn, while muted', () => {
  const N = (n: string, name: string, pos: number) => ({ ...P(n, name), handId: `h-${n}`, position: pos, invited: false });
  const me = (status: 'WAITING' | 'CALLED' | 'SPEAKING' | null, position: number | null = null) => ({ isHost: false, personId: 'me', handId: status ? 'h-me' : null, status, position });
  const turn = (n: string, name: string) => ({ ...P(n, name), handId: `h-${n}`, invited: false, endsAt: null, secondsLeft: null, startsBefore: null });

  it('one button asks to speak', async () => {
    await show();
    fireEvent.click(screen.getByRole('button', { name: /I want to speak/ }));
    await waitFor(() => expect(api.raise).toHaveBeenCalledWith('e1'));
  });

  it('the next person is told to get ready, sees the order, and can take their name off', async () => {
    state = base({ speaking: turn('a', 'Marie Example'), line: [N('me', 'Paul Example', 1), N('c', 'Ruth Example', 2)], me: me('WAITING', 1) });
    await show();
    expect(screen.getByText('You are next. Get ready.')).toBeTruthy();
    expect(screen.getByText('After Marie, it is you.')).toBeTruthy();
    expect(screen.getByTestId('live-line')).toHaveTextContent('Ruth Example');
    fireEvent.click(screen.getByRole('button', { name: /take my name off/ }));
    await waitFor(() => expect(api.lower).toHaveBeenCalledWith('e1'));
  });

  it('called: their turn starts when they tap, and only then the microphone goes on; no clock is shown', async () => {
    state = base({ called: turn('me', 'Marie Example'), me: me('CALLED') });
    await show();
    expect(screen.getByText('Marie, it is your turn')).toBeTruthy();
    expect(room.setMic).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Turn on my microphone and speak/ }));
    await waitFor(() => expect(room.setMic).toHaveBeenCalledWith(true));
    expect(api.startTurn).toHaveBeenCalledWith('e1');
    expect(screen.queryByText(/seconds|0:00/)).toBeNull();
  });

  it('speaking: says they are heard, and they can finish', async () => {
    room.micOn = true;
    state = base({ speaking: turn('me', 'Marie Example'), me: me('SPEAKING') });
    await show();
    expect(screen.getByText('You are speaking. Everyone hears you.')).toBeTruthy();
    expect(room.setMic).not.toHaveBeenCalled(); // muted does not switch off the person whose turn it is
    fireEvent.click(screen.getByRole('button', { name: /I have finished/ }));
    await waitFor(() => expect(api.lower).toHaveBeenCalledWith('e1'));
  });

  it('the host: lets the first speak, then one button ends a turn and calls the next', async () => {
    const host = { isHost: true, personId: 'h', handId: null, status: null, position: null };
    state = base({ me: host, line: [N('a', 'Marie Example', 1), N('b', 'Paul Example', 2)], listeners: [] });
    const view = await show();
    expect(screen.getByTestId('live-line')).toHaveTextContent('Marie Example');
    fireEvent.click(screen.getByRole('button', { name: /Let Marie speak/ }));
    await waitFor(() => expect(api.letSpeak).toHaveBeenCalledWith('e1', 'a'));
    view.unmount();
    state = base({ me: host, speaking: turn('a', 'Marie Example'), line: [N('b', 'Paul Example', 1)], listeners: [] });
    const second = await show();
    expect(screen.getByTestId('live-all-mics')).toHaveTextContent('Marie is speaking');
    fireEvent.click(screen.getByRole('button', { name: /Marie is done: let Paul speak/ }));
    await waitFor(() => expect(api.letSpeak).toHaveBeenLastCalledWith('e1', 'b'));
    // While one person has the word, the host can also give it back to everybody.
    expect(screen.getByTestId('live-mics-open')).toHaveTextContent('Turn on all microphones');
    fireEvent.click(screen.getByRole('button', { name: /Mute everybody/ }));
    await waitFor(() => expect(api.openMics).toHaveBeenCalledWith('e1', false));
    second.unmount();
    state = base({ me: host, speaking: turn('a', 'Marie Example'), listeners: [] });
    await show();
    fireEvent.click(screen.getByRole('button', { name: /Marie is done/ }));
    await waitFor(() => expect(api.stop).toHaveBeenCalledWith('e1'));
  });
});

describe('the live event: other states', () => {
  it('says the event ended and offers the way back', async () => {
    state = base({ event: { ...base().event, status: 'ENDED' } });
    await show();
    expect(screen.getByText('The live event has ended.')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Back to the chat/ })).toBeTruthy();
  });
  it('says plainly when the person is not a member of the group', async () => {
    state = null;
    error = { status: 403, message: 'x' };
    await show();
    expect(screen.getByText(/for the members of this group/)).toBeTruthy();
  });
});

describe('the live event: captions', () => {
  const line = (id: number, lang: 'en' | 'fr', original: string, en: string, fr: string) => ({ id, speakerPersonId: 'a', speakerName: 'Julie', lang, original, en, fr, createdAt: NOW });

  it('shows the newest line in the reader\'s language, the original small, and says it is automatic', async () => {
    captionLines = [line(1, 'fr', 'Dieu est fidèle.', 'God is faithful.', 'Dieu est fidèle.')];
    await show();
    expect(screen.getByText('God is faithful.')).toBeTruthy();
    expect(screen.getByText('Dieu est fidèle.')).toBeTruthy();
    expect(screen.getByText(/Automatic translation/)).toBeTruthy();
  });

  it('a French reader sees the French text, and a line already in their language shows no second copy', async () => {
    captionChoice = 'fr';
    captionLines = [line(1, 'en', 'Be still.', 'Be still.', 'Restez tranquille.'), line(2, 'fr', 'Amen.', 'Amen.', 'Amen.')];
    await show();
    expect(screen.getByText('Restez tranquille.')).toBeTruthy();
    expect(screen.getAllByText('Amen.').length).toBe(1);
  });

  it('lets the reader switch language or turn the captions off', async () => {
    captionLines = [line(1, 'en', 'Be still.', 'Be still.', 'Restez tranquille.')];
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Français' }));
    expect(setCaptionChoice).toHaveBeenCalledWith('fr');
    fireEvent.click(screen.getByRole('button', { name: 'Off' }));
    expect(setCaptionChoice).toHaveBeenCalledWith('off');
  });

  it('shows no text when off, and a waiting note when nothing was said yet', async () => {
    captionChoice = 'off';
    captionLines = [line(1, 'en', 'Be still.', 'Be still.', 'Restez tranquille.')];
    const { unmount } = await show();
    expect(screen.queryByText('Be still.')).toBeNull();
    unmount();
    captionChoice = 'en';
    captionLines = [];
    await show();
    expect(screen.getByText(/captions will appear here/)).toBeTruthy();
  });

  it('only the host (with the microphone on) sends the clips of their voice', async () => {
    state = base({ me: { isHost: true, personId: 'h', handId: null, status: null, position: null } });
    room.micOn = true;
    await show();
    expect(senderOpts.last?.active).toBe(true);
    room.micOn = false;
    await show();
    expect(senderOpts.last?.active).toBe(false);
    state = base();
    room.micOn = true;
    await show();
    expect(senderOpts.last?.active).toBe(false); // a listener
  });
});

describe('the live event: every microphone open', () => {
  const open = (over: Partial<LiveState> = {}) => base({ event: { ...base().event, openMics: true }, ...over });

  it('joins with one tap, microphone on, and is told so before tapping', async () => {
    state = open();
    room.status = 'idle';
    api.join.mockResolvedValue({ url: 'wss://x', token: 't', role: 'listener', openMics: true });
    await show();
    expect(screen.getByText(/Your microphone will be on/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Join the live/ }));
    await waitFor(() => expect(room.join).toHaveBeenCalledWith(expect.anything(), { speak: true, freshPass: expect.any(Function) }));
  });

  it('switches their own microphone off and on; no hand to raise', async () => {
    state = open();
    room.micOn = true;
    await show();
    expect(screen.queryByTestId('live-muted')).toBeNull();
    expect(room.setMic).not.toHaveBeenCalled(); // theirs to switch: nothing turns it off for them
    fireEvent.click(screen.getByRole('button', { name: /Turn my microphone off/ }));
    expect(room.setMic).toHaveBeenCalledWith(false);
  });

  it('muted by the host: the microphone is switched off by itself', async () => {
    room.micOn = true;
    await show();
    await waitFor(() => expect(room.setMic).toHaveBeenCalledWith(false));
    expect(screen.queryByTestId('live-own-mic')).toBeNull();
  });

  it('where the phone holds the sound back, one tap lets it be heard', async () => {
    state = open();
    room.soundBlocked = true;
    await show();
    fireEvent.click(screen.getByRole('button', { name: /Tap here to hear/ }));
    expect(room.playSound).toHaveBeenCalled();
  });

  it('the host has one button: it says what is so now and what a tap does', async () => {
    const me = { isHost: true, personId: 'h', handId: null, status: null, position: null };
    state = open({ me, listeners: [P('a', 'Grace Nkwain')] });
    const view = await show();
    expect(screen.getByTestId('live-all-mics')).toHaveTextContent('Everybody can speak now');
    fireEvent.click(screen.getByRole('button', { name: /Mute everybody/ }));
    await waitFor(() => expect(api.openMics).toHaveBeenCalledWith('e1', false));
    view.unmount();
    state = base({ me, listeners: [] });
    await show();
    expect(screen.getByTestId('live-all-mics')).toHaveTextContent('Only you are heard');
    fireEvent.click(screen.getByRole('button', { name: /Turn on all microphones/ }));
    await waitFor(() => expect(api.openMics).toHaveBeenLastCalledWith('e1', true));
  });

  const host = { isHost: true, personId: 'h', handId: null, status: null, position: null };

  it('the host taps a person to mute them, or to let them speak', async () => {
    state = open({ me: host, listeners: [{ ...P('a', 'Grace Nkwain'), canSpeak: true }, { ...P('b', 'Samuel Tabe'), canSpeak: false }] });
    await show();
    expect(screen.queryByTestId('live-person')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Grace Nkwain: Mic on' }));
    fireEvent.click(screen.getByRole('button', { name: /Mute Grace/ }));
    await waitFor(() => expect(api.mute).toHaveBeenCalledWith('e1', 'a'));
    fireEvent.click(screen.getByRole('button', { name: 'Samuel Tabe: Muted' }));
    fireEvent.click(screen.getByRole('button', { name: /Let Samuel speak/ }));
    await waitFor(() => expect(api.letSpeak).toHaveBeenCalledWith('e1', 'b'));
    expect(screen.queryByTestId('live-person')).toBeNull();
  });

  it('shows the host whose microphone is on, off or muted', async () => {
    state = open({ me: host, listeners: [{ ...P('a', 'Grace Nkwain'), canSpeak: true, micOn: true }, { ...P('b', 'Samuel Tabe'), canSpeak: true, micOn: false }, { ...P('c', 'Ruth Ayuk'), canSpeak: false, micOn: false }] });
    await show();
    expect(screen.getByTestId('live-mic-count')).toHaveTextContent('1 mic on');
    expect(screen.getByTestId('live-mic-count')).toHaveTextContent('2 off');
    for (const name of ['Grace Nkwain: Mic on', 'Samuel Tabe: Mic off', 'Ruth Ayuk: Muted']) expect(screen.getByRole('button', { name })).toBeInTheDocument();
  });

  it('given the word again, the microphone comes on by itself', async () => {
    const view = await show(); // everybody muted
    expect(room.setMic).not.toHaveBeenCalledWith(true);
    state = open();
    const { MemberLiveEventPage } = await import('../pages/MemberLiveEventPage');
    view.rerender(
      <MemoryRouter initialEntries={['/member/live/e1']}>
        <Routes>
          <Route path="/member/live/:eventId" element={<MemberLiveEventPage />} />
        </Routes>
      </MemoryRouter>,
    );
    await waitFor(() => expect(room.setMic).toHaveBeenCalledWith(true));
  });

  it('muted alone while the others talk: told so, and may ask for the word', async () => {
    room.micOn = true;
    state = open({ me: { isHost: false, personId: 'me', handId: null, status: null, position: null, muted: true } });
    await show();
    expect(screen.getByTestId('live-muted')).toHaveTextContent('The host has muted your microphone');
    await waitFor(() => expect(room.setMic).toHaveBeenCalledWith(false));
    fireEvent.click(screen.getByRole('button', { name: /I want to speak/ }));
    await waitFor(() => expect(api.raise).toHaveBeenCalledWith('e1'));
  });
});
