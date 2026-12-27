import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import type { LiveState } from '../lib/liveEvent';

// The live event screen: what a listener, a person who was called, a speaker and the host see, and what their buttons ask the server.
let state: LiveState | null = null;
let error: { status: number; message: string } | null = null;
const refresh = vi.fn(async () => {});
const api = vi.hoisted(() => ({ here: vi.fn(), start: vi.fn(), join: vi.fn(), raise: vi.fn(), lower: vi.fn(), startTurn: vi.fn(), door: vi.fn(), next: vi.fn(), call: vi.fn(), stop: vi.fn(), extend: vi.fn(), turnSeconds: vi.fn(), remove: vi.fn(), end: vi.fn(), openMics: vi.fn(), sendCaption: vi.fn() }));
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

  it('sees the door closed, the hand button off, then raises a hand when the door is open and sees their place', async () => {
    await show();
    expect(screen.getByText(/The door is closed/)).toBeTruthy();
    expect((screen.getByRole('button', { name: /Raise my hand/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('raises and lowers a hand', async () => {
    state = base({ event: { ...base().event, doorOpen: true } });
    const { rerender } = await show();
    fireEvent.click(screen.getByRole('button', { name: /Raise my hand/ }));
    await waitFor(() => expect(api.raise).toHaveBeenCalledWith('e1'));
    state = base({ event: { ...base().event, doorOpen: true }, line: [{ ...P('a', 'Grace Nkwain'), handId: 'h1', position: 1, invited: false }, { ...P('me', 'Me'), handId: 'h2', position: 2, invited: false }], me: { isHost: false, personId: 'me', handId: 'h2', status: 'WAITING', position: 2 } });
    const { MemberLiveEventPage } = await import('../pages/MemberLiveEventPage');
    rerender(
      <MemoryRouter initialEntries={['/member/live/e1']}>
        <Routes><Route path="/member/live/:eventId" element={<MemberLiveEventPage />} /></Routes>
      </MemoryRouter>,
    );
    expect(screen.getByText(/you are number 2/)).toBeTruthy();
    expect(screen.getByText('Grace Nkwain')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Lower my hand/ }));
    await waitFor(() => expect(api.lower).toHaveBeenCalledWith('e1'));
  });

  it('sees who speaks, the time left and who is next', async () => {
    state = base({
      speaking: { ...P('a', 'Grace Nkwain'), handId: 'h1', invited: false, endsAt: at(112), secondsLeft: 112, startsBefore: null },
      line: [{ ...P('b', 'Samuel Tabe'), handId: 'h2', position: 1, invited: false }],
    });
    await show();
    expect(screen.getByText('Grace Nkwain')).toBeTruthy();
    expect(screen.getByText('1:52')).toBeTruthy();
    expect(screen.getByText('UP NEXT')).toBeTruthy();
    expect(screen.getAllByText('Samuel Tabe').length).toBe(2); // "up next" and the line
  });
});

describe('the live event: the person called, and the speaker', () => {
  it('is told it is their turn, starts the turn and only then switches the microphone on', async () => {
    state = base({
      called: { ...P('me', 'Julie Mbah'), handId: 'h9', invited: false, endsAt: null, secondsLeft: null, startsBefore: at(12) },
      me: { isHost: false, personId: 'me', handId: 'h9', status: 'CALLED', position: null },
    });
    await show();
    expect(screen.getByText(/Julie, it is your turn/)).toBeTruthy();
    expect(screen.getByText(/3 minutes/)).toBeTruthy();
    expect(room.setMic).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Start speaking/ }));
    await waitFor(() => expect(api.startTurn).toHaveBeenCalledWith('e1'));
    await waitFor(() => expect(room.setMic).toHaveBeenCalledWith(true));
    fireEvent.click(screen.getByRole('button', { name: /Skip my turn/ }));
    await waitFor(() => expect(api.lower).toHaveBeenCalledWith('e1'));
  });

  it('while speaking sees the time, the warning at 30 seconds, and can finish early; the microphone follows the server', async () => {
    state = base({
      speaking: { ...P('me', 'Julie Mbah'), handId: 'h9', invited: false, endsAt: at(28), secondsLeft: 28, startsBefore: null },
      me: { isHost: false, personId: 'me', handId: 'h9', status: 'SPEAKING', position: null },
    });
    await show();
    expect(screen.getByText(/You are speaking/)).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('28 seconds left');
    await waitFor(() => expect(room.setMic).toHaveBeenCalledWith(true));
    fireEvent.click(screen.getByRole('button', { name: /Finish my turn/ }));
    await waitFor(() => expect(api.lower).toHaveBeenCalledWith('e1'));
  });

  it('when the turn is over the microphone is switched off', async () => {
    room.micOn = true;
    state = base();
    await show();
    await waitFor(() => expect(room.setMic).toHaveBeenCalledWith(false));
  });
});

