import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { TrainingAgreeBar } from '../components/chat/TrainingAgreeBar';

const calls: { url: string; method: string; body: unknown }[] = [];
function mockFetch(pending: { pending: boolean; conversationId: string | null }, agreeStatus = 200) {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      calls.push({ url, method, body: init?.body ? JSON.parse(init.body as string) : undefined });
      const body = url.startsWith('/api/member/training/agreement') ? pending : { enrollment: 'ACTIVE', opened: true };
      const status = method === 'POST' ? agreeStatus : 200;
      return Promise.resolve({ ok: status < 300, status, headers: { get: () => 'application/json' }, json: async () => body });
    }),
  );
}
afterEach(() => {
  vi.unstubAllGlobals();
  calls.length = 0;
});

describe('The "Yes, I agree" bar in the chat with the founder', () => {
  it('shows only in the chat that holds the conditions; "Yes" saves and tells the chat to refresh', async () => {
    mockFetch({ pending: true, conversationId: 'c1' });
    const onAgreed = vi.fn();
    render(<TrainingAgreeBar conversationId="c1" onAgreed={onAgreed} onQuestion={() => {}} />);
    fireEvent.click(await screen.findByTestId('training-agree'));
    await waitFor(() => expect(onAgreed).toHaveBeenCalled());
    expect(calls.some((c) => c.method === 'POST' && c.url.startsWith('/api/member/training/agree'))).toBe(true);
    expect(screen.queryByTestId('training-agree-bar')).toBeNull();
  });

  it('is not there in another chat, or when nothing is waiting', async () => {
    mockFetch({ pending: true, conversationId: 'c1' });
    const { unmount } = render(<TrainingAgreeBar conversationId="other" onAgreed={() => {}} onQuestion={() => {}} />);
    await waitFor(() => expect(calls.length).toBeGreaterThan(0));
    expect(screen.queryByTestId('training-agree-bar')).toBeNull();
    unmount();
    mockFetch({ pending: false, conversationId: null });
    render(<TrainingAgreeBar conversationId="c1" onAgreed={() => {}} onQuestion={() => {}} />);
    await waitFor(() => expect(calls.length).toBeGreaterThan(0));
    expect(screen.queryByTestId('training-agree-bar')).toBeNull();
  });

  it('"I have a question" does not agree; a failed save keeps the buttons and says so', async () => {
    mockFetch({ pending: true, conversationId: 'c1' }, 500);
    const onQuestion = vi.fn();
    const onAgreed = vi.fn();
    render(<TrainingAgreeBar conversationId="c1" onAgreed={onAgreed} onQuestion={onQuestion} />);
    fireEvent.click(await screen.findByTestId('training-question'));
    expect(onQuestion).toHaveBeenCalled();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
    fireEvent.click(screen.getByTestId('training-agree'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save your answer');
    expect(onAgreed).not.toHaveBeenCalled();
    expect(screen.getByTestId('training-agree')).toBeInTheDocument();
  });
});
