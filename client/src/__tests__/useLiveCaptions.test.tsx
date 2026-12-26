import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';

// The captions come from the server after the last line already held; the reader's language choice is kept on the phone.
const getLive = vi.hoisted(() => vi.fn());
vi.mock('../lib/api', async (orig) => ({ ...(await orig<typeof import('../lib/api')>()), api: { getLive } }));
vi.mock('../lib/liveLine', () => ({ useLivePoke: () => {}, useLiveConnected: () => false }));

const cap = (id: number) => ({ id, speakerPersonId: 'a', speakerName: 'A', lang: 'en' as const, original: `o${id}`, en: `e${id}`, fr: `f${id}`, createdAt: '2026-12-28T20:00:00Z' });

beforeEach(() => {
  getLive.mockReset();
  window.localStorage.clear();
});

describe('useLiveCaptions', () => {
  it('asks for the lines after the last one it has, and adds only the new ones', async () => {
    getLive.mockResolvedValueOnce({ captions: [cap(1), cap(2)] }).mockResolvedValue({ captions: [cap(3)] });
    const { useLiveCaptions } = await import('../lib/useLiveCaptions');
    const { result } = renderHook(() => useLiveCaptions('e1', 'g1', true));
    await waitFor(() => expect(result.current.map((c) => c.id)).toEqual([1, 2]));
    expect(getLive.mock.calls[0][0]).toBe('/api/live-events/e1/captions?after=0');
    await act(async () => {
      await new Promise((r) => setTimeout(r, 4200));
    });
    await waitFor(() => expect(result.current.map((c) => c.id)).toEqual([1, 2, 3]));
    expect(getLive.mock.calls[1][0]).toBe('/api/live-events/e1/captions?after=2');
  }, 15000);

  it('asks for nothing while the captions are off', async () => {
    const { useLiveCaptions } = await import('../lib/useLiveCaptions');
    renderHook(() => useLiveCaptions('e1', 'g1', false));
    await new Promise((r) => setTimeout(r, 50));
    expect(getLive).not.toHaveBeenCalled();
  });
});

describe('the caption language choice', () => {
  it('starts from the reader\'s language, and a choice is remembered', async () => {
    const { useCaptionChoice } = await import('../lib/useLiveCaptions');
    const { result, unmount } = renderHook(() => useCaptionChoice('fr'));
    expect(result.current[0]).toBe('fr');
    act(() => result.current[1]('off'));
    expect(result.current[0]).toBe('off');
    unmount();
    const again = renderHook(() => useCaptionChoice('en'));
    expect(again.result.current[0]).toBe('off');
  });
});
