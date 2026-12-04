import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MomentsAdmin } from '../components/admin/MomentsAdmin';

// The admin's "Moments from our family" panel: captions in both languages, order, remove, add.
const json = (body: unknown, status = 200) => Promise.resolve({ ok: status < 300, status, headers: { get: () => 'application/json' }, json: async () => body });

function stub(count = 2) {
  const calls: { method: string; url: string; body?: unknown }[] = [];
  const items = Array.from({ length: count }, (_, i) => ({ id: `m${i}`, url: `/site/p${i}.jpg`, captionEn: `English ${i}`, captionFr: `Français ${i}` }));
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (method !== 'GET') calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.includes('/api/admin/moments') && method === 'GET') return json({ items, max: 12 });
      return json({ ok: true });
    }),
  );
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe('Moments admin panel', () => {
  it('lists the photos with both captions and saves an edited caption', async () => {
    const calls = stub();
    render(<MomentsAdmin />);
    const rows = await screen.findAllByTestId('moment-row');
    expect(rows).toHaveLength(2);
    const en = within(rows[0]).getByPlaceholderText('Caption (English)');
    expect(en).toHaveValue('English 0');
    expect(within(rows[0]).getByPlaceholderText('Caption (French)')).toHaveValue('Français 0');
    fireEvent.change(en, { target: { value: 'Praying together' } });
    fireEvent.click(within(rows[0]).getByRole('button', { name: 'Save captions' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')).toBeTruthy());
    expect(calls.find((c) => c.method === 'PATCH')).toMatchObject({ url: expect.stringContaining('/api/admin/moments/m0'), body: { captionEn: 'Praying together', captionFr: 'Français 0' } });
    expect(await screen.findByText('Saved')).toBeInTheDocument();
  });

  it('moves a photo and removes one after asking', async () => {
    const calls = stub();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<MomentsAdmin />);
    const rows = await screen.findAllByTestId('moment-row');
    // The first cannot go earlier, the last cannot go later.
    expect(within(rows[0]).getByRole('button', { name: 'Move earlier' })).toBeDisabled();
    expect(within(rows[1]).getByRole('button', { name: 'Move later' })).toBeDisabled();
    fireEvent.click(within(rows[0]).getByRole('button', { name: 'Move later' }));
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/m0/move'))).toBeTruthy());
    expect(calls.find((c) => c.url.endsWith('/m0/move'))?.body).toEqual({ direction: 'later' });
    fireEvent.click(within(rows[1]).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'DELETE')).toBeTruthy());
    expect(calls.find((c) => c.method === 'DELETE')?.url).toContain('/api/admin/moments/m1');
  });

  it('hides "Add a photo" once there are twelve', async () => {
    stub(12);
    render(<MomentsAdmin />);
    await screen.findAllByTestId('moment-row');
    expect(screen.queryByText('Add a photo')).toBeNull();
  });

  it('offers "Add a photo" below twelve', async () => {
    stub(3);
    render(<MomentsAdmin />);
    await screen.findAllByTestId('moment-row');
    expect(screen.getByText('Add a photo')).toBeInTheDocument();
  });
});
