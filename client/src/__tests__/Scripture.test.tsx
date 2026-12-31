import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ApiError } from '../lib/api';
import { noteHeard } from '../lib/heardVoices';
import { TeachingRatingCard } from '../components/chat/TeachingRatingCard';
import { atTheTime, KeptTeachingSheet, TurnVoiceSheet, TurnWords, type MyTurn } from '../components/chat/ScriptureTurn';
import { ChatComposer } from '../components/chat/ChatComposer';
import { MemberScriptureProgramPage } from '../pages/MemberScriptureProgramPage';
import type { RatingCardInfo } from '../components/chat/types';

// The daily scripture teaching on the screens: the pasted program, the person's own button and choice, and the card with its questions.
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() }));
vi.mock('../lib/api', async (orig) => ({ ...(await orig<typeof import('../lib/api')>()), api }));
vi.mock('../lib/MemberAuthContext', () => ({ useMemberAuth: () => ({ member: { personId: 'me', name: 'Me Example', photoUrl: null } }) }));
const upload = vi.hoisted(() => vi.fn());
vi.mock('../lib/chatMedia', async (orig) => ({ ...(await orig<typeof import('../lib/chatMedia')>()), uploadChatFile: upload }));

beforeEach(() => {
  localStorage.clear();
  Object.values(api).forEach((f) => f.mockReset());
  upload.mockReset().mockResolvedValue({ storageKey: 'k', mimeType: 'audio/webm', byteSize: 9 });
  vi.stubGlobal('confirm', () => true);
});
afterEach(() => vi.unstubAllGlobals());

const q = (n: number) => ({ textEn: `Question ${n}?`, textFr: `Question ${n} ?`, options: ['a', 'b', 'c', 'd'].map((x) => ({ textEn: `${x}${n}`, textFr: `${x}${n}` })) });
const quiz = (over = {}) => ({ turnId: 't1', communityId: 'g1', teacher: 'Marie Example', scripture: 'Psalm 23:1-3', own: false, state: 'OPEN', voice: { attachmentId: 'a1', messageId: 'm1', durationMs: 100_000 }, questions: [q(1), q(2), q(3)], result: null, rewards: { each: 10, allRight: 20 }, ...over });
const card = (over: Partial<RatingCardInfo> = {}): RatingCardInfo => ({
  teacherName: 'Marie Example', topic: 'Psalm 23:1-3', total: 1, counts: { EXCELLENT: 1, VERY_GOOD: 0, GOOD: 0, KEEP_GROWING: 0 }, raters: [{ personId: 'p', name: 'Paul Example', photoUrl: null, level: 'EXCELLENT' }], myLevel: null, coordinator: null, isOwnTeaching: false, canRate: true,
  quiz: { turnId: 't1', state: 'OPEN', answered: 2, mine: null, people: [{ personId: 'p', name: 'Paul Example', photoUrl: null, correct: 3, tokens: 50 }, { personId: 'r', name: 'Ruth Example', photoUrl: null, correct: 2, tokens: 20 }] }, ...over,
});
const show = (info: RatingCardInfo) => render(<MemoryRouter><TeachingRatingCard messageId="c1" initial={info} /></MemoryRouter>);

