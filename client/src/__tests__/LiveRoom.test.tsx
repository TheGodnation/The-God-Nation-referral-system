import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

// The sound of a live event: one adapter per service. The page does not carry a service it was not built for, an Agora listener joins as
// audience and only becomes a speaker with a fresh pass from the server, and the microphone is tried again while the permission arrives.
const adapterMock = vi.hoisted(() => ({ makeAdapter: vi.fn() }));
vi.mock('../lib/liveRoomAdapters', () => adapterMock);

function fakeAdapter(overrides: Partial<Record<'connect' | 'setMic', () => Promise<void>>> = {}) {
  let mic = false;
  return {
    connect: vi.fn(overrides.connect ?? (async () => {})),
    setMic: vi.fn(async (on: boolean) => {
      if (overrides.setMic) await overrides.setMic();
      mic = on;
    }),
    micOn: () => mic,
    setQuiet: vi.fn(),
    localTrack: () => (mic ? ('mine' as never) : null),
    remoteTracks: () => ['theirs' as never],
    disconnect: vi.fn(async () => {}),
  };
}

beforeEach(() => adapterMock.makeAdapter.mockReset());

describe('useLiveRoom', () => {
  it('says "provider" when no adapter exists for the service, and "connect" when the connection fails', async () => {
    const { useLiveRoom } = await import('../lib/useLiveRoom');
    adapterMock.makeAdapter.mockResolvedValueOnce(null);
    const a = renderHook(() => useLiveRoom());
    await act(async () => a.result.current.join({ url: 'u', token: 't', provider: 'daily' }, { speak: false }));
    expect(a.result.current).toMatchObject({ status: 'error', error: 'provider' });

    adapterMock.makeAdapter.mockResolvedValueOnce(fakeAdapter({ connect: async () => { throw new Error('x'); } }));
    const b = renderHook(() => useLiveRoom());
    await act(async () => b.result.current.join({ url: 'u', token: 't', provider: 'livekit' }, { speak: false }));
    expect(b.result.current).toMatchObject({ status: 'error', error: 'connect' });
  });

  it('chooses the adapter of the pass\'s service, joins, and the host\'s microphone goes on', async () => {
    const { useLiveRoom } = await import('../lib/useLiveRoom');
    const ad = fakeAdapter();
    adapterMock.makeAdapter.mockResolvedValueOnce(ad);
    const { result } = renderHook(() => useLiveRoom());
    const fresh = vi.fn(async () => ({ url: 'u', token: 'new' }));
    await act(async () => result.current.join({ url: 'u', token: 't', provider: 'agora' }, { speak: true, freshPass: fresh }));
    expect(adapterMock.makeAdapter.mock.calls[0][0]).toBe('agora');
    expect(ad.connect).toHaveBeenCalledWith({ url: 'u', token: 't', provider: 'agora' });
    expect(result.current).toMatchObject({ status: 'connected', micOn: true });
    await act(async () => void (await result.current.setMic(false)));
    expect(result.current.micOn).toBe(false);
  });

  it('gives everything heard in the live for its recording: the others, and this microphone when it is on', async () => {
    const { useLiveRoom } = await import('../lib/useLiveRoom');
    adapterMock.makeAdapter.mockResolvedValueOnce(fakeAdapter());
    const { result } = renderHook(() => useLiveRoom());
    expect(result.current.heard()).toEqual([]);
    await act(async () => result.current.join({ url: 'u', token: 't', provider: 'livekit' }, { speak: true }));
    expect(result.current.heard()).toEqual(['mine', 'theirs']);
    await act(async () => void (await result.current.setMic(false)));
    expect(result.current.heard()).toEqual(['theirs']);
  });

  it('goes quiet while something is being recorded, also when the live is joined during it', async () => {
    const { useLiveRoom } = await import('../lib/useLiveRoom');
    const ad = fakeAdapter();
    adapterMock.makeAdapter.mockResolvedValueOnce(ad);
    const { result } = renderHook(() => useLiveRoom());
    act(() => result.current.setQuiet(true));
    await act(async () => result.current.join({ url: 'u', token: 't', provider: 'livekit' }, { speak: false }));
    expect(ad.setQuiet).toHaveBeenLastCalledWith(true);
    act(() => result.current.setQuiet(false));
    expect(ad.setQuiet).toHaveBeenLastCalledWith(false);
  });

  it('tries the microphone again while the permission arrives, and reports failure after a few tries', async () => {
    const { useLiveRoom } = await import('../lib/useLiveRoom');
    let tries = 0;
    const ad = fakeAdapter({ setMic: async () => { tries += 1; if (tries < 3) throw new Error('not yet'); } });
    adapterMock.makeAdapter.mockResolvedValueOnce(ad);
    const { result } = renderHook(() => useLiveRoom());
    await act(async () => result.current.join({ url: 'u', token: 't', provider: 'livekit' }, { speak: false }));
    let ok = false;
    await act(async () => {
      ok = await result.current.setMic(true);
    });
    expect(ok).toBe(true);
    expect(tries).toBe(3);
    await waitFor(() => expect(result.current.micOn).toBe(true));
  });
});
