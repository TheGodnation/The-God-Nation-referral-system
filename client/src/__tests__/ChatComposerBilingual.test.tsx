import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act, cleanup } from '@testing-library/react';

let uploads = 0;
vi.mock('../lib/chatMedia', async () => {
  const actual = await vi.importActual<typeof import('../lib/chatMedia')>('../lib/chatMedia');
  return {
    ...actual,
    uploadChatFile: vi.fn(async (_path: string, blob: Blob, filename: string) => {
      uploads += 1;
      return { storageKey: `communities/g1/attachments/k${uploads}`, originalFilename: filename, mimeType: 'audio/webm', byteSize: blob.size };
    }),
  };
});

import { ChatComposer } from '../components/chat/ChatComposer';

// Pause → listen → continue for every recording, and the central admin's
// voice message in English and French.
class Recorder {
  static isTypeSupported = vi.fn(() => true);
  static last: Recorder | null = null;
  state: 'inactive' | 'recording' | 'paused' = 'inactive';
  mimeType: string;
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  private listeners: (() => void)[] = [];
  constructor(_s: MediaStream, opts?: { mimeType?: string }) {
    this.mimeType = opts?.mimeType ?? 'audio/webm';
    Recorder.last = this;
  }
  addEventListener(_type: string, fn: () => void) {
    this.listeners.push(fn);
  }
  requestData = vi.fn(() => {
    this.ondataavailable?.({ data: new Blob(['more'], { type: this.mimeType }) });
    this.listeners.splice(0).forEach((fn) => fn());
  });
  start = vi.fn(() => {
    this.state = 'recording';
    this.ondataavailable?.({ data: new Blob(['x'], { type: this.mimeType }) });
  });
  pause = vi.fn(() => {
    this.state = 'paused';
  });
  resume = vi.fn(() => {
    this.state = 'recording';
  });
  stop = vi.fn(() => {
    this.state = 'inactive';
    this.onstop?.();
  });
}

const played: { url: string; paused: boolean }[] = [];
class FakeAudio {
  onended: (() => void) | null = null;
  entry: { url: string; paused: boolean };
  constructor(url: string) {
    this.entry = { url, paused: false };
    played.push(this.entry);
  }
  play = vi.fn(async () => {});
  pause = vi.fn(() => {
    this.entry.paused = true;
  });
}

beforeEach(() => {
  uploads = 0;
  played.length = 0;
  vi.stubGlobal('MediaRecorder', Recorder as unknown as typeof MediaRecorder);
  vi.stubGlobal('Audio', FakeAudio as unknown as typeof Audio);
  vi.stubGlobal('navigator', { ...navigator, mediaDevices: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] }) } });
  URL.createObjectURL = vi.fn(() => `blob:fake-${Math.random()}`);
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function renderComposer(props: Record<string, unknown> = {}) {
  const onSend = vi.fn().mockResolvedValue(true);
  render(<ChatComposer uploadPath="/api/communities/g1/conversation/attachments" replyTo={null} onCancelReply={vi.fn()} onSend={onSend} onPickMedia={vi.fn()} {...props} />);
  return onSend;
}

