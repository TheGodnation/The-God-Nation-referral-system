import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ShowText } from '../components/chat/ShowText';

// "Show text" under a private voice message: written on the phone, on trial for the National Coordinator only.
const who = vi.hoisted(() => ({ member: { personId: 'me', isCentralAdmin: true } as { personId: string; isCentralAdmin?: boolean } }));
vi.mock('../lib/MemberAuthContext', () => ({ useMemberAuth: () => who }));
const asr = vi.hoisted(() => ({ transcribeOnPhone: vi.fn(), asrIsOnPhone: vi.fn(async () => false) }));
vi.mock('../lib/asr/transcribeOnPhone', async (orig) => ({ ...(await orig<typeof import('../lib/asr/transcribeOnPhone')>()), ...asr }));
vi.mock('../lib/offlineStore', () => ({ getFile: vi.fn(async () => ({ blob: new Blob(['sound']) })), mediaKey: (a: string, b: string) => `${a}/${b}` }));

const note = { id: 'a1', originalFilename: 'v.webm', mimeType: 'audio/webm', byteSize: 5 };
const show = () => render(<ShowText mediaBase="/x" messageId="m1" a={note} />);

beforeEach(() => {
  localStorage.clear();
  who.member = { personId: 'me', isCentralAdmin: true };
  asr.transcribeOnPhone.mockReset().mockResolvedValue({ text: 'Good morning.', lang: 'en' });
});
afterEach(() => vi.unstubAllGlobals());

describe('Show text', () => {
  it('is not there for anyone else', () => {
    who.member = { personId: 'other' };
    show();
    expect(screen.queryByTestId('show-text')).toBeNull();
  });

  it('asks before the first download, and downloads nothing on a no', async () => {
    const ask = vi.fn(() => false);
    vi.stubGlobal('confirm', ask);
    show();
    fireEvent.click(screen.getByTestId('show-text'));
    await vi.waitFor(() => expect(ask).toHaveBeenCalledWith(expect.stringContaining('40 MB')));
    expect(asr.transcribeOnPhone).not.toHaveBeenCalled();
  });

  it('writes the message down, keeps the text on the phone and says it is not translated', async () => {
    vi.stubGlobal('confirm', () => true);
    const first = show();
    fireEvent.click(screen.getByTestId('show-text'));
    expect(await screen.findByTestId('phone-text')).toHaveTextContent('Good morning.');
    expect(screen.getByTestId('phone-text')).toHaveTextContent('No translation');
    first.unmount();
    show();
    expect(screen.getByTestId('phone-text')).toHaveTextContent('Good morning.');
    expect(asr.transcribeOnPhone).toHaveBeenCalledTimes(1);
  });
});
