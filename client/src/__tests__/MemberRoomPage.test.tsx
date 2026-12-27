import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

// The Meditation and Prayer Room by its own address, for the phone app's chat.
const get = vi.fn();
vi.mock('../lib/api', async (orig) => ({ ...(await orig<typeof import('../lib/api')>()), api: { get: (...a: unknown[]) => get(...a) } }));
vi.mock('../lib/MemberAuthContext', () => ({ useMemberAuth: () => ({ member: { personId: 'p1', isCentralAdmin: false } }) }));
vi.mock('../components/chat/GatheringRoom', () => ({ GatheringRoom: ({ info, onClose }: { info: { title: string }; onClose: () => void }) => <button type="button" onClick={onClose}>room {info.title}</button> }));

async function open() {
  const { MemberRoomPage } = await import('../pages/MemberRoomPage');
  render(
    <MemoryRouter initialEntries={['/member/room/e1']}>
      <Routes>
        <Route path="/member/room/:eventId" element={<MemberRoomPage />} />
        <Route path="/member/chats" element={<p>chats</p>} />
      </Routes>
    </MemoryRouter>,
  );
}
beforeEach(() => get.mockReset());

describe('the room page', () => {
  it('opens the room of this gathering, and closing it goes back', async () => {
    get.mockResolvedValue({ title: 'Monday' });
    await open();
    fireEvent.click(await screen.findByText('room Monday'));
    expect(get).toHaveBeenCalledWith('/api/gatherings/e1');
    await waitFor(() => expect(screen.queryByText('room Monday')).toBeNull());
  });
  it('says when it could not be opened, and tries again', async () => {
    get.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ title: 'Monday' });
    await open();
    await waitFor(() => expect(screen.getByTestId('room-waiting').textContent).toMatch(/could not be opened/));
    fireEvent.click(screen.getByText('Try again'));
    expect(await screen.findByText('room Monday')).toBeTruthy();
  });
});