describe('Recording: pause, listen, carry on', () => {
  it('while paused you can listen to what was recorded so far, and resuming stops the playback', async () => {
    renderComposer();
    fireEvent.click(screen.getByRole('button', { name: 'Tap to record a voice note' }));
    // Not offered while still recording.
    await screen.findByRole('button', { name: 'Pause' });
    expect(screen.queryByRole('button', { name: /Listen/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Listen/ }));
    });
    expect(Recorder.last?.requestData).toHaveBeenCalled();
    expect(played).toHaveLength(1);
    expect(screen.getByRole('button', { name: /Stop/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
    expect(played[0].paused).toBe(true);
    expect(Recorder.last?.resume).toHaveBeenCalled();
    // Still the same recording: nothing was cut or restarted.
    expect(Recorder.last?.start).toHaveBeenCalledTimes(1);
  });
});

describe('Voice message in two languages (central admin only)', () => {
  it('is not offered to anyone else', () => {
    renderComposer();
    expect(screen.queryByRole('button', { name: 'Voice message in two languages' })).not.toBeInTheDocument();
  });

  async function recordClip(language: 'English' | 'Français') {
    const row = screen.getByTestId(`dual-row-${language === 'English' ? 'en' : 'fr'}`);
    const start = Date.now();
    const spy = vi.spyOn(Date, 'now').mockReturnValue(start);
    await act(async () => {
      fireEvent.click(Array.from(row.querySelectorAll('button')).find((b) => /^(Record|Record again)$/.test(b.textContent ?? ''))!);
    });
    expect(await screen.findByText(new RegExp(`Recording the ${language} part`))).toBeInTheDocument();
    spy.mockReturnValue(start + 5000);
    fireEvent.click(screen.getByRole('button', { name: 'Send voice note' }));
    spy.mockRestore();
    await screen.findByTestId('dual-panel');
  }

  it('opens the recorder at once for the phone app\'s "Record a teaching", and only for someone who may teach', () => {
    renderComposer({ openTeaching: true, bilingual: false });
    expect(screen.queryByTestId('dual-panel')).toBeNull();
    cleanup();
    renderComposer({ openTeaching: true, bilingual: true });
    expect(screen.getByTestId('dual-panel')).toBeInTheDocument();
  });

  it('records English and French, marks it live, and sends both clips labelled in one message', async () => {
    const onSend = renderComposer({ bilingual: true });
    fireEvent.click(screen.getByRole('button', { name: 'Voice message in two languages' }));
    expect(screen.getByTestId('dual-panel')).toBeInTheDocument();
    // Nothing recorded yet: cannot send.
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();

    await recordClip('English');
    await recordClip('Français');
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1));
    const sent = onSend.mock.calls[0][0];
    expect(sent.liveTeaching).toBe(true);
    expect(sent.attachments.map((a: any) => a.language)).toEqual(['en', 'fr']);
    expect(uploads).toBe(2);
  });

  it('one language only is allowed, and then it is an ordinary voice note', async () => {
    const onSend = renderComposer({ bilingual: true });
    fireEvent.click(screen.getByRole('button', { name: 'Voice message in two languages' }));
    await recordClip('Français');
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1));
    const sent = onSend.mock.calls[0][0];
    expect(sent.attachments).toHaveLength(1);
    expect(sent.attachments[0].language).toBeUndefined();
    expect(sent.liveTeaching).toBeUndefined();
  });

  it('tells the others "recording" while it records, and says live when marked', async () => {
    const onRecording = vi.fn();
    renderComposer({ bilingual: true, onRecording });
    fireEvent.click(screen.getByRole('button', { name: 'Voice message in two languages' }));
    fireEvent.click(screen.getByRole('checkbox'));
    await recordClip('English');
    expect(onRecording).toHaveBeenCalledWith(true, true);
    expect(onRecording).toHaveBeenLastCalledWith(false, true);
  });
});

describe('Send later (central admin only)', () => {
  async function recordClip(language: 'English' | 'Français') {
    const row = screen.getByTestId(`dual-row-${language === 'English' ? 'en' : 'fr'}`);
    const start = Date.now();
    const spy = vi.spyOn(Date, 'now').mockReturnValue(start);
    await act(async () => {
      fireEvent.click(Array.from(row.querySelectorAll('button')).find((b) => /^(Record|Record again)$/.test(b.textContent ?? ''))!);
    });
    expect(await screen.findByText(new RegExp(`Recording the ${language} part`))).toBeInTheDocument();
    spy.mockReturnValue(start + 5000);
    fireEvent.click(screen.getByRole('button', { name: 'Send voice note' }));
    spy.mockRestore();
    await screen.findByTestId('dual-panel');
  }
  const inTwoHours = () => {
    const d = new Date(Date.now() + 2 * 60 * 60 * 1000);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };

  it('is not offered without a place to keep it, and sending now still works as before', async () => {
    const onSend = renderComposer({ bilingual: true });
    fireEvent.click(screen.getByRole('button', { name: 'Voice message in two languages' }));
    expect(screen.queryByTestId('dual-when')).toBeNull();
    await recordClip('English');
    fireEvent.click(screen.getByTestId('dual-send'));
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1));
  });

  it('keeps one recording for later with its language, says the time in Cameroon time, and does not send it now', async () => {
    const onSchedule = vi.fn().mockResolvedValue(true);
    const onSend = renderComposer({ bilingual: true, onSchedule });
    fireEvent.click(screen.getByRole('button', { name: 'Voice message in two languages' }));
    await recordClip('Français');
    fireEvent.click(screen.getByTestId('dual-later'));
    // a time is needed first
    expect(screen.getByTestId('dual-send')).toBeDisabled();
    expect(screen.getByTestId('dual-send')).toHaveTextContent('Schedule');
    const when = inTwoHours();
    fireEvent.change(screen.getByTestId('dual-when-input'), { target: { value: when } });
    expect(screen.getByTestId('dual-when-cameroon')).toHaveTextContent('In Cameroon time:');
    fireEvent.click(screen.getByTestId('dual-send'));
    await waitFor(() => expect(onSchedule).toHaveBeenCalledTimes(1));
    const [msg, postAt] = onSchedule.mock.calls[0];
    expect(msg.attachments).toHaveLength(1);
    expect(msg.attachments[0].language).toBe('fr'); // a kept recording always knows its language
    expect(new Date(postAt).getTime()).toBe(new Date(when).getTime());
    expect(onSend).not.toHaveBeenCalled();
    expect(await screen.findByTestId('scheduled-note')).toHaveTextContent('Scheduled for');
    expect(screen.getByText('See my scheduled teachings')).toHaveAttribute('href', '/member/me?tab=scheduled');
  });

  it('keeps an English and a French recording together, and refuses a time that has passed', async () => {
    const onSchedule = vi.fn().mockResolvedValue(true);
    renderComposer({ bilingual: true, onSchedule });
    fireEvent.click(screen.getByRole('button', { name: 'Voice message in two languages' }));
    await recordClip('English');
    await recordClip('Français');
    fireEvent.click(screen.getByTestId('dual-later'));
    fireEvent.change(screen.getByTestId('dual-when-input'), { target: { value: '2020-01-01T10:00' } });
    fireEvent.click(screen.getByTestId('dual-send'));
    expect(await screen.findByText('Choose a time that has not passed yet.')).toBeInTheDocument();
    expect(onSchedule).not.toHaveBeenCalled();
    fireEvent.change(screen.getByTestId('dual-when-input'), { target: { value: inTwoHours() } });
    fireEvent.click(screen.getByTestId('dual-send'));
    await waitFor(() => expect(onSchedule).toHaveBeenCalledTimes(1));
    expect(onSchedule.mock.calls[0][0].attachments.map((a: any) => a.language)).toEqual(['en', 'fr']);
  });
});

