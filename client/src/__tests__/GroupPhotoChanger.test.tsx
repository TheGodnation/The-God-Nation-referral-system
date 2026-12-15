import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { MemberGroupInfoPage } from '../pages/MemberGroupInfoPage';
import { GroupPhotoChanger } from '../components/assembly/GroupPhotoChanger';

// The National Coordinator taps a group's photo on its page, chooses a new one, sees it, and saves it. Everyone else sees only the picture.
const uploadAdminImage = vi.fn();
vi.mock('../lib/profileImages', async () => {
  const actual = await vi.importActual<typeof import('../lib/profileImages')>('../lib/profileImages');
  return { ...actual, uploadAdminImage: (...args: unknown[]) => uploadAdminImage(...args) };
});

const json = (body: unknown, status = 200) => Promise.resolve({ ok: status < 300, status, headers: { get: () => 'application/json' }, json: async () => body });
const calls: { url: string; method: string }[] = [];
function stub(meta: Record<string, unknown>) {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? 'GET' });
      if (url.includes('/conversation/members')) return json({ members: [] });
      if (url.includes('/conversation')) return json({ name: 'Youth', unreadCount: 0, ...meta });
      return json({});
    }),
  );
}
afterEach(() => {
  vi.unstubAllGlobals();
  uploadAdminImage.mockReset();
  calls.length = 0;
});

const png = () => new File([new Uint8Array([1, 2, 3])], 'g.png', { type: 'image/png' });

(() => {
  // jsdom has no object URLs.
  (URL as unknown as { createObjectURL: () => string }).createObjectURL = () => 'blob:preview';
  (URL as unknown as { revokeObjectURL: () => void }).revokeObjectURL = () => {};
})();

describe('GroupPhotoChanger', () => {
  it('shows the chosen photo first, saves it only on "Use this photo", and tells the page the new address', async () => {
    uploadAdminImage.mockResolvedValue(undefined);
    stub({ photoUrl: '/api/group-photos/g1?v=2' });
    const onChanged = vi.fn();
    render(<GroupPhotoChanger communityId="g1" name="Youth" photoUrl={null} onChanged={onChanged} />);
    fireEvent.change(screen.getByTestId('group-photo-input'), { target: { files: [png()] } });
    expect(await screen.findByTestId('group-photo-preview')).toBeInTheDocument();
    expect(uploadAdminImage).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('group-photo-use'));
    await waitFor(() => expect(onChanged).toHaveBeenCalledWith('/api/group-photos/g1?v=2'));
    expect(uploadAdminImage.mock.calls[0][0]).toBe('/api/member/communities/g1/photo');
  });

  it('cancelling keeps the old photo and uploads nothing; a failed upload says so', async () => {
    stub({});
    const onChanged = vi.fn();
    render(<GroupPhotoChanger communityId="g1" name="Youth" photoUrl={null} onChanged={onChanged} />);
    fireEvent.change(screen.getByTestId('group-photo-input'), { target: { files: [png()] } });
    fireEvent.click(await screen.findByText('Cancel'));
    expect(screen.queryByTestId('group-photo-preview')).toBeNull();
    expect(uploadAdminImage).not.toHaveBeenCalled();

    uploadAdminImage.mockRejectedValue(new Error('nope'));
    fireEvent.change(screen.getByTestId('group-photo-input'), { target: { files: [png()] } });
    fireEvent.click(await screen.findByTestId('group-photo-use'));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(onChanged).not.toHaveBeenCalled();
  });

  it('removes the photo after a confirmation', async () => {
    stub({});
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const onChanged = vi.fn();
    render(<GroupPhotoChanger communityId="g1" name="Youth" photoUrl="/api/group-photos/g1" onChanged={onChanged} />);
    fireEvent.click(screen.getByTestId('group-photo-remove'));
    await waitFor(() => expect(onChanged).toHaveBeenCalledWith(null));
    expect(calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/api/member/communities/g1/photo'))).toBe(true);
  });
});

describe('Group page', () => {
  const open = () =>
    render(
      <MemoryRouter initialEntries={['/member/chats/group/g1/info']}>
        <Routes>
          <Route path="/member/chats/group/:communityId/info" element={<MemberGroupInfoPage />} />
        </Routes>
      </MemoryRouter>,
    );

  it('the National Coordinator can tap the photo', async () => {
    stub({ canManage: true });
    open();
    expect(await screen.findByTestId('group-photo-tap')).toBeInTheDocument();
  });

  it('an ordinary member sees the picture and nothing to tap', async () => {
    stub({ canManage: false });
    open();
    await screen.findByRole('heading', { name: 'Youth' });
    expect(screen.queryByTestId('group-photo-tap')).toBeNull();
  });
});