describe('the card in the group', () => {
  it('shows each person with their remark, their score and their King\'s Tokens, also those who only answered', () => {
    show(card());
    expect(screen.getByText('Excellent', { selector: 'button' })).toBeInTheDocument();
    const [paul, ruth] = within(screen.getByTestId('rating-raters')).getAllByRole('listitem');
    expect(paul).toHaveTextContent('3 out of 3');
    expect(paul).toHaveTextContent('Excellent');
    expect(paul).toHaveTextContent('👑 50');
    expect(ruth).toHaveTextContent('2 out of 3');
    expect(ruth).toHaveTextContent('👑 20');
  });

  it('a leader\'s teaching has no questions: the card is as before', () => {
    show(card({ quiz: undefined }));
    expect(screen.queryByTestId('quiz-open')).toBeNull();
    expect(screen.getByText(/Marie Example has finished teaching Psalm 23:1-3/)).toBeInTheDocument();
  });

  it('the scripture and the teacher are at the top; a remark is chosen and taken back; a long list opens', async () => {
    const many = Array.from({ length: 10 }, (_, i) => ({ personId: `x${i}`, name: `Person ${i}`, photoUrl: null, level: 'GOOD' as const }));
    api.post.mockResolvedValueOnce({ card: card({ myLevel: 'GOOD', raters: many }) }).mockRejectedValueOnce(new ApiError(500, 'No network'));
    show(card({ raters: many }));
    const box = screen.getByTestId('rating-card-c1');
    expect(box).toHaveTextContent("Teaching Program for LeadersPsalm 23:1-3");
    expect(box).toHaveTextContent('Marie Examplehas finished teaching');
    fireEvent.click(screen.getByText('Good', { selector: 'button' }));
    await waitFor(() => expect(screen.getByText('Good', { selector: 'button' })).toHaveAttribute('aria-pressed', 'true'));
    expect(api.post).toHaveBeenLastCalledWith('/api/member/teaching-rota/rate', { messageId: 'c1', level: 'GOOD' });
    fireEvent.click(screen.getByText('Good', { selector: 'button' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No network');
    expect(api.post).toHaveBeenLastCalledWith('/api/member/teaching-rota/rate', { messageId: 'c1', level: null });
    expect(screen.getAllByRole('listitem')).toHaveLength(8);
    fireEvent.click(screen.getByTestId('rating-raters-toggle'));
    expect(screen.getAllByRole('listitem')).toHaveLength(12);
  });

  it('the questions open over the chat once the teaching was listened to, one at a time; then the result, on the card too', async () => {
    noteHeard('a1');
    api.get.mockResolvedValue(quiz());
    api.post.mockResolvedValue(quiz({ result: { correct: 3, tokens: 50 }, questions: [q(1), q(2), q(3)].map((x) => ({ ...x, correctIndex: 1, chosen: 1 })) }));
    show(card());
    fireEvent.click(screen.getByTestId('quiz-open'));
    expect(await screen.findByText('Question 1?')).toBeInTheDocument();
    expect(screen.getByTestId('quiz-next')).toBeDisabled();
    for (const n of [1, 2, 3]) {
      fireEvent.click(screen.getByText(`b${n}`));
      fireEvent.click(screen.getByTestId('quiz-next'));
    }
    expect(await screen.findByText(/50 King's Tokens/)).toBeInTheDocument();
    expect(api.post).toHaveBeenCalledWith('/api/scripture-turns/t1/quiz', { choices: [1, 1, 1] });
    fireEvent.click(screen.getByTestId('quiz-back'));
    expect(screen.getByTestId('quiz-done')).toHaveTextContent('You: 3 out of 3👑 50');
    expect(screen.getByTestId('rating-raters')).toHaveTextContent('Me Example');
  });

  it('whoever has not listened listens first; moving to the end is not listening', async () => {
    api.get.mockImplementation(async (path: string) => (path.endsWith('/quiz') ? quiz() : { url: 'https://files.example/voice' }));
    show(card());
    fireEvent.click(screen.getByTestId('quiz-open'));
    const audio = (await screen.findByLabelText('Marie Example', { selector: 'audio' })) as HTMLAudioElement;
    const at = (s: number) => { Object.defineProperty(audio, 'currentTime', { value: s, configurable: true, writable: true }); fireEvent.timeUpdate(audio); };
    at(1);
    at(99);
    expect(screen.queryByTestId('quiz-question')).toBeNull();
    for (let s = 99; s < 182; s += 1) at(s);
    expect(await screen.findByTestId('quiz-question')).toBeInTheDocument();
  });

  it('while the questions are being made it says so', async () => {
    noteHeard('a1');
    api.get.mockResolvedValue(quiz({ state: 'PREPARING', questions: [] }));
    show(card({ quiz: { ...card().quiz!, state: 'PREPARING' } }));
    fireEvent.click(screen.getByTestId('quiz-open'));
    expect(await screen.findByTestId('quiz-waiting')).toHaveTextContent('being prepared');
  });
});

describe('the person who teaches', () => {
  const turn = (over: Partial<MyTurn> = {}): MyTurn => ({ id: 't1', startsAt: '2027-02-01T05:00:00.000Z', scripture: 'Psalm 23:1-3', guidance: 'Rest.', kept: false, keptMs: null, live: false, maxMs: 420_000, ...over });
  const voice = { blob: new Blob(['x'], { type: 'audio/webm' }), mime: 'audio/webm', ms: 372_000 };
  it('has a yellow microphone beside the ordinary one, to record ahead; nothing else is in the way', () => {
    render(<MemoryRouter><ChatComposer uploadPath="/u" replyTo={null} onCancelReply={() => {}} onSend={async () => true} onPickMedia={() => {}} turn={turn()} /></MemoryRouter>);
    expect(screen.getByTestId('teaching-mic')).toHaveAccessibleName('Record my teaching and keep it');
    expect(screen.getByRole('button', { name: 'Tap to record a voice note' })).toBeInTheDocument();
    expect(screen.getByTestId('teaching-label')).toHaveTextContent('tap the yellow button');
    expect(screen.queryByTestId('teaching-card')).toBeNull();
  });
  it('the yellow button opens the yellow card: the day, the steps and the start; Close puts it away', () => {
    render(<MemoryRouter><ChatComposer uploadPath="/u" replyTo={null} onCancelReply={() => {}} onSend={async () => true} onPickMedia={() => {}} turn={turn({ guide: true })} /></MemoryRouter>);
    fireEvent.click(screen.getByTestId('teaching-mic'));
    const shown = screen.getByTestId('teaching-card');
    expect(shown).toHaveTextContent('Psalm 23:1-3');
    expect(shown).toHaveTextContent('Monday 1 February at 06:00');
    expect(screen.getByTestId('card-guide')).toHaveAttribute('href', '/member/scripture-guide/t1');
    expect(screen.getByTestId('card-live')).toHaveTextContent('tap the blue microphone at 06:00');
    expect(screen.getByTestId('card-start')).toHaveTextContent('Start recording');
    fireEvent.click(screen.getByTestId('card-close'));
    expect(screen.queryByTestId('teaching-card')).toBeNull();
    fireEvent.click(screen.getByTestId('teaching-label'));
    expect(screen.getByTestId('teaching-card')).toBeInTheDocument();
  });
  it('a kept teaching opens from the yellow microphone: it can be made again, and the box closes', async () => {
    const changed = vi.fn();
    render(<MemoryRouter><ChatComposer uploadPath="/u" replyTo={null} onCancelReply={() => {}} onSend={async () => true} onPickMedia={() => {}} turn={turn({ kept: true, keptMs: 372_000 })} onTurnChanged={changed} /></MemoryRouter>);
    fireEvent.click(screen.getByTestId('teaching-mic'));
    expect(screen.getByTestId('my-turn-kept')).toHaveTextContent('6:12');
    fireEvent.click(screen.getByTestId('kept-close'));
    expect(screen.queryByTestId('kept-teaching')).toBeNull();
    fireEvent.click(screen.getByTestId('teaching-mic'));
    fireEvent.click(screen.getByTestId('my-turn-delete'));
    await waitFor(() => expect(changed).toHaveBeenCalled());
    expect(api.delete).toHaveBeenCalledWith('/api/scripture-turns/t1/voice');
  });
  it('the kept box offers the written words to check when they are ready', () => {
    render(<KeptTeachingSheet turn={turn({ kept: true, keptMs: 372_000, words: 'ready' })} onChanged={() => {}} onClose={() => {}} />);
    expect(screen.getByTestId('words-open')).toHaveTextContent('Check your words');
  });
  it('takes the ordinary microphone as the teaching only at their time, however long', () => {
    const at = Date.parse('2027-02-01T05:00:00.000Z');
    const t = turn({ startsAt: '2027-02-01T05:00:00.000Z' });
    expect(atTheTime(t, at - 10 * 60_000)).toBe(true);
    expect(atTheTime(t, at - 20 * 60_000)).toBe(false);
    expect(atTheTime(t, at + 3 * 60 * 60_000)).toBe(false);
  });
  it('lets the teacher check and correct the written words, and save them', async () => {
    const saved = vi.fn();
    api.get.mockResolvedValue({ state: 'ready', words: 'The Sheperd gives rest.' });
    api.put.mockResolvedValue({ ok: true });
    render(<TurnWords turnId="t1" onClose={() => {}} onSaved={saved} />);
    const box = await screen.findByTestId('words-text');
    expect(box).toHaveValue('The Sheperd gives rest.');
    fireEvent.change(box, { target: { value: 'The Shepherd gives rest.' } });
    fireEvent.click(screen.getByTestId('words-save'));
    await waitFor(() => expect(saved).toHaveBeenCalled());
    expect(api.put).toHaveBeenCalledWith('/api/scripture-turns/t1/words', { words: 'The Shepherd gives rest.' });
  });
  it('taught live, it goes at once without a question', async () => {
    const done = vi.fn();
    api.post.mockResolvedValue({ posted: true });
    render(<TurnVoiceSheet turn={turn({ live: true })} voice={voice} kind="now" uploadPath="/up" onDone={done} onClose={() => {}} />);
    expect(screen.getByTestId('turn-sending')).toBeInTheDocument();
    expect(screen.queryByTestId('turn-give')).toBeNull();
    await waitFor(() => expect(done).toHaveBeenCalledWith(true));
    expect(api.post).toHaveBeenCalledTimes(1);
  });
  it('keeps the recording for its time; after a cut it is sent again without a second upload', async () => {
    const done = vi.fn();
    api.post.mockRejectedValueOnce(new ApiError(500, '')).mockResolvedValue({ posted: false });
    render(<TurnVoiceSheet turn={turn()} voice={voice} uploadPath="/up" onDone={done} onClose={() => {}} />);
    expect(screen.getByTestId('turn-give')).toHaveTextContent('Keep it for 06:00');
    fireEvent.click(screen.getByTestId('turn-give'));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('turn-give'));
    await waitFor(() => expect(done).toHaveBeenCalledWith(false));
    expect(upload).toHaveBeenCalledTimes(1);
    expect(api.post).toHaveBeenLastCalledWith('/api/scripture-turns/t1/voice', { storageKey: 'k', mimeType: 'audio/webm', byteSize: 9, durationMs: 372_000 });
  });
  it('recorded with the yellow button after their time, the button sends it now', () => {
    render(<TurnVoiceSheet turn={turn({ live: true })} voice={voice} uploadPath="/up" onDone={() => {}} onClose={() => {}} />);
    expect(screen.getByTestId('turn-give')).toHaveTextContent('Send my teaching now');
  });
});

describe('the program of the National Coordinator', () => {
  const look = (over = {}) => ({ group: 'Test Group', people: 3, teachings: 17, least: 5, most: 6, missingScripture: 0, without: [], toCheck: [], turns: [{ personId: 'a', name: 'Marie Example', date: '2027-02-01', startsAt: '2027-02-01T05:00:00.000Z', scripture: 'Psalm 23:1-3' }], ...over });
  const page = async () => { await act(async () => void render(<MemoryRouter><MemberScriptureProgramPage /></MemoryRouter>)); };
  it('paste, divide, look, fix a name, send: nothing goes out before the last tap', async () => {
    api.get.mockResolvedValue({ groups: [{ id: 'g1', name: 'Test Group' }], turns: [] });
    api.post.mockResolvedValueOnce(look({ toCheck: [{ index: 2, name: 'Ruth Example', candidates: [{ id: 'r1', name: 'Ruth Example' }, { id: 'r2', name: 'Example Ruth' }] }] })).mockResolvedValueOnce(look()).mockResolvedValueOnce({ people: 3, turns: [] });
    await page();
    fireEvent.change(screen.getByTestId('program-text'), { target: { value: 'Marie Example, Psalm 23:1-3' } });
    fireEvent.click(screen.getByTestId('per-day-2')); // Tuesday from 2 to 3
    fireEvent.click(screen.getByTestId('program-divide'));
    expect(await screen.findByTestId('check-2')).toHaveTextContent('Ruth Example');
    expect(api.post.mock.calls[0]).toEqual(['/api/member/scripture-program/preview', expect.objectContaining({ communityId: 'g1', settings: expect.objectContaining({ perDay: [3, 3, 3, 2, 3, 2, 2], times: [360, 780, 1140], days: 30 }) })]);
    expect(screen.getByTestId('program-send')).toBeDisabled();
    fireEvent.click(screen.getByText('Example Ruth'));
    await waitFor(() => expect(screen.getByTestId('program-send')).toBeEnabled());
    expect(api.post.mock.calls[1][1].choices).toEqual({ 2: 'r2' });
    fireEvent.click(screen.getByTestId('program-send'));
    expect(await screen.findByRole('status')).toHaveTextContent('3 people get their message');
    expect(api.post.mock.calls[2][0]).toBe('/api/member/scripture-program');
  });
  it('a teaching to come: listen, hold it back, give another scripture', async () => {
    const turn = { id: 't1', programId: 'p', communityId: 'g1', group: 'Test Group', personId: 'a', name: 'Marie Example', startsAt: '2027-02-01T05:00:00.000Z', scripture: '', guidance: null, status: 'KEPT', voiceMs: 372_000, preparing: false, remarks: 0, answers: 0, questions: [] };
    api.get.mockResolvedValue({ groups: [{ id: 'g1', name: 'Test Group' }], turns: [turn] });
    api.patch.mockResolvedValue({ turns: [{ ...turn, status: 'HELD' }] });
    await page();
    fireEvent.click(within(screen.getByTestId('turn-t1')).getByRole('button', { expanded: false }));
    fireEvent.click(screen.getByTestId('turn-hold'));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/api/member/scripture-program/turns/t1', { held: true }));
    fireEvent.click(within(await screen.findByTestId('turn-t1')).getByRole('button', { expanded: false }));
    fireEvent.change(screen.getByTestId('turn-scripture'), { target: { value: 'John 15:4-7' } });
    fireEvent.click(screen.getByTestId('turn-save'));
    await waitFor(() => expect(api.patch).toHaveBeenLastCalledWith('/api/member/scripture-program/turns/t1', { scripture: 'John 15:4-7', guidance: null }));
  });
});
