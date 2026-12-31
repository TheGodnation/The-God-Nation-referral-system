import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ShowText } from '../components/chat/ShowText';
import { forgetJobs } from '../lib/asr/jobs';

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
  forgetJobs();
  who.member = { personId: 'me', isCentralAdmin: true };
  asr.transcribeOnPhone.mockReset().mockResolvedValue('Good morning.');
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
    fireEvent.click(screen.getByTestId('show-text-en'));
    await vi.waitFor(() => expect(ask).toHaveBeenCalledWith(expect.stringContaining('35 MB')));
    expect(asr.transcribeOnPhone).not.toHaveBeenCalled();
  });

  it('shows one count in MB, and leaving the chat and coming back goes on with the same download', async () => {
    vi.stubGlobal('confirm', () => true);
    asr.transcribeOnPhone.mockImplementation((_sound: Blob, _lang: string, progress: (p: unknown) => void) => {
      progress({ step: 'download', mb: 12, total: 40 });
      return new Promise(() => {});
    });
    const first = show();
    fireEvent.click(screen.getByTestId('show-text-en'));
    expect(await screen.findByText('Downloading 12 of 40 MB…')).toBeInTheDocument();
    first.unmount();
    show();
    expect(screen.getByTestId('show-text-working')).toHaveTextContent('Downloading 12 of 40 MB…');
    expect(screen.queryByTestId('show-text-en')).toBeNull();
    expect(asr.transcribeOnPhone).toHaveBeenCalledTimes(1);
  });

  it('writes in the language the person taps, and offers the other one if it is not right', async () => {
    vi.stubGlobal('confirm', () => true);
    show();
    fireEvent.click(screen.getByTestId('show-text-fr'));
    expect(await screen.findByTestId('phone-text')).toBeInTheDocument();
    expect(asr.transcribeOnPhone.mock.calls[0]![1]).toBe('fr');
    asr.transcribeOnPhone.mockResolvedValue('Second try.');
    expect(screen.getByTestId('show-text-other')).toHaveTextContent('Write it in English');
    fireEvent.click(screen.getByTestId('show-text-other'));
    expect(await screen.findByText('Second try.')).toBeInTheDocument();
    expect(asr.transcribeOnPhone.mock.calls[1]![1]).toBe('en');
  });

  it('writes the message down, keeps the text on the phone and says it is not translated', async () => {
    vi.stubGlobal('confirm', () => true);
    const first = show();
    fireEvent.click(screen.getByTestId('show-text-en'));
    expect(await screen.findByTestId('phone-text')).toHaveTextContent('Good morning.');
    expect(screen.getByTestId('phone-text')).toHaveTextContent('No translation');
    first.unmount();
    show();
    expect(screen.getByTestId('phone-text')).toHaveTextContent('Good morning.');
    expect(asr.transcribeOnPhone).toHaveBeenCalledTimes(1);
  });
});
