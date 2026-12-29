import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { File as NodeFile } from 'node:buffer';

// A document going up on a weak network is kept on the phone until the message is posted (the central admin, 16 December 2026): when
// the phone freezes or closes the app (the person went to WhatsApp), the message is still there on return and is sent again by itself.
const m = vi.hoisted(() => ({ upload: vi.fn() }));
vi.mock('../lib/chatMedia', async (orig) => ({ ...((await orig()) as object), uploadChatFile: m.upload }));
vi.mock('../lib/pdfPreview', () => ({ isPdf: () => false, readPdf: () => null }));

const OWNER = 'p1';
const SCOPE = '/api/communities/c1/attachments/authorize';
// A real File that the test database can copy (as a phone's browser does); jsdom's own File cannot be copied by it.
const pdf = () => new NodeFile([new Uint8Array(2000)], 'Lesson.pdf', { type: 'application/pdf' }) as unknown as File;
const UP = { storageKey: 'k1', originalFilename: 'Lesson.pdf', mimeType: 'application/pdf', byteSize: 2000 };

async function freshHook(post = vi.fn().mockResolvedValue(true), keep: { owner: string } | undefined = { owner: OWNER }) {
  // A new page load: the module (and what it remembers in memory) starts from nothing; the phone's database stays.
  vi.resetModules();
  const { useMediaUploads } = await import('../lib/useMediaUploads');
  const view = renderHook(() => useMediaUploads(SCOPE, post, keep));
  return { ...view, post };
}
const kept = async () => (await import('../lib/pendingUploads')).pendingFor(OWNER, SCOPE);

beforeEach(async () => {
  m.upload.mockReset();
  vi.resetModules();
  await (await import('../lib/pendingUploads')).clearAllPending();
});