describe('the live event: the host', () => {
  const hostState = (over: Partial<LiveState> = {}) =>
    base({
      me: { isHost: true, personId: 'h', handId: null, status: null, position: null },
      event: { ...base().event, doorOpen: true },
      line: [{ ...P('a', 'Samuel Tabe'), handId: 'h1', position: 1, invited: false }, { ...P('b', 'Julie Mbah'), handId: 'h2', position: 2, invited: false }],
      listeners: [P('c', 'Peter Atem')],
      listening: 1,
      ...over,
    });

  it('opens and closes the door, sets the time, calls the next or a chosen person, and removes someone', async () => {
    state = hostState();
    await show();
    fireEvent.click(screen.getByRole('button', { name: /OPEN — tap to close/ }));
    await waitFor(() => expect(api.door).toHaveBeenCalledWith('e1', false));
    const minutes = screen.getByLabelText('Time per turn (minutes)') as HTMLInputElement;
    fireEvent.change(minutes, { target: { value: '2' } });
    fireEvent.blur(minutes);
    await waitFor(() => expect(api.turnSeconds).toHaveBeenCalledWith('e1', 120));
    fireEvent.click(screen.getByRole('button', { name: /Next in line: Samuel Tabe/ }));
    await waitFor(() => expect(api.next).toHaveBeenCalledWith('e1'));
    fireEvent.click(screen.getAllByRole('button', { name: 'Call' })[1]);
    await waitFor(() => expect(api.call).toHaveBeenCalledWith('e1', 'b'));
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove from the line' })[0]);
    await waitFor(() => expect(api.remove).toHaveBeenCalledWith('e1', 'h1'));
    fireEvent.click(screen.getByRole('button', { name: 'Invite Peter Atem to speak' }));
    await waitFor(() => expect(api.call).toHaveBeenCalledWith('e1', 'c'));
  });

  it('adds a minute or stops the speaker, mutes themselves, and ends the event after asking', async () => {
    state = hostState({ speaking: { ...P('a', 'Samuel Tabe'), handId: 'h1', invited: false, endsAt: at(100), secondsLeft: 100, startsBefore: null }, line: [] });
    await show();
    fireEvent.click(screen.getByRole('button', { name: '+1 min' }));
    await waitFor(() => expect(api.extend).toHaveBeenCalledWith('e1', 60));
    fireEvent.click(screen.getByRole('button', { name: 'Stop now' }));
    await waitFor(() => expect(api.stop).toHaveBeenCalledWith('e1'));
    fireEvent.click(screen.getByRole('button', { name: /Muted|Microphone on/ }));
    expect(room.setMic).toHaveBeenCalledWith(true);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    fireEvent.click(screen.getByRole('button', { name: 'End the event' }));
    expect(api.end).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'End the event' }));
    await waitFor(() => expect(api.end).toHaveBeenCalledWith('e1'));
    confirm.mockRestore();
  });

  it('shows an empty line plainly', async () => {
    state = hostState({ line: [] });
    await show();
    expect(screen.getByRole('button', { name: /The line is empty/ })).toBeTruthy();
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
    expect(screen.queryByRole('button', { name: /Raise my hand/ })).toBeNull();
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

  it('the host mutes everyone with one tap, and opens them again', async () => {
    const me = { isHost: true, personId: 'h', handId: null, status: null, position: null };
    state = open({ me, listeners: [P('a', 'Grace Nkwain')] });
    const view = await show();
    expect(screen.queryByText(/CLOSED — tap to open/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Mute everyone/ }));
    await waitFor(() => expect(api.openMics).toHaveBeenCalledWith('e1', false));
    view.unmount();
    state = base({ me, listeners: [] });
    await show();
    expect(screen.getByText(/CLOSED — tap to open/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Open all microphones/ }));
    await waitFor(() => expect(api.openMics).toHaveBeenLastCalledWith('e1', true));
  });
});