describe('Keep as a part of a teaching (teachers only)', () => {
  async function recordClip(language: 'English' | 'Français') {
    const row = screen.getByTestId(`dual-row-${language === 'English' ? 'en' : 'fr'}`);
    const start = Date.now();
    const spy = vi.spyOn(Date, 'now').mockReturnValue(start);
    await act(async () => {
      fireEvent.click(Array.from(row.querySelectorAll('button')).find((b) => /^(Record|Record again)$/.test(b.textContent ?? ''))!);
    });
    expect(await screen.findByText(new RegExp(`Recording the ${language} part`))).toBeInTheDocument();
    spy.mockReturnValue(start + 5000);
    fireEvent.click(screen.getByRole('button', { name: 'Send voice note' }));
    spy.mockRestore();
    await screen.findByTestId('dual-panel');
  }
  const calls: { url: string; method: string; body: any }[] = [];
  const series = (over: Record<string, unknown> = {}) => ({ id: 's1', title: 'The foundation', mode: 'MANUAL', status: 'RUNNING', releasedCount: 1, allGroups: false, communityIds: ['g1'], homeCommunityId: 'g1', hasNext: true, parts: [{ id: 'p1', partNumber: 1, languages: ['en', 'fr'], ready: true, complete: true, released: true }], ...over });
  function mockApi(existing: unknown[]) {
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init?: RequestInit) => {
        const method = init?.method ?? 'GET';
        const body = init?.body && typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
        calls.push({ url, method, body });
        let out: unknown = {};
        if (method === 'GET' && url === '/api/member/teaching-series') out = { items: existing };
        else if (method === 'POST' && url === '/api/member/teaching-series') out = series({ id: 'new1', title: body.title, releasedCount: 0, status: 'DRAFT', parts: [] });
        else if (method === 'POST' && url.endsWith('/parts')) {
          const base = url.includes('new1') ? series({ id: 'new1', title: '', releasedCount: 0, status: 'DRAFT', parts: [] }) : series();
          out = { ...base, parts: [...base.parts, { id: 'pn', partNumber: base.parts.length + 1, languages: body.clips.map((c: any) => c.language), ready: true, complete: body.clips.length === 2, released: false }] };
        }
        return Promise.resolve({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => out });
      }),
    );
  }
  beforeEach(() => {
    calls.length = 0;
  });
  const open = async () => {
    renderComposer({ bilingual: true, onSchedule: vi.fn().mockResolvedValue(true), communityId: 'g1' });
    fireEvent.click(screen.getByRole('button', { name: 'Voice message in two languages' }));
  };

  it('has three clear choices; "Keep as a part" saves the recording as the next part of the chosen teaching and does not send it', async () => {
    mockApi([series()]);
    const onSend = renderComposer({ bilingual: true, onSchedule: vi.fn().mockResolvedValue(true), communityId: 'g1' });
    fireEvent.click(screen.getByRole('button', { name: 'Voice message in two languages' }));
    expect(screen.getByTestId('dual-now')).toHaveTextContent('Send now');
    expect(screen.getByTestId('dual-later')).toHaveTextContent('Send later');
    await recordClip('English');
    await recordClip('Français');
    fireEvent.click(screen.getByTestId('dual-part'));
    // The teaching already started is offered, with the number this part will have.
    const pick = await screen.findByTestId('dual-series-s1');
    expect(pick).toHaveTextContent('The foundation');
    expect(pick).toHaveTextContent('this will be Part 2');
    expect(screen.getByTestId('dual-send')).toHaveTextContent('Keep it');
    fireEvent.click(screen.getByTestId('dual-send'));
    expect(await screen.findByTestId('kept-note')).toHaveTextContent('Kept as Part 2');
    const post = calls.find((c) => c.method === 'POST' && c.url === '/api/member/teaching-series/s1/parts')!;
    expect(post.body.clips.map((c: any) => c.language)).toEqual(['en', 'fr']);
    expect(onSend).not.toHaveBeenCalled();
  });

  it('a new teaching can be started with no topic; it is made for this group and sent by hand', async () => {
    mockApi([]);
    await open();
    await recordClip('English');
    fireEvent.click(screen.getByTestId('dual-part'));
    // With none yet, "A new teaching" is chosen already, with its topic box (which may stay empty).
    expect(screen.getByTestId('dual-series-new')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('dual-topic')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('dual-send'));
    expect(await screen.findByTestId('kept-note')).toHaveTextContent('Kept as Part 1');
    expect(calls.find((c) => c.method === 'POST' && c.url === '/api/member/teaching-series')?.body).toEqual({ title: '', mode: 'MANUAL', allGroups: false, communityIds: ['g1'] });
    expect(calls.find((c) => c.url === '/api/member/teaching-series/new1/parts')?.body.clips).toHaveLength(1);
  });

  it('shows a line above the box for a teaching in progress; the list has a Send button on the next part only, and "all my groups"', async () => {
    const live = series({
      parts: [
        { id: 'p1', partNumber: 1, languages: ['en', 'fr'], ready: true, complete: true, released: true },
        { id: 'p2', partNumber: 2, languages: ['en'], ready: true, complete: false, released: false },
        { id: 'p3', partNumber: 3, languages: ['en', 'fr'], ready: true, complete: true, released: false },
      ],
    });
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init?: RequestInit) => {
        const method = init?.method ?? 'GET';
        const body = init?.body && typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
        calls.push({ url, method, body });
        let out: unknown = {};
        if (method === 'GET') out = { items: [live] };
        else if (url.endsWith('/send-next')) out = { ...live, releasedCount: 2, parts: live.parts.map((p) => (p.partNumber === 2 ? { ...p, released: true } : p)) };
        else if (method === 'PATCH') out = { ...live, ...body };
        return Promise.resolve({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => out });
      }),
    );
    renderComposer({ bilingual: true, onSchedule: vi.fn().mockResolvedValue(true), communityId: 'g1' });
    const bar = await screen.findByTestId('parts-bar');
    expect(bar).toHaveTextContent('The foundation · 1 of 3 sent');
    fireEvent.click(bar);
    const sheet = await screen.findByTestId('parts-sheet');
    expect(sheet).toHaveTextContent('Sent ✓');
    expect(screen.getByTestId('parts-send-2')).toBeInTheDocument();
    expect(screen.queryByTestId('parts-send-3')).toBeNull();
    expect(sheet).toHaveTextContent('after Part 2');
    fireEvent.click(screen.getByTestId('parts-dest-all'));
    await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ allGroups: true }));
    fireEvent.click(screen.getByTestId('parts-send-2'));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url === '/api/member/teaching-series/s1/send-next')).toBe(true));
    await waitFor(() => expect(screen.getByTestId('parts-send-3')).toBeInTheDocument());
    expect(screen.queryByTestId('parts-send-2')).toBeNull();
  });

  it('is not offered when there is no group to keep it for', async () => {
    renderComposer({ bilingual: true, onSchedule: vi.fn().mockResolvedValue(true) });
    fireEvent.click(screen.getByRole('button', { name: 'Voice message in two languages' }));
    expect(screen.queryByTestId('dual-part')).toBeNull();
  });
});