describe('Files being sent are kept on the phone', () => {
  it('keeps the file while it goes up; when the app is closed and opened again, the message comes back and is sent by itself, then forgotten', async () => {
    m.upload.mockImplementation(() => new Promise(() => {})); // the network never finishes: the phone freezes the app
    const first = await freshHook();
    act(() => first.result.current.start([pdf()], 'r1', 'Please read'));
    await waitFor(async () => expect((await kept()).length).toBe(1));
    expect((await kept())[0]).toMatchObject({ owner: OWNER, scope: SCOPE, caption: 'Please read', replyToMessageId: 'r1' });
    expect((await kept())[0].files[0]).toMatchObject({ name: 'Lesson.pdf', type: 'application/pdf' });
    first.unmount();

    // The app is opened again (a new page load): the message is back, uploads again, and is posted.
    m.upload.mockReset();
    m.upload.mockResolvedValue(UP);
    const second = await freshHook();
    await waitFor(() => expect(second.post).toHaveBeenCalled());
    expect(second.post).toHaveBeenCalledWith({ body: 'Please read', attachments: [UP], replyToMessageId: 'r1', clientId: expect.any(String) });
    await waitFor(() => expect(second.result.current.jobs).toHaveLength(0));
    await waitFor(async () => expect(await kept()).toHaveLength(0));
  });

  it('shows the bubble again at once on return, as a message being sent', async () => {
    m.upload.mockImplementation(() => new Promise(() => {}));
    const first = await freshHook();
    act(() => first.result.current.start([pdf()]));
    await waitFor(async () => expect((await kept()).length).toBe(1));
    first.unmount();
    const second = await freshHook();
    await waitFor(() => expect(second.result.current.jobs).toHaveLength(1));
    expect(second.result.current.jobs[0]).toMatchObject({ status: 'uploading' });
    expect(second.result.current.jobs[0].items[0]).toMatchObject({ name: 'Lesson.pdf', kind: 'document' });
  });

  it('a chat screen opened again in the same page shows the message still going up, follows its progress, and never sends it twice', async () => {
    let progress: (f: number) => void = () => {};
    let finishUpload: (v: typeof UP) => void = () => {};
    m.upload.mockImplementation((_path: string, _blob: Blob, _name: string, opts: { onProgress?: (f: number) => void }) => {
      progress = opts.onProgress ?? (() => {});
      return new Promise((resolve) => {
        finishUpload = resolve as (v: typeof UP) => void;
      });
    });
    vi.resetModules();
    const { useMediaUploads } = await import('../lib/useMediaUploads');
    const post = vi.fn().mockResolvedValue(true);
    const a = renderHook(() => useMediaUploads(SCOPE, post, { owner: OWNER }));
    act(() => a.result.current.start([pdf()]));
    await waitFor(async () => expect((await kept()).length).toBe(1));
    a.unmount(); // the screen is rebuilt when the phone comes back to the app
    const b = renderHook(() => useMediaUploads(SCOPE, post, { owner: OWNER }));
    await waitFor(() => expect(b.result.current.jobs).toHaveLength(1));
    expect(b.result.current.jobs[0]).toMatchObject({ status: 'uploading' });
    expect(b.result.current.jobs[0].items[0]).toMatchObject({ name: 'Lesson.pdf', kind: 'document' });
    expect(m.upload).toHaveBeenCalledTimes(1);
    act(() => progress(0.5));
    await waitFor(() => expect(b.result.current.jobs[0].progress).toBeGreaterThan(0));
    // The upload finishes: the message is posted once, and the bubble goes from the new screen.
    await act(async () => finishUpload(UP));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(b.result.current.jobs).toHaveLength(0));
    expect(m.upload).toHaveBeenCalledTimes(1);
    await waitFor(async () => expect(await kept()).toHaveLength(0));
  });

  it('an upload that made no progress while the phone froze it is started again when the person comes back', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      m.upload.mockImplementationOnce(() => new Promise(() => {})); // frozen
      m.upload.mockResolvedValue(UP);
      const view = await freshHook();
      act(() => view.result.current.start([pdf()]));
      await waitFor(() => expect(m.upload).toHaveBeenCalledTimes(1));
      vi.setSystemTime(Date.now() + 60_000);
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await waitFor(() => expect(m.upload).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(view.post).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(view.result.current.jobs).toHaveLength(0));
    } finally {
      vi.useRealTimers();
    }
  });

  it('a message kept for more than two hours waits for a tap on Retry; Retry sends it, and a stopped one is forgotten', async () => {
    const store = await import('../lib/pendingUploads');
    await store.savePending({ id: 'old1', owner: OWNER, scope: SCOPE, createdAt: Date.now() - 3 * 3600 * 1000, files: [pdf()] });
    m.upload.mockResolvedValue(UP);
    const view = await freshHook();
    await waitFor(() => expect(view.result.current.jobs).toHaveLength(1));
    expect(view.result.current.jobs[0]).toMatchObject({ id: 'old1', status: 'failed', problem: 'failed' });
    expect(m.upload).not.toHaveBeenCalled();
    act(() => view.result.current.retry('old1'));
    await waitFor(() => expect(view.post).toHaveBeenCalled());
    await waitFor(() => expect(view.result.current.jobs).toHaveLength(0));
    await store.savePending({ id: 'old2', owner: OWNER, scope: SCOPE, createdAt: Date.now() - 3 * 3600 * 1000, files: [pdf()] });
    const view2 = await freshHook();
    await waitFor(() => expect(view2.result.current.jobs).toHaveLength(1));
    act(() => view2.result.current.cancel('old2'));
    await waitFor(async () => expect(await (await import('../lib/pendingUploads')).pendingFor(OWNER, SCOPE)).toHaveLength(0));
  });

  it('a message whose files were all up is only posted again, never uploaded again', async () => {
    const store = await import('../lib/pendingUploads');
    await store.savePending({ id: 'done1', owner: OWNER, scope: SCOPE, createdAt: Date.now(), files: [pdf()], uploaded: [UP] });
    const view = await freshHook();
    await waitFor(() => expect(view.post).toHaveBeenCalled());
    expect(m.upload).not.toHaveBeenCalled();
    expect(view.post).toHaveBeenCalledWith(expect.objectContaining({ attachments: [UP] }));
  });

  it('tries again by itself when the network is back, for a message that stopped while its files were going up', async () => {
    const { ChatUploadError } = await import('../lib/chatMedia');
    m.upload.mockRejectedValueOnce(new ChatUploadError('failed'));
    m.upload.mockResolvedValue(UP);
    const view = await freshHook();
    act(() => view.result.current.start([pdf()]));
    await waitFor(() => expect(view.result.current.jobs[0]?.status).toBe('failed'));
    expect(m.upload).toHaveBeenCalledTimes(1);
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    await waitFor(() => expect(view.post).toHaveBeenCalled());
    expect(m.upload).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(view.result.current.jobs).toHaveLength(0));
  });

  it('keeps nothing and changes nothing when the chat does not ask for it (broadcasts and the like)', async () => {
    m.upload.mockResolvedValue(UP);
    const view = await freshHook(vi.fn().mockResolvedValue(true), undefined);
    act(() => view.result.current.start([pdf()]));
    await waitFor(() => expect(view.post).toHaveBeenCalled());
    expect(await kept()).toHaveLength(0);
    // And someone else's kept message is never shown or sent.
    const store = await import('../lib/pendingUploads');
    await store.savePending({ id: 'x1', owner: 'someone-else', scope: SCOPE, createdAt: Date.now(), files: [pdf()] });
    const other = await freshHook();
    await new Promise((r) => setTimeout(r, 50));
    expect(other.result.current.jobs).toHaveLength(0);
  });

  it('is dropped after a week and when signing out', async () => {
    const store = await import('../lib/pendingUploads');
    await store.savePending({ id: 'week', owner: OWNER, scope: SCOPE, createdAt: Date.now() - 8 * 24 * 3600 * 1000, files: [pdf()] });
    expect(await store.pendingFor(OWNER, SCOPE)).toHaveLength(0);
    await store.savePending({ id: 'now', owner: OWNER, scope: SCOPE, createdAt: Date.now(), files: [pdf()] });
    await store.clearAllPending();
    expect(await store.pendingFor(OWNER, SCOPE)).toHaveLength(0);
  });
});
